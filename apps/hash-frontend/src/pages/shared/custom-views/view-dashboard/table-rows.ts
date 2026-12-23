import { displayValue } from "./display-value";

import type { TableSettings } from "../model";
import type { Result } from "./metrics";

const byName = new Intl.Collator(undefined, { numeric: true });

const missing = (value: unknown) => value == null || value === "";

const compare = (left: unknown, right: unknown, descending: boolean) => {
  if (missing(left) || missing(right)) {
    return Number(missing(left)) - Number(missing(right));
  }
  const order =
    typeof left === "number" && typeof right === "number"
      ? left - right
      : byName.compare(displayValue(left), displayValue(right));
  return descending ? -order : order;
};

type Group = { key: string; value: unknown; rows: Result[] };

export const groupTableRows = (
  results: Result[],
  { sort, groupBy }: TableSettings = {},
) => {
  const groups = new Map<string, Group>();
  const field = sort?.field ?? "entity";
  const descending = sort?.direction === "descending";
  const valueFor = ({ item, label }: Result) =>
    field === "entity" ? label : item.properties[field];

  for (const result of results) {
    const value = groupBy ? result.item.properties[groupBy] : undefined;
    const key = missing(value) ? "" : JSON.stringify(value);
    const group = groups.get(key) ?? { key, value, rows: [] };
    group.rows.push(result);
    groups.set(key, group);
  }

  // Keep metric results and tie-breaking independent of the table's order.
  for (const group of groups.values()) {
    group.rows.sort(
      (left, right) =>
        compare(valueFor(left), valueFor(right), descending) ||
        byName.compare(left.label, right.label) ||
        left.item.entityId.localeCompare(right.item.entityId),
    );
  }
  return Array.from(groups.values()).sort((left, right) =>
    compare(left.value, right.value, groupBy === field && descending),
  );
};
