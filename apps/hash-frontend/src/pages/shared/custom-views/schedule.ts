import { splitEntityId } from "@blockprotocol/type-system";
import {
  fullDecisionTimeAxis,
  generateEntityIdFilter,
} from "@local/hash-isomorphic-utils/graph-queries";

import type { BaseUrl, EntityId } from "@blockprotocol/type-system";
import type {
  HashEntity,
  QueryEntitiesRequest,
  QueryEntitiesResponse,
} from "@local/hash-graph-sdk/entity";

const calendarDate = /^\d{4}-\d{2}-\d{2}$/;
const dateTime = /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/i;

const minute = 60_000;
const hour = 60 * minute;
const units = [
  ["day", 24 * hour],
  ["hour", hour],
  ["minute", minute],
] as const;

const isDate = (value: unknown): value is string =>
  typeof value === "string" &&
  (calendarDate.test(value) || dateTime.test(value));

export type ScheduleStatus = {
  kind: "late" | "early" | "onSchedule";
  label: string;
  note?: string;
};

/** Describes a date relative to the date it was first expected to be. */
export const compareWithSchedule = (
  actual: unknown,
  expected: unknown,
  sameProperty: boolean,
): ScheduleStatus | undefined => {
  if (
    !isDate(actual) ||
    !isDate(expected) ||
    calendarDate.test(actual) !== calendarDate.test(expected)
  ) {
    return;
  }
  const difference = Date.parse(actual) - Date.parse(expected);
  const kind = difference > 0 ? "late" : "early";
  for (const [unit, length] of units) {
    const count = Math.floor(Math.abs(difference) / length);
    if (count > 0) {
      return {
        kind,
        label: `${count} ${unit}${count === 1 ? "" : "s"} ${kind}`,
        note: `${sameProperty ? "was" : "expected"} ${expected}`,
      };
    }
  }
  return { kind: "onSchedule", label: "On schedule" };
};

export const latestDate = (values: unknown[]) =>
  values
    .filter(isDate)
    .sort((left, right) => Date.parse(left) - Date.parse(right))
    .at(-1);

export type FirstValues = Map<EntityId, Map<BaseUrl, unknown>>;

const entitiesPerRequest = 50;
const maxRequestsPerGroup = 4;

/** Reads the earliest recorded value of each field, for each entity. */
export const loadFirstValues = async (
  read: (request: QueryEntitiesRequest) => Promise<QueryEntitiesResponse>,
  entityIds: EntityId[],
  fields: BaseUrl[],
): Promise<FirstValues> => {
  const loadGroup = async (group: EntityId[]) => {
    const editions: HashEntity[] = [];
    let cursor: QueryEntitiesResponse["cursor"];
    for (let requests = 0; requests < maxRequestsPerGroup; requests++) {
      const page = await read({
        filter: {
          any: group.map((entityId) =>
            generateEntityIdFilter({ entityId, includeArchived: true }),
          ),
        },
        temporalAxes: fullDecisionTimeAxis,
        includeDrafts: group.some((entityId) => !!splitEntityId(entityId)[2]),
        includePermissions: false,
        limit: 500,
        cursor,
      });
      editions.push(...page.entities);
      cursor = page.cursor;
      if (!cursor) {
        return editions;
      }
    }
    // The earliest edition may be on a page that has not been read.
    throw new Error("These entities have too many editions to compare.");
  };

  const groups: EntityId[][] = [];
  for (let start = 0; start < entityIds.length; start += entitiesPerRequest) {
    groups.push(entityIds.slice(start, start + entitiesPerRequest));
  }
  const startOf = ({ metadata }: HashEntity) =>
    Date.parse(metadata.temporalVersioning.decisionTime.start.limit);
  const editions = (await Promise.all(groups.map(loadGroup)))
    .flat()
    .sort((left, right) => startOf(left) - startOf(right));

  const firstValues: FirstValues = new Map();
  for (const { entityId, properties } of editions) {
    const values = firstValues.get(entityId) ?? new Map<BaseUrl, unknown>();
    firstValues.set(entityId, values);
    for (const field of fields) {
      const value = properties[field];
      if (value != null && !values.has(field)) {
        values.set(field, value);
      }
    }
  }
  return firstValues;
};
