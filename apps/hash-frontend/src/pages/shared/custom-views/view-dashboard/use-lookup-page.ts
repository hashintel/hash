import { useApolloClient } from "@apollo/client";
import { useEffect, useMemo, useState } from "react";

import {
  deserializeQueryEntitiesResponse,
  getClosedMultiEntityTypeFromMap,
} from "@local/hash-graph-sdk/entity";
import { generateEntityLabel } from "@local/hash-isomorphic-utils/generate-entity-label";

import { queryEntitiesQuery } from "../../../../graphql/queries/knowledge/entity.queries";
import {
  loadLookupPage,
  type LookupPage,
  type LookupRequest,
} from "../lookup-page";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
} from "../../../../graphql/api-types.gen";
import type { EntityId } from "@blockprotocol/type-system";

type Request = {
  lookup: LookupRequest;
  entityId?: EntityId;
  sourceValue?: unknown;
};

export const useLookupPage = (
  lookup: LookupRequest,
  entityId: EntityId | undefined,
  sourceValue: unknown,
  skip: boolean,
) => {
  const client = useApolloClient();
  const { direction, linkType, typeBaseUrl, filters, match, comparison } =
    lookup;
  const tableFilters = lookup.table?.filters;
  const tableMatch = lookup.table?.match;
  // Editing labels or moving a column leaves the query and loaded pages intact.
  const request = useMemo<Request>(
    () => ({
      lookup: {
        direction,
        linkType,
        typeBaseUrl,
        filters,
        match,
        table: tableFilters?.length
          ? { filters: tableFilters, match: tableMatch }
          : undefined,
        comparison,
        columns: [],
      },
      entityId,
      sourceValue,
    }),
    [
      direction,
      linkType,
      typeBaseUrl,
      filters,
      match,
      tableFilters,
      tableMatch,
      comparison,
      entityId,
      sourceValue,
    ],
  );
  const [attempt, setAttempt] = useState<{
    request: Request;
    previous?: LookupPage;
  }>();
  const [response, setResponse] = useState<{
    request: Request;
    data?: LookupPage;
    error?: boolean;
    loading?: boolean;
  }>();
  useEffect(() => {
    if (skip) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const previous =
      attempt?.request === request ? attempt.previous : undefined;
    setResponse({ request, data: previous, loading: true });
    void loadLookupPage(
      async (variables) => {
        signal.throwIfAborted();
        const { data } = await client.query<
          QueryEntitiesQuery,
          QueryEntitiesQueryVariables
        >({
          query: queryEntitiesQuery,
          variables: { request: variables },
          fetchPolicy: "no-cache",
          context: { fetchOptions: { signal }, queryDeduplication: false },
        });
        signal.throwIfAborted();
        return deserializeQueryEntitiesResponse(data.queryEntities);
      },
      request.lookup,
      request.entityId,
      request.sourceValue,
      previous,
    )
      .then((data) => {
        if (!signal.aborted) {
          setResponse({ request, data });
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          setResponse({ request, data: previous, error: true });
        }
      });
    return () => controller.abort();
  }, [client, request, attempt, skip]);
  const current = !skip && request === response?.request ? response : undefined;
  const data = current?.data;
  const results = useMemo(() => {
    if (!data) {
      return [];
    }
    const { entities, closedMultiEntityTypes } = data;
    return entities
      .map((item) => ({
        item,
        label: generateEntityLabel(
          closedMultiEntityTypes
            ? getClosedMultiEntityTypeFromMap(
                closedMultiEntityTypes,
                item.metadata.entityTypeIds,
              )
            : null,
          item,
        ),
      }))
      .sort((left, right) =>
        left.label.localeCompare(right.label, undefined, { numeric: true }),
      );
  }, [data]);
  const hasMore = !!(data?.cursor ?? data?.pendingEndpoints);
  return {
    data,
    results,
    hasMore,
    loading: !skip && (!current || !!current.loading),
    error: current?.error,
    refresh: () => setAttempt({ request }),
    loadMore: () => setAttempt({ request, previous: current?.data }),
  };
};
