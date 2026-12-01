import {
  validateBaseUrl,
  validateVersionedUrl,
} from "@blockprotocol/type-system";

import { hasOnlyKeys, isRecord } from "../shared/condition-targets";

import type {
  BaseUrl,
  PropertyObjectWithMetadata,
  PropertyPatchOperation,
  PropertyWithMetadata,
  VersionedUrl,
} from "@blockprotocol/type-system";

/** A property's value as a row types it: text for text, dates and times, a number, or true or false. */
export type RowValue = string | number | boolean;

/** A value for a property, with the data type the graph checks it against. */
export type SetRow = {
  propertyBaseUrl: BaseUrl;
  op: "set";
  value: RowValue;
  dataTypeId: VersionedUrl;
};

/** Update entity's removal of a property. */
export type RemoveRow = { propertyBaseUrl: BaseUrl; op: "remove" };

export type PropertyRow = SetRow | RemoveRow;

const toPropertyWithMetadata = ({
  value,
  dataTypeId,
}: SetRow): PropertyWithMetadata => ({ value, metadata: { dataTypeId } });

const readSetRow = (
  propertyBaseUrl: BaseUrl,
  property: unknown,
): SetRow | undefined => {
  if (
    !isRecord(property) ||
    !hasOnlyKeys(property, ["value", "metadata"]) ||
    (typeof property.value !== "string" &&
      typeof property.value !== "boolean" &&
      !(
        typeof property.value === "number" && Number.isFinite(property.value)
      )) ||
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

/** Create entity's properties: each row's value keyed by its property, with its data type ID. */
export const toPropertiesWithMetadata = (
  rows: SetRow[],
): PropertyObjectWithMetadata => ({
  value: Object.fromEntries(
    rows.map((row) => [row.propertyBaseUrl, toPropertyWithMetadata(row)]),
  ),
});

/** Reads Create entity's saved properties back into rows, or `null` if the rows can't show them. */
export const readPropertiesForm = (properties: unknown): SetRow[] | null => {
  if (
    !isRecord(properties) ||
    !hasOnlyKeys(properties, ["value"]) ||
    !isRecord(properties.value)
  ) {
    return null;
  }

  const rows = Object.entries(properties.value).map(([baseUrl, property]) => {
    const parsed = validateBaseUrl(baseUrl);
    return parsed.type === "Ok"
      ? readSetRow(parsed.inner, property)
      : undefined;
  });

  return rows.every((row) => row !== undefined) ? rows : null;
};

/** Update entity's patches, one per row. A value is an `add`, which also overwrites; `replace` fails on a missing property. */
export const toPropertyPatches = (
  rows: PropertyRow[],
): PropertyPatchOperation[] =>
  rows.map((row) =>
    row.op === "set"
      ? {
          op: "add",
          path: [row.propertyBaseUrl],
          property: toPropertyWithMetadata(row),
        }
      : { op: "remove", path: [row.propertyBaseUrl] },
  );

/** Reads Update entity's saved patches back into rows, or `null` if the rows can't show them. */
export const readPatchesForm = (patches: unknown): PropertyRow[] | null => {
  if (!Array.isArray(patches)) {
    return null;
  }

  const rows: PropertyRow[] = [];

  for (const patch of patches as unknown[]) {
    if (!isRecord(patch) || !Array.isArray(patch.path)) {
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

    const row =
      patch.op === "add" && hasOnlyKeys(patch, ["op", "path", "property"])
        ? readSetRow(parsed.inner, patch.property)
        : undefined;

    if (!row) {
      return null;
    }

    rows.push(row);
  }

  return rows;
};
