/** How the expression editor writes a value: in the row under the field and beside a name in the list. */
import type { ExpressionValue } from "@hashintel/petrinaut-core";

/** A number as the editor writes it: an integer whole, any other to six significant digits. */
export const formatNumber = (value: number): string =>
  String(Number.isInteger(value) ? value : Number(value.toPrecision(6)));

/**
 * A value as the editor writes it beside a name: a list by how many tokens
 * it holds. Nothing that has a name is a text, so a text is written nowhere.
 */
export const writeValue = (value: ExpressionValue): string | null => {
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? formatNumber(value) : null;
  }
  if (value === null || typeof value === "string" || value.count === null) {
    return null;
  }
  return `${value.count} token${value.count === 1 ? "" : "s"}`;
};
