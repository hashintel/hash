import type { JsonValue, SDCPN } from "../types/sdcpn";

/**
 * A copy of a document, or of a part of one, that shares nothing with it and
 * has no key set to `undefined`, as if it had been written to JSON and read
 * back.
 */
export const copyValue = (value: unknown): JsonValue => {
  if (Array.isArray(value)) {
    return value.map(copyValue);
  }
  if (typeof value === "object" && value !== null) {
    const copy: Record<string, JsonValue> = {};
    for (const [key, held] of Object.entries(value)) {
      if (held !== undefined) {
        copy[key] = copyValue(held);
      }
    }
    return copy;
  }
  return value as JsonValue;
};

/** A copy of a net that can be written on, as {@link copyValue} makes one. */
export const copyNet = <Net extends SDCPN>(net: Net): Net =>
  copyValue(net) as unknown as Net;
