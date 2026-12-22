import { extractEntityUuidFromEntityId } from "@blockprotocol/type-system";
import {
  deserializeQueryEntitiesResponse,
  getClosedMultiEntityTypeFromMap,
} from "@local/hash-graph-sdk/entity";
import { generateEntityLabel } from "@local/hash-isomorphic-utils/generate-entity-label";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import {
  blockProtocolPropertyTypes,
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import {
  constructDashboardRelativeUrl,
  constructPageRelativeUrl,
} from "../../../../lib/routes";
import { isItemArchived } from "../../../is-archived";
import { isEntityPageEntity } from "../../../is-of-type";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
} from "../../../../graphql/api-types.gen";
import type { SlideItem } from "../../../../pages/shared/slide-stack/types";
import type {
  DataType,
  EntityType,
  PropertyType,
  EntityId,
} from "@blockprotocol/type-system";
import type { Filter } from "@local/hash-graph-client";

export type Result = {
  title: string;
  detail: string;
  kind:
    | "Entity"
    | "Page"
    | "Dashboard"
    | "Entity type"
    | "Link type"
    | "Data type"
    | "Property type";
  target:
    | SlideItem
    | { kind: "page"; itemId: EntityId; href: string }
    | { kind: "propertyType"; itemId: string; description: string };
};

// The graph's substring operator is case-sensitive. Search both the declared
// label and the common fallback properties used by generateEntityLabel.
export const entityRequest = (
  term: string,
): QueryEntitiesQueryVariables["request"] => {
  const lower = term.toLowerCase();
  const variants = [
    ...new Set([
      term,
      lower,
      term.toUpperCase(),
      lower.replace(/\b\w/g, (letter) => letter.toUpperCase()),
      lower.charAt(0).toUpperCase() + lower.slice(1),
    ]),
  ];
  const paths = [
    ["label"],
    ...[
      blockProtocolPropertyTypes.name,
      blockProtocolPropertyTypes.displayName,
      blockProtocolPropertyTypes.fileName,
      systemPropertyTypes.title,
      systemPropertyTypes.shortname,
      systemPropertyTypes.preferredName,
      systemPropertyTypes.organizationName,
    ].map((property) => ["properties", property.propertyTypeBaseUrl]),
  ];
  const matches: Filter[] = paths.flatMap((path) =>
    variants.map((parameter): Filter => ({
      containsSegment: [{ path }, { parameter }],
    })),
  );
  return {
    filter: {
      all: [
        { equal: [{ path: ["archived"] }, { parameter: false }] },
        { any: matches },
      ],
    },
    includeDrafts: false,
    includePermissions: false,
    includeEntityTypes: "closed",
    temporalAxes: currentTimeInstantTemporalAxes,
    limit: 30,
  };
};

export const entityResults = (
  data: QueryEntitiesQuery,
  owner: (id: EntityId) => string,
) => {
  const { entities, closedMultiEntityTypes } = deserializeQueryEntitiesResponse(
    data.queryEntities,
  );
  const results: Result[] = [];
  for (const entity of entities) {
    if (isItemArchived(entity)) {
      continue;
    }
    const itemId = entity.entityId;
    const closed = closedMultiEntityTypes
      ? getClosedMultiEntityTypeFromMap(
          closedMultiEntityTypes,
          entity.metadata.entityTypeIds,
        )
      : null;
    const shortname = owner(itemId);
    const isPage = isEntityPageEntity(entity);
    const isDashboard = entity.metadata.entityTypeIds.includes(
      systemEntityTypes.dashboard.entityTypeId,
    );
    const uuid = extractEntityUuidFromEntityId(itemId);
    const href = isDashboard
      ? constructDashboardRelativeUrl({ dashboardEntityUuid: uuid })
      : isPage && shortname && shortname !== "unknown"
        ? constructPageRelativeUrl({
            workspaceShortname: shortname,
            pageEntityUuid: uuid,
          })
        : undefined;
    results.push({
      title: generateEntityLabel(closed, entity),
      detail: [
        closed?.allOf.map((type) => type.title).join(", "),
        shortname && shortname !== "unknown" && `@${shortname}`,
      ]
        .filter(Boolean)
        .join(" · "),
      kind: isPage ? "Page" : isDashboard ? "Dashboard" : "Entity",
      target: href
        ? { kind: "page", itemId, href }
        : { kind: "entity", itemId },
    });
  }
  return results;
};

export const typeResult = (
  schema: Pick<
    EntityType | PropertyType | DataType,
    "$id" | "kind" | "title" | "description"
  >,
  isLink = false,
): Result => {
  const { title, $id: itemId, kind, description } = schema;
  const url = new URL(itemId);
  const namespace = url.pathname.split("/")[1];
  return {
    title,
    detail: namespace?.startsWith("@") ? namespace : url.host,
    kind:
      kind === "entityType"
        ? isLink
          ? "Link type"
          : "Entity type"
        : kind === "dataType"
          ? "Data type"
          : "Property type",
    target:
      kind === "propertyType"
        ? { kind, itemId, description }
        : { kind, itemId },
  };
};

/** Reserve space for both sets, even when dozens of types have the same prefix. */
export const rankResults = (
  term: string,
  entities: Result[],
  types: Result[],
) => {
  const needle = term.trim().toLowerCase();
  if (!needle) {
    return [];
  }
  const rank = (item: Result) => {
    const title = item.title.toLowerCase();
    if (title === needle) {
      return 0;
    }
    if (title.startsWith(needle)) {
      return 1;
    }
    if (title.includes(needle)) {
      return 2;
    }
    return 3;
  };
  const order = (a: Result, b: Result) =>
    rank(a) - rank(b) ||
    a.title.localeCompare(b.title, undefined, { numeric: true }) ||
    a.target.itemId.localeCompare(b.target.itemId);
  return [
    ...entities.slice().sort(order).slice(0, 12),
    ...types
      .filter((item) => rank(item) < 3)
      .sort(order)
      .slice(0, 12),
  ].sort(order);
};
