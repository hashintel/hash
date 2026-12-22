import { stringifyPropertyValue } from "@local/hash-isomorphic-utils/stringify-property-value";

const numberFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
});
export const displayValue = (value: unknown) =>
  typeof value === "number"
    ? numberFormat.format(value)
    : stringifyPropertyValue(value) || "—";
