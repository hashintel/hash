import { useApolloClient } from "@apollo/client";
import { useEffect, useState } from "react";

import { deserializeQueryEntitiesResponse } from "@local/hash-graph-sdk/entity";

import { queryEntitiesQuery } from "../../../../graphql/queries/knowledge/entity.queries";
import { compareWithSchedule, latestDate, loadFirstValues } from "../schedule";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
} from "../../../../graphql/api-types.gen";
import type { Schedules } from "../model";
import type { FirstValues, ScheduleStatus } from "../schedule";
import type { BaseUrl, EntityId } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

const noEntities: HashEntity[] = [];

/** Compares dates with the first value recorded for the date they follow. */
export const useScheduleStatus = (
  items: HashEntity[],
  schedules: Schedules = {},
  linkedItems = noEntities,
) => {
  const client = useApolloClient();
  const [response, setResponse] = useState<{
    firstValues?: FirstValues;
    error?: boolean;
  }>({});
  const fields = [
    ...new Set(Object.values(schedules).map(({ property }) => property)),
  ];
  const editions = [...items, ...linkedItems].map((item) => [
    item.entityId,
    item.metadata.recordId.editionId,
  ]);
  const requestKey = JSON.stringify(
    fields.length ? { editions, fields } : { editions: [], fields },
  );
  useEffect(() => {
    const request = JSON.parse(requestKey) as {
      editions: [EntityId, string][];
      fields: BaseUrl[];
    };
    if (!request.editions.length) {
      setResponse({});
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    void loadFirstValues(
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
      request.editions.map(([entityId]) => entityId),
      request.fields,
    )
      .then((firstValues) => {
        if (!signal.aborted) {
          setResponse({ firstValues });
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          setResponse({ error: true });
        }
      });
    return () => controller.abort();
  }, [client, requestKey]);

  return {
    error: !!response.error,
    statusFor: (
      item: HashEntity,
      field: BaseUrl,
    ): ScheduleStatus | undefined => {
      const schedule = schedules[field];
      if (!schedule) {
        return;
      }
      const firstValue = ({ entityId }: HashEntity) =>
        response.firstValues?.get(entityId)?.get(schedule.property);
      return compareWithSchedule(
        item.properties[field],
        schedule.linked
          ? latestDate(linkedItems.map(firstValue))
          : firstValue(item),
        !schedule.linked && schedule.property === field,
      );
    },
  };
};
