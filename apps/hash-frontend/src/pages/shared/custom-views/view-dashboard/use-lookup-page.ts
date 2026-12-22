import { useApolloClient } from "@apollo/client";
import { useEffect, useMemo, useState } from "react";

import { deserializeQueryEntitiesResponse } from "@local/hash-graph-sdk/entity";

import { queryEntitiesQuery } from "../../../../graphql/queries/knowledge/entity.queries";
import { loadLookupPage } from "../lookup-page";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
} from "../../../../graphql/api-types.gen";
import type { Lookup } from "../model";
import type { EntityId } from "@blockprotocol/type-system";
import type { QueryEntitiesResponse } from "@local/hash-graph-sdk/entity";

type Request = {
  lookup: Lookup;
  entityId?: EntityId;
  sourceValue?: unknown;
};

export const useLookupPage = (
  lookup: Lookup,
  entityId: EntityId | undefined,
  sourceValue: unknown,
  skip: boolean,
) => {
  const client = useApolloClient();
  const { direction, typeBaseUrl, filters, match, comparison } = lookup;
  // Editing labels or moving a column leaves the query and loaded pages intact.
  const request = useMemo<Request>(
    () => ({
      lookup: {
        direction,
        typeBaseUrl,
        filters,
        match,
        comparison,
        columns: [],
      },
      entityId,
      sourceValue,
    }),
    [direction, typeBaseUrl, filters, match, comparison, entityId, sourceValue],
  );
  const [attempt, setAttempt] = useState<{
    request: Request;
    previous?: QueryEntitiesResponse;
  }>();
  const [response, setResponse] = useState<{
    request: Request;
    data?: QueryEntitiesResponse;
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
  return {
    data: current?.data,
    loading: !skip && (!current || !!current.loading),
    error: current?.error,
    refresh: () => setAttempt({ request }),
    loadMore: () => setAttempt({ request, previous: current?.data }),
  };
};
