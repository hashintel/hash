import { displayValue } from "./display-value";
import { numericUnit } from "./metrics";

import type { TableSettings } from "../model";
import type { Result } from "./metrics";

const byName = new Intl.Collator(undefined, { numeric: true });

const missing = (value: unknown) => value == null || value === "";

type Unit = ReturnType<typeof numericUnit>;
const compare = (
  left: unknown,
  right: unknown,
  descending: boolean,
  leftUnit?: Unit,
  rightUnit?: Unit,
) => {
  if (missing(left) || missing(right)) {
    return Number(missing(left)) - Number(missing(right));
  }
  // Keep incompatible numeric scales in separate runs in either direction.
  if (!!leftUnit !== !!rightUnit) {
    return leftUnit ? -1 : 1;
  }
  if (leftUnit && rightUnit && leftUnit.key !== rightUnit.key) {
    return leftUnit.key < rightUnit.key ? -1 : 1;
  }
  const order =
    typeof left === "number" && typeof right === "number"
      ? left - right
      : byName.compare(displayValue(left), displayValue(right));
  return descending ? -order : order;
};

type Group = { key: string; value: unknown; unit?: Unit; rows: Result[] };

export const groupTableRows = (
  results: Result[],
  { sort, groupBy }: TableSettings = {},
) => {
  const groups = new Map<string, Group>();
  const field = sort?.field ?? "entity";
  const descending = sort?.direction === "descending";
  const valueFor = ({ item, label }: Result) =>
    field === "entity" ? label : item.properties[field];

  const units = new Map<Result, Unit>();
  for (const result of results) {
    if (field !== "entity") {
      units.set(result, numericUnit(result.item, field));
    }
    const value = groupBy ? result.item.properties[groupBy] : undefined;
    const unit = groupBy ? numericUnit(result.item, groupBy) : undefined;
    const key = missing(value) ? "" : JSON.stringify([value, unit?.key]);
    const group = groups.get(key) ?? { key, value, unit, rows: [] };
    group.rows.push(result);
    groups.set(key, group);
  }

  // Keep metric results and tie-breaking independent of the table's order.
  for (const group of groups.values()) {
    group.rows.sort(
      (left, right) =>
        compare(
          valueFor(left),
          valueFor(right),
          descending,
          units.get(left),
          units.get(right),
        ) ||
        byName.compare(left.label, right.label) ||
        left.item.entityId.localeCompare(right.item.entityId),
    );
  }
  return Array.from(groups.values()).sort((left, right) =>
    compare(
      left.value,
      right.value,
      groupBy === field && descending,
      left.unit,
      right.unit,
    ),
  );
};
