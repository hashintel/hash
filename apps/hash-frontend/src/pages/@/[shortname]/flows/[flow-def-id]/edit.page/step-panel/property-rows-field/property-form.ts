import {
  validateBaseUrl,
  validateVersionedUrl,
} from "@blockprotocol/type-system";
import { propertyValueTarget } from "@local/hash-isomorphic-utils/flows/built-sources";
import { canConnect } from "@local/hash-isomorphic-utils/flows/can-connect";

import { getKindLabel, withArticle } from "../../shared/value-display";
import { hasOnlyKeys, isRecord } from "../shared/condition-targets";

import type { PropertyValueKind } from "../shared/condition-properties";
import type { BaseUrl, VersionedUrl } from "@blockprotocol/type-system";
import type {
  ConnectionSource,
  ConnectionTarget,
} from "@local/hash-isomorphic-utils/flows/can-connect";
import type {
  BuiltSource,
  PropertyValueSource,
  StepInputSource,
  ValueSource,
} from "@local/hash-isomorphic-utils/flows/types";

/** A property's value as a row types it: text for text, dates and times, a number, or true or false. */
export type RowValue = string | number | boolean;

/** A value a row takes instead of a typed one: a flow input, an earlier step's output, or a For each's item. */
export type RowSource = Exclude<ValueSource, { kind: "constant" }>;

/**
 * A value for a property, typed or taken from `from`, with the data type the graph checks it against.
 */
export type SetRow = {
  propertyBaseUrl: BaseUrl;
  op: "set";
  dataTypeId: VersionedUrl;
} & (
  | { value: RowValue; from?: undefined }
  | { value?: undefined; from: RowSource }
);

type TypedSetRow = Extract<SetRow, { value: RowValue }>;

/** Update entity's removal of a property. */
export type RemoveRow = { propertyBaseUrl: BaseUrl; op: "remove" };

export type PropertyRow = SetRow | RemoveRow;

/** What can feed the value of a property of a kind: what the definition lets any property take, of that kind only. */
export const getPropertyValueTarget = ({
  kind,
}: PropertyValueKind): ConnectionTarget => ({
  ...propertyValueTarget,
  oneOfPayloadKinds: [kind],
});

/**
 * What's wrong with a row taking a value of `shape`, if it's of another kind than its property: a flow input that was
 * a number when it was picked may be text now. Only the rows can tell, as a flow is validated without the ontology:
 * the validator checks that the value is one a property can hold, and reports anything else wrong with it.
 */
export const getSourceKindError = (
  valueKind: PropertyValueKind,
  shape: ConnectionSource | null,
): string | undefined => {
  if (!shape) {
    return undefined;
  }

  const check = canConnect({
    source: shape,
    target: getPropertyValueTarget(valueKind),
  });

  if (check.ok || check.problem !== "payloadKind") {
    return undefined;
  }

  const [needed, given] = [valueKind.kind, shape.payloadKind].map(
    (payloadKind) => withArticle(getKindLabel({ payloadKind, array: false })),
  );

  return `Needs ${needed} value, but this is ${given} value`;
};

/**
 * A row's value with its source. A typed one is a constant of the kind its JSON value is: what the graph checks it
 * against is its data type.
 */
const toPropertyValueSource = (row: SetRow): PropertyValueSource => ({
  dataTypeId: row.dataTypeId,
  from: row.from ?? {
    kind: "constant",
    payload: {
      kind:
        typeof row.value === "number"
          ? "Number"
          : typeof row.value === "boolean"
            ? "Boolean"
            : "Text",
      value: row.value,
    },
  },
});

const isRowValue = (value: unknown): value is RowValue =>
  typeof value === "string" ||
  typeof value === "boolean" ||
  (typeof value === "number" && Number.isFinite(value));

/** Reads a scalar with its saved data type ID so the editor can show values after a property type changes. */
const readTypedRow = (
  propertyBaseUrl: BaseUrl,
  property: unknown,
): TypedSetRow | undefined => {
  if (
    !isRecord(property) ||
    !hasOnlyKeys(property, ["value", "metadata"]) ||
    !isRowValue(property.value) ||
    !isRecord(property.metadata) ||
    !hasOnlyKeys(property.metadata, ["dataTypeId"]) ||
    typeof property.metadata.dataTypeId !== "string" ||
    validateVersionedUrl(property.metadata.dataTypeId).type !== "Ok"
  ) {
    return undefined;
  }

  return {
    propertyBaseUrl,
    op: "set",
    value: property.value,
    dataTypeId: property.metadata.dataTypeId as VersionedUrl,
  };
};

/**
 * Reads one value that has a source of its own. A constant reads as a typed value; a value wrapped into a list is
 * one the rows never make.
 */
const readSourcedRow = (
  propertyBaseUrl: BaseUrl,
  { dataTypeId, from }: PropertyValueSource,
): SetRow | undefined => {
  if (validateVersionedUrl(dataTypeId).type !== "Ok") {
    return undefined;
  }

  const row = {
    propertyBaseUrl,
    op: "set" as const,
    dataTypeId: dataTypeId as VersionedUrl,
  };

  if (from.kind !== "constant") {
    return from.wrap ? undefined : { ...row, from };
  }

  const { value } = from.payload;

  return isRowValue(value) ? { ...row, value } : undefined;
};

/**
 * Create entity's properties as its input takes them: each row's value with a source of its own, in the rows' order,
 * whether typed or taken from elsewhere.
 */
export const toPropertiesSource = (rows: SetRow[]): BuiltSource => ({
  kind: "properties",
  values: rows.map((row) => ({
    propertyBaseUrl: row.propertyBaseUrl,
    ...toPropertyValueSource(row),
  })),
});

/**
 * Reads properties saved as one fixed value, as the rows saved them before each value had a source of its own. Where a
 * definition is stored doesn't keep the order of an object's keys, so the rows are in the order of their base URLs,
 * which is the same on every load.
 */
const readFixedProperties = (properties: unknown): SetRow[] | null => {
  if (
    !isRecord(properties) ||
    !hasOnlyKeys(properties, ["value"]) ||
    !isRecord(properties.value)
  ) {
    return null;
  }

  const rows = Object.entries(properties.value)
    .toSorted(([leftBaseUrl], [rightBaseUrl]) =>
      leftBaseUrl.localeCompare(rightBaseUrl),
    )
    .map(([baseUrl, property]) => {
      const parsed = validateBaseUrl(baseUrl);
      return parsed.type === "Ok"
        ? readTypedRow(parsed.inner, property)
        : undefined;
    });

  return rows.every((row) => row !== undefined) ? rows : null;
};

/**
 * Reads Create entity's saved properties back into rows, or `null` if the rows can't show them: each must give one
 * value the rows can show, and no two the same property's.
 */
export const readPropertiesForm = (
  source: StepInputSource,
): SetRow[] | null => {
  if (source.kind === "constant") {
    return source.payload.kind === "PropertyObjectWithMetadata"
      ? readFixedProperties(source.payload.value)
      : null;
  }

  if (source.kind !== "properties") {
    return null;
  }

  const rows: SetRow[] = [];

  for (const { propertyBaseUrl, ...valueSource } of source.values) {
    const parsed = validateBaseUrl(propertyBaseUrl);
    const row =
      parsed.type === "Ok" &&
      !rows.some((read) => read.propertyBaseUrl === parsed.inner)
        ? readSourcedRow(parsed.inner, valueSource)
        : undefined;

    if (!row) {
      return null;
    }

    rows.push(row);
  }

  return rows;
};

/**
 * Update entity's patches as its input takes them, one per row, each value with a source of its own. A value is an
 * `add`, which also overwrites; `replace` fails on a missing property.
 */
export const toPatchesSource = (rows: PropertyRow[]): BuiltSource => ({
  kind: "property-patches",
  patches: rows.map((row) =>
    row.op === "set"
      ? {
          op: "add",
          path: [row.propertyBaseUrl],
          ...toPropertyValueSource(row),
        }
      : { op: "remove", path: [row.propertyBaseUrl] },
  ),
});

/**
 * Reads patches into rows, or `null` if the rows can't show them: each must set or remove one property the rows can
 * show, and no two the same one. `readSetRow` reads the value of a patch that adds one.
 */
const readPatchRows = <Patch extends Record<string, unknown>>(
  patches: Patch[],
  readSetRow: (propertyBaseUrl: BaseUrl, patch: Patch) => SetRow | undefined,
): PropertyRow[] | null => {
  const rows: PropertyRow[] = [];

  for (const patch of patches) {
    if (!Array.isArray(patch.path)) {
      return null;
    }

    const [propertyBaseUrl, ...rest] = patch.path as unknown[];

    if (
      typeof propertyBaseUrl !== "string" ||
      rest.length > 0 ||
      rows.some((row) => row.propertyBaseUrl === propertyBaseUrl)
    ) {
      return null;
    }

    const parsed = validateBaseUrl(propertyBaseUrl);
    if (parsed.type !== "Ok") {
      return null;
    }

    if (patch.op === "remove" && hasOnlyKeys(patch, ["op", "path"])) {
      rows.push({ propertyBaseUrl: parsed.inner, op: "remove" });
      continue;
    }

    /* Replacing fails when the entity doesn't have the property, so the rows never make it. */
    const row =
      patch.op === "add" ? readSetRow(parsed.inner, patch) : undefined;

    if (!row) {
      return null;
    }

    rows.push(row);
  }

  return rows;
};

/** Reads Update entity's saved patches back into rows, or `null` if the rows can't show them. */
export const readPatchesForm = (
  source: StepInputSource,
): PropertyRow[] | null => {
  if (source.kind === "property-patches") {
    return readPatchRows(source.patches, (baseUrl, patch) =>
      patch.op === "remove" ? undefined : readSourcedRow(baseUrl, patch),
    );
  }

  if (source.kind !== "constant" || source.payload.kind !== "PropertyPatch") {
    return null;
  }

  const patches = source.payload.value;

  return Array.isArray(patches) && patches.every(isRecord)
    ? readPatchRows(patches, (baseUrl, patch) =>
        hasOnlyKeys(patch, ["op", "path", "property"])
          ? readTypedRow(baseUrl, patch.property)
          : undefined,
      )
    : null;
};

/**
 * The row a problem with an input is about, from where the problem is in the input's source (see `getPathInSource`):
 * the value or the patch at an index, each of which is one row. `undefined` if it's about the input as a whole.
 */
export const getProblemRowIndex = (
  pathInSource: (string | number)[],
  rows: PropertyRow[],
): number | undefined => {
  const [section, index] = pathInSource;

  return (section === "values" || section === "patches") &&
    typeof index === "number" &&
    index < rows.length
    ? index
    : undefined;
};
