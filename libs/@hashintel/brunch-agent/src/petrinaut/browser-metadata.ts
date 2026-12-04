import type { NetStructure } from "./net-readers";

/** Key-order-independent JSON; the wire form wherever both sides serialize one value. */
export const canonicalContent: {
  (value: object): string;
  (value: unknown): string | undefined;
} = (value: unknown) => {
  const normalize = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(normalize);
    if (typeof entry === "object" && entry !== null)
      return Object.fromEntries(
        Object.entries(entry)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, item]) => [key, normalize(item)]),
      );
    return entry;
  };
  return JSON.stringify(normalize(value));
};

/**
 * Fields a host tool hands its own call's result metadata, beside the
 * revision fields; the model never reads them.
 */
export type HostToolResultMetadata = { readonly [field: string]: unknown };

/** Host-only context; the canonical Petrinaut output is unchanged. */
export interface ClientToolResultMetadata extends HostToolResultMetadata {
  readonly documentRevision: {
    readonly before?: string;
    readonly after?: string;
  };
  /** The net's structure after a settled document change, for the model's read-back. */
  readonly readBack?: NetStructure;
}

export const parseClientToolResultMetadata = (
  value: unknown,
): ClientToolResultMetadata | undefined => {
  if (
    typeof value !== "object" ||
    value === null ||
    !("documentRevision" in value)
  )
    return undefined;
  const revision = value.documentRevision;
  if (typeof revision !== "object" || revision === null) return undefined;
  const fields = revision as Record<string, unknown>;
  const readBack = "readBack" in value ? value.readBack : undefined;
  return {
    documentRevision: {
      ...(typeof fields.before === "string" ? { before: fields.before } : {}),
      ...(typeof fields.after === "string" ? { after: fields.after } : {}),
    },
    ...(typeof readBack === "object" && readBack !== null
      ? { readBack: readBack as NetStructure }
      : {}),
  };
};
