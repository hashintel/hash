import { z } from "zod";

import {
  entityIdFromComponents,
  extractBaseUrl,
  isBaseUrl,
} from "@blockprotocol/type-system";
import { generateUuidFromName } from "@local/hash-isomorphic-utils/generate-uuid";

import { getOperatorsForKind } from "../entities-visualizer/shared/property-filters/get-operators-for-kind";

import type {
  BaseUrl,
  ClosedMultiEntityType,
  EntityEditionId,
  EntityId,
  EntityTypeWithMetadata,
  EntityUuid,
  VersionedUrl,
  WebId,
} from "@blockprotocol/type-system";

const baseUrl = z.custom<BaseUrl>(
  (value) =>
    typeof value === "string" && value.length <= 2048 && isBaseUrl(value),
);

const label = z.string().trim().min(1).max(64);
const labels = z.record(baseUrl, label);

// Compares a date with the first value recorded for `property`, which can be
// the same property, or belong to the entities that the view looks up.
const schedule = z.object({
  property: baseUrl,
  linked: z.literal(true).optional(),
});
export type Schedule = z.infer<typeof schedule>;
const schedules = z
  .record(baseUrl, schedule)
  .refine((value) => Object.keys(value).length <= 7);
export type Schedules = z.infer<typeof schedules>;

const ranking = z.enum(["highest", "lowest"]);
const metricSchema = z.union([
  z.object({
    operation: ranking,
    linkType: baseUrl,
    direction: z.enum(["incoming", "outgoing"]),
    label: label.optional(),
  }),

  z.object({ operation: z.literal("count"), label: label.optional() }),
  z.object({
    operation: z.enum(["sum", "average", "highest", "lowest"]),
    property: baseUrl,
    label: label.optional(),
  }),
]);
export type Metric = z.infer<typeof metricSchema>;

export const maxFilters = 12;
const filterText = z.string().max(1024);
const boundedList = <T extends z.ZodType>(item: T, limit: number) =>
  z.preprocess(
    (raw) => (Array.isArray(raw) && raw.length <= limit ? raw : null),
    z.array(item),
  );

const propertyFilter = z
  .object({
    id: z.string().uuid(),
    baseUrl,
    title: z.string().max(256),
    kind: z.enum(["number", "string", "boolean", "enum", "textList", "opaque"]),
    operator: z.enum([
      "equals",
      "notEquals",
      "greaterThan",
      "greaterThanOrEqual",
      "lessThan",
      "lessThanOrEqual",
      "between",
      "contains",
      "startsWith",
      "endsWith",
      "isTrue",
      "isFalse",
      "isNoneOf",
      "isEmpty",
      "hasAnyValue",
      "included",
    ]),
    value: filterText.optional(),
    secondValue: filterText.optional(),
    values: boundedList(filterText, 32)
      .transform((values) => [...new Set(values)])
      .optional(),
  })
  .refine(({ kind, operator }) =>
    getOperatorsForKind(kind).some((option) => option.operator === operator),
  );

// Budget for repeated JSON property paths before expanding ranges or enum exclusions.
export const filterSchema = boundedList(propertyFilter, maxFilters).refine(
  (filters) => {
    const encoder = new TextEncoder();
    let remaining = 32 * 1024;
    for (const filter of filters) {
      const parameters =
        filter.operator === "isNoneOf"
          ? (filter.values ?? [])
          : [filter.value, filter.secondValue];
      for (const parameter of parameters) {
        remaining -=
          128 +
          encoder.encode(JSON.stringify([filter.baseUrl, parameter])).length;
        if (remaining < 0) {
          return false;
        }
      }
    }
    return true;
  },
);

const conditions = {
  filters: filterSchema.optional(),
  match: z.enum(["all", "any"]).optional(),
};

export const maxFilePreviews = 4;

// Each viewer resolves the linked files afresh. Never persist a sample file or its URL.
const filePreview = z.object({
  id: z.string().uuid(),
  label: z.string().trim().max(64).optional(),
  format: z.enum(["image", "pdf", "docx"]).optional(),
  direction: z.enum(["outgoing", "incoming"]),
  linkType: baseUrl.optional(),
});
export type FilePreview = z.infer<typeof filePreview>;

export const layoutSchema = z.object({
  filePreviews: boundedList(filePreview, maxFilePreviews)
    .refine((items) => new Set(items.map(({ id }) => id)).size === items.length)
    .optional(),
  fields: boundedList(baseUrl, 6),
  fieldLabels: labels.optional(),
  fieldSchedules: schedules.optional(),
  lookup: z
    .object({
      typeBaseUrl: baseUrl,
      direction: z.enum(["instances", "outgoing", "incoming", "matching"]),
      // `direction` finds entities of this type, whose own links in the
      // direction given here lead to the results.
      through: z
        .object({
          typeBaseUrl: baseUrl,
          direction: z.enum(["outgoing", "incoming"]),
        })
        .optional(),
      comparison: z
        .object({ source: baseUrl.optional(), target: baseUrl })
        .optional(),
      ...conditions,
      columns: boundedList(baseUrl, 7),
      columnLabels: labels.optional(),
      columnSchedules: schedules.optional(),
      metrics: boundedList(metricSchema, 6).optional(),
      showTable: z.boolean().optional(),
      table: z
        .object({
          sort: z
            .object({
              field: z.union([z.literal("entity"), baseUrl]),
              direction: z.enum(["ascending", "descending"]),
            })
            .optional(),
          groupBy: baseUrl.optional(),
          ...conditions,
        })
        .optional(),
      grid: boundedList(
        z
          .object({
            i: z.string().max(2100),
            x: z.number().int().min(0).max(11),
            y: z.number().int().min(0).max(200),
            w: z.number().int().min(3).max(12),
            h: z.number().int().min(3).max(24),
          })
          .refine(({ x, w }) => x + w <= 12),
        7,
      ).optional(),
    })
    .refine(
      ({ direction, through }) =>
        !through || direction === "outgoing" || direction === "incoming",
    )
    .optional(),
});

export type Layout = z.infer<typeof layoutSchema>;
export type Lookup = NonNullable<Layout["lookup"]>;
export type TableSettings = NonNullable<Lookup["table"]>;

export const lookupParts = ({
  metrics = [{ operation: "count" }],
  columns,
}: Lookup): { columns: BaseUrl[]; metrics: Metric[] } => ({ columns, metrics });

export const hasLookupContent = (lookup?: Lookup) =>
  !!lookup &&
  (lookup.showTable !== false || lookupParts(lookup).metrics.length > 0);

export const hasViewContent = (layout: Layout) =>
  layout.fields.length > 0 ||
  !!layout.filePreviews?.length ||
  hasLookupContent(layout.lookup);

export const metricKey = (metric: Metric) =>
  metric.operation === "count"
    ? "count"
    : "linkType" in metric
      ? metric.operation + metric.direction + metric.linkType
      : metric.operation + metric.property;

// Keep labels attached to their properties when reordering and drop them on removal.
export const updateLabels = (
  fields: BaseUrl[],
  previous: Layout["fieldLabels"],
  edit?: { field: BaseUrl; label?: string },
) => {
  const next: Record<BaseUrl, string> = {};
  for (const field of fields) {
    const value = edit?.field === field ? edit.label : previous?.[field];
    if (value) {
      next[field] = value;
    }
  }
  return Object.keys(next).length ? next : undefined;
};

export const updateSchedules = (
  fields: BaseUrl[],
  previous?: Schedules,
  edit?: { field: BaseUrl; schedule?: Schedule },
) => {
  const next: Schedules = {};
  for (const field of fields) {
    const value = edit?.field === field ? edit.schedule : previous?.[field];
    if (value) {
      next[field] = value;
    }
  }
  return Object.keys(next).length ? next : undefined;
};

export type ViewTarget = {
  kind: "type" | "entity";
  type: EntityTypeWithMetadata;
  webId: WebId;
  depth: number;
  ancestors: BaseUrl[];
};

export type StoredView = {
  entityId: EntityId;
  editionId: EntityEditionId;
  createdAt: string;
  editable: boolean;
};

export type View = ViewTarget & {
  record?: StoredView & { published: boolean; promotedAt?: string };
  id: string;
  isDefault: boolean;
  name: string;
  layout: Layout;
};

export const viewScope = ({ kind, type }: ViewTarget) =>
  `${kind}:${type.metadata.recordId.baseUrl}`;

// Stable route identifiers for the built-in layout and menu group. The graph
// assigns a separate ID to each saved layout, including overrides of built-ins.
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
