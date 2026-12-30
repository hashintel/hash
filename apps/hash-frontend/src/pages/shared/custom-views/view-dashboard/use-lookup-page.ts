import { useApolloClient } from "@apollo/client";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  deserializeQueryEntitiesResponse,
  getClosedMultiEntityTypeFromMap,
} from "@local/hash-graph-sdk/entity";
import { generateEntityLabel } from "@local/hash-isomorphic-utils/generate-entity-label";

import {
  queryEntitiesQuery,
  summarizeEntitiesQuery,
} from "../../../../graphql/queries/knowledge/entity.queries";
import {
  hasMorePages,
  loadLookupPage,
  type LookupPage,
  type LookupRequest,
} from "../lookup-page";
import { createConnectionScans } from "../rank";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
  SummarizeEntitiesQuery,
  SummarizeEntitiesQueryVariables,
} from "../../../../graphql/api-types.gen";
import type { EntityId } from "@blockprotocol/type-system";
import type { QueryEntitiesRequest } from "@local/hash-graph-sdk/entity";

type Request = {
  lookup: LookupRequest;
  entityId?: EntityId;
  sourceValue?: unknown;
  count?: "only" | "withRows";
};

export const useLookupPage = (
  lookup: LookupRequest,
  entityId: EntityId | undefined,
  sourceValue: unknown,
  skip: boolean,
  count?: "only" | "withRows",
) => {
  const client = useApolloClient();
  const read = useCallback(
    async (variables: QueryEntitiesRequest, signal: AbortSignal) => {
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
    [client],
  );
  const {
    direction,
    through,
    linkType,
    typeBaseUrl,
    filters,
    match,
    comparison,
  } = lookup;
  const tableFilters = lookup.table?.filters;
  const tableMatch = lookup.table?.match;
  // Editing labels or moving a column leaves the query and loaded pages intact.
  const request = useMemo<Request>(
    () => ({
      lookup: {
        direction,
        through,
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
      count,
    }),
    [
      direction,
      through,
      linkType,
      typeBaseUrl,
      filters,
      match,
      tableFilters,
      tableMatch,
      comparison,
      entityId,
      sourceValue,
      count,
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
      (variables) => read(variables, signal),
      request.lookup,
      request.entityId,
      request.sourceValue,
      previous,
      request.count && {
        only: request.count === "only",
        count: async (filter, temporalAxes) => {
          signal.throwIfAborted();
          const { data } = await client.query<
            SummarizeEntitiesQuery,
            SummarizeEntitiesQueryVariables
          >({
            query: summarizeEntitiesQuery,
            variables: {
              request: {
                filter,
                temporalAxes,
                includeDrafts: false,
                includeCount: true,
              },
            },
            fetchPolicy: "no-cache",
            context: { fetchOptions: { signal }, queryDeduplication: false },
          });
          const total = data.summarizeEntities.count;
          if (total == null) {
            throw new Error("The graph did not return a count.");
          }
          return total;
        },
      },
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
  }, [client, read, request, attempt, skip]);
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
  const hasMore = !!data && hasMorePages(data);
  const connections = useMemo(
    () =>
      data && !hasMore
        ? createConnectionScans(
            read,
            data.entities.map((item) => item.entityId),
            data.snapshot,
          )
        : undefined,
    [read, data, hasMore],
  );
  return {
    data,
    connections,
    results,
    hasMore,
    loading: !skip && (!current || !!current.loading),
    error: current?.error,
    refresh: () => setAttempt({ request }),
    loadMore: () => setAttempt({ request, previous: current?.data }),
  };
};
