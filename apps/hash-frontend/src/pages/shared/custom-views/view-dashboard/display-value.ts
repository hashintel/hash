import { stringifyPropertyValue } from "@local/hash-isomorphic-utils/stringify-property-value";

const numberFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
});
export const displayValue = (value: unknown, field?: string) => {
  if (typeof value !== "number") {
    return stringifyPropertyValue(value) || "—";
  }
  if (field && /(?:-|\/)year\/$/.test(field) && Number.isInteger(value)) {
    return String(value);
  }
  return numberFormat.format(value);
};
