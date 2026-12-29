import { useApolloClient } from "@apollo/client";
import { useMemo } from "react";

import { extractEntityUuidFromEntityId } from "@blockprotocol/type-system";
import { boundDirectiveLabel } from "@hashintel/brunch-agent";
import {
  deserializeQueryEntitiesResponse,
  getClosedMultiEntityTypeFromMap,
} from "@local/hash-graph-sdk/entity";
import { generateEntityLabel } from "@local/hash-isomorphic-utils/generate-entity-label";
import {
  currentTimeInstantTemporalAxes,
  pageOrNotificationNotArchivedFilter,
} from "@local/hash-isomorphic-utils/graph-queries";
import { systemPropertyTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { queryEntitiesQuery } from "../../../../../../graphql/queries/knowledge/entity.queries";
import { useAuthInfo } from "../../../../../shared/auth-info-context";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
} from "../../../../../../graphql/api-types.gen";
import type { Filter } from "@local/hash-graph-client";
import type { QueryEntitiesRequest } from "@local/hash-graph-sdk/entity";

/** How many entities one `#` lookup offers. */
const hashEntityLookupLimit = 8;

/**
 * The `queryEntities` request for one `#` lookup: live, non-draft,
 * unarchived entities in the given webs whose label (the value of their
 * type's `labelProperty`) or HASH `title` contains `query`, byte for byte,
 * so case-sensitively; at most {@link hashEntityLookupLimit}. An empty
 * `query` matches every entity that has a label or a title. Types are
 * resolved, so each entity can be labelled as HASH labels it.
 */
export const hashEntityLookupRequest = (
  webIds: readonly string[],
  query: string,
): QueryEntitiesRequest => ({
  filter: {
    all: [
      {
        any: webIds.map((webId): Filter => ({
          equal: [{ path: ["webId"] }, { parameter: webId }],
        })),
      },
      { equal: [{ path: ["archived"] }, { parameter: false }] },
      pageOrNotificationNotArchivedFilter,
      {
        any: [
          ["label"],
          ["properties", systemPropertyTypes.title.propertyTypeBaseUrl],
        ].map((path): Filter => ({
          containsSegment: [{ path }, { parameter: query }],
        })),
      },
    ],
  },
  temporalAxes: currentTimeInstantTemporalAxes,
  includeDrafts: false,
  includePermissions: false,
  includeEntityTypes: "resolved",
  limit: hashEntityLookupLimit,
});

/** How many leading characters of an entity's UUID tell it apart in a picker row. */
const entityUuidHintLength = 8;

type EntityDescriptionLevel = 0 | 1 | 2 | 3;

const entityDescriptionAt = (
  row: {
    readonly id: string;
    readonly typeTitle: string;
    readonly uuidHint: string;
  },
  level: EntityDescriptionLevel,
): string => {
  if (level === 0) {
    return "";
  }
  if (level === 1) {
    return row.typeTitle;
  }
  const identity = level === 2 ? row.uuidHint : row.id;
  return [row.typeTitle, identity]
    .filter((part) => part.length > 0)
    .join(" · ");
};

const nextEntityDescriptionLevel = (
  level: EntityDescriptionLevel,
): EntityDescriptionLevel => (level === 0 ? 1 : level === 1 ? 2 : 3);

/**
 * Each returned entity as a `#` suggestion: its full entity id and the label
 * HASH shows for it, from its resolved type where the response has it.
 *
 * Labels need not be unique, so entities that share one are told apart in
 * the picker by a description, which the chosen reference never carries:
 * the titles of their types where those differ, and otherwise also the start
 * of each one's entity UUID, or its whole entity id where rows would still
 * read alike (including where that start is not unique among the entities
 * sharing it). An entity whose label is unique has no description.
 */
export const hashEntityLookupResult = (response: QueryEntitiesQuery) => {
  const { entities, closedMultiEntityTypes } = deserializeQueryEntitiesResponse(
    response.queryEntities,
  );
  type Row = {
    readonly id: string;
    readonly label: string;
    readonly typeTitle: string;
    readonly uuidHint: string;
    level: EntityDescriptionLevel;
    description: string;
  };
  const groups = new Map<string, Row[]>();
  const rows: Row[] = entities.map((entity) => {
    const closedType =
      closedMultiEntityTypes === undefined
        ? null
        : getClosedMultiEntityTypeFromMap(
            closedMultiEntityTypes,
            entity.metadata.entityTypeIds,
          );
    const entityId = entity.metadata.recordId.entityId;
    const row: Row = {
      id: entityId,
      // Compared as the picker shows it, so labels that differ only past a
      // directive's bound or in line breaks are told apart.
      label: boundDirectiveLabel(generateEntityLabel(closedType, entity)),
      typeTitle: (closedType?.allOf ?? []).map(({ title }) => title).join(", "),
      uuidHint: extractEntityUuidFromEntityId(entityId).slice(
        0,
        entityUuidHintLength,
      ),
      level: 0,
      description: "",
    };
    const group = groups.get(row.label);
    if (group === undefined) {
      groups.set(row.label, [row]);
    } else {
      group.push(row);
    }
    return row;
  });
  for (const group of groups.values()) {
    if (group.length < 2) {
      continue;
    }
    for (;;) {
      const counts = new Map<string, number>();
      for (const { description } of group) {
        counts.set(description, (counts.get(description) ?? 0) + 1);
      }
      const alike = group.filter(
        ({ description, level }) =>
          level < 3 && (counts.get(description) ?? 0) > 1,
      );
      if (alike.length === 0) {
        break;
      }
      for (const row of alike) {
        row.level = nextEntityDescriptionLevel(row.level);
        row.description = entityDescriptionAt(row, row.level);
      }
    }
  }
  return rows.map(({ id, label, description }) =>
    description.length > 0
      ? { id, type: "entity" as const, label, description }
      : { id, type: "entity" as const, label },
  );
};

/** Runs one `queryEntities` request as the signed-in user. */
export type QueryEntities = (
  request: QueryEntitiesRequest,
  signal: AbortSignal,
) => Promise<QueryEntitiesQuery>;

/**
 * The `#` lookup over the given webs: what the person typed after `#`,
 * cancelled through `signal`, answered with at most
 * {@link hashEntityLookupLimit} suggestions. A failed or cancelled query
 * rejects.
 */
export const createHashEntityLookup =
  (queryEntities: QueryEntities, webIds: readonly string[]) =>
  async (query: string, signal: AbortSignal) =>
    hashEntityLookupResult(
      await queryEntities(hashEntityLookupRequest(webIds, query), signal),
    );

/**
 * The `#` lookup bound to the page's Apollo client and the signed-in user's
 * webs, or `null` while nobody with a completed signup is signed in. A new lookup replaces it
 * whenever the user or their webs change, so nothing found for one scope is
 * offered in another.
 */
export const useBrunchHashEntityLookup = () => {
  const apolloClient = useApolloClient();
  const { authenticatedUser } = useAuthInfo();
  // A user's web id is their account id. The webs are keyed as one string
  // because a refetch of the user rebuilds `memberOf`; the key keeps the
  // lookup while the webs stay the same.
  const webIdsKey =
    authenticatedUser?.accountSignupComplete === true
      ? [
          authenticatedUser.accountId,
          ...authenticatedUser.memberOf.map(({ org }) => org.webId),
        ].join("\n")
      : null;
  return useMemo(
    () =>
      webIdsKey === null
        ? null
        : createHashEntityLookup(
            async (request, signal) =>
              (
                await apolloClient.query<
                  QueryEntitiesQuery,
                  QueryEntitiesQueryVariables
                >({
                  query: queryEntitiesQuery,
                  variables: { request },
                  // Each lookup reports the entities the graph holds now, and
                  // its answer is neither read from nor kept in Apollo's cache.
                  fetchPolicy: "no-cache",
                  // Apollo would otherwise share one in-flight request between
                  // identical lookups, and cancelling either cancels both.
                  context: {
                    queryDeduplication: false,
                    fetchOptions: { signal },
                  },
                })
              ).data,
            webIdsKey.split("\n"),
          ),
    [apolloClient, webIdsKey],
  );
};
