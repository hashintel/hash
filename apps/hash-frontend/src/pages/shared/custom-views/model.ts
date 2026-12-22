import { z } from "zod";

import {
  entityIdFromComponents,
  extractBaseUrl,
  isBaseUrl,
} from "@blockprotocol/type-system";
import { generateUuidFromName } from "@local/hash-isomorphic-utils/generate-uuid";

import type {
  BaseUrl,
  ClosedMultiEntityType,
  EntityTypeWithMetadata,
  EntityUuid,
  VersionedUrl,
  WebId,
} from "@blockprotocol/type-system";

const baseUrl = z.custom<BaseUrl>(
  (value) => typeof value === "string" && isBaseUrl(value),
);

const metricSchema = z.union([
  z.object({ operation: z.literal("count") }),
  z.object({
    operation: z.enum(["sum", "average"]),
    property: baseUrl,
  }),
]);
export type Metric = z.infer<typeof metricSchema>;

export const layoutSchema = z.object({
  fields: z.array(baseUrl).max(6),

  lookup: z
    .object({
      typeBaseUrl: baseUrl,
      direction: z.enum(["instances", "outgoing", "incoming"]),
      columns: z.array(baseUrl).max(7),

      metrics: z.array(metricSchema).max(6).optional(),
      metric: baseUrl.optional(),
    })
    .optional(),
});

export type Layout = z.infer<typeof layoutSchema>;
export type Lookup = NonNullable<Layout["lookup"]>;

// Older dashboards stored one property for both aggregates and its table column.
export const lookupParts = ({
  metric,
  metrics,
  columns,
}: Lookup): { columns: BaseUrl[]; metrics: Metric[] } => ({
  columns: metric && !columns.includes(metric) ? [...columns, metric] : columns,
  metrics:
    metrics ??
    (metric
      ? [
          { operation: "count" },
          { operation: "sum", property: metric },
          { operation: "average", property: metric },
        ]
      : [{ operation: "count" }]),
});

export const metricKey = (metric: Metric) =>
  metric.operation === "count" ? "count" : metric.operation + metric.property;

export type ViewTarget = {
  kind: "type" | "entity";
  type: EntityTypeWithMetadata;
  webId: WebId;
  depth: number;
  ancestors: BaseUrl[];
};

export type View = ViewTarget & {
  id: string;
  isDefault: boolean;
  name: string;
  layout: Layout;
};

export const viewId = ({ webId, kind, type }: ViewTarget) => {
  const entityUuid = generateUuidFromName(
    `custom-view/${kind}/${type.metadata.recordId.baseUrl}`,
    webId,
  ) as EntityUuid;
  return { entityUuid, entityId: entityIdFromComponents(webId, entityUuid) };
};

export const viewTargets = ({
  type,
  closedType,
  entityTypes,
  parentIds,
}: {
  type?: EntityTypeWithMetadata;
  closedType?: ClosedMultiEntityType;
  entityTypes: EntityTypeWithMetadata[];
  parentIds: Record<VersionedUrl, VersionedUrl[]>;
}): ViewTarget[] => {
  if (type && "webId" in type.metadata) {
    const target = {
      type,
      webId: type.metadata.webId,
      depth: 0,
      ancestors: [],
    };
    return [
      { ...target, kind: "type" },
      { ...target, kind: "entity" },
    ];
  }
  if (!closedType) {
    return [];
  }

  const types = new Map(entityTypes.map((item) => [item.schema.$id, item]));
  const targets = new Map<BaseUrl, ViewTarget>();
  for (const direct of closedType.allOf) {
    for (const { $id, depth } of [
      { $id: direct.$id, depth: 0 },
      ...direct.allOf,
    ]) {
      const candidate = types.get($id);
      const key = extractBaseUrl($id);
      if (
        !candidate ||
        !("webId" in candidate.metadata) ||
        (targets.get(key)?.depth ?? Infinity) <= depth
      ) {
        continue;
      }
      targets.set(key, {
        type: candidate,
        webId: candidate.metadata.webId,
        kind: "entity",
        depth,
        ancestors: (parentIds[$id] ?? []).map(extractBaseUrl),
      });
    }
  }
  return [...targets.values()].sort(
    (left, right) =>
      left.depth - right.depth ||
      left.type.schema.title.localeCompare(right.type.schema.title),
  );
};

export const selectDefaultView = (views: View[], fromType?: string) => {
  // An entity can explicitly list both a type and its ancestor at depth zero.
  const ancestors = new Set(views.flatMap((view) => view.ancestors));
  const specific = views.filter(
    (view) =>
      view.isDefault && !ancestors.has(view.type.metadata.recordId.baseUrl),
  );
  const depth = Math.min(...specific.map((view) => view.depth));
  const nearest = specific.filter((view) => view.depth === depth);
  if (nearest.length === 1) {
    return nearest[0];
  }
  return nearest.find(
    (view) => view.type.metadata.recordId.baseUrl === fromType,
  );
};
