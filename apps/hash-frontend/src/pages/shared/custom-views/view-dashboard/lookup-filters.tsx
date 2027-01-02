import { SegmentedControl } from "@hashintel/ds-components";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";

import { PropertyFilterChip } from "../../entities-visualizer/header/filter-ribbon/property-filter-chip";
import {
  getDefaultOperatorForKind,
  getOperatorsForKind,
} from "../../entities-visualizer/shared/property-filters/get-operators-for-kind";
import { maxFilters } from "../model";
import { hint } from "../styles";
import { AddItems } from "./add-items";

import type { SwitchablePropertyOption } from "../../entities-visualizer/header/filter-ribbon/property-filter-chip";
import type { PropertyFilter } from "../../entities-visualizer/shared/property-filters/property-filter";
import type { Lookup } from "../model";
import type { ReactNode } from "react";

const makeFilter = (
  { baseUrl, title, kind, enumOptions }: SwitchablePropertyOption,
  id = generateUuid(),
): PropertyFilter => ({
  id,
  baseUrl,
  title,
  kind,
  enumOptions,
  operator: getDefaultOperatorForKind(kind),
});

const describe = (filter: PropertyFilter) => {
  const operator = getOperatorsForKind(filter.kind).find(
    (item) => item.operator === filter.operator,
  );
  const values =
    filter.operator === "isNoneOf"
      ? filter.values?.join(", ")
      : [filter.value, filter.secondValue]
          .filter((value) => value !== undefined)
          .join(" and ");
  return [filter.title, operator?.label, values].filter(Boolean).join(" ");
};

export const LookupFilters = ({
  lookup,
  options,
  onChange,
  table = false,
  children,
}: {
  lookup: Lookup;
  table?: boolean;
  children?: ReactNode;
  options?: SwitchablePropertyOption[];
  onChange: (next: Lookup) => void;
}) => {
  const { filters = [], match = "all" } = table ? (lookup.table ?? {}) : lookup;
  const count =
    (lookup.filters?.length ?? 0) + (lookup.table?.filters?.length ?? 0);
  const update = (next: Pick<Lookup, "filters" | "match">) =>
    onChange(
      table
        ? { ...lookup, table: { ...lookup.table, ...next } }
        : { ...lookup, ...next },
    );
  if (!options) {
    return (
      <>
        {children}
        {filters.length ? (
          <p className={hint}>
            {table && "Table filters · "}
            {filters.map(describe).join(match === "all" ? " and " : " or ")}
          </p>
        ) : null}
      </>
    );
  }
  if (!filters.length && !options.length) {
    return children;
  }
  const change = (next: PropertyFilter[]) =>
    update({
      filters: next,
      match: next.length > 1 ? match : undefined,
    });
  return (
    <AddItems
      title={table ? null : "View filters"}
      action={table ? "Add table filter" : "Add filter"}
      limit={count >= maxFilters}
      options={options.map((property) => ({
        id: property.baseUrl,
        label: property.title,
        onAdd: () => change([...filters, makeFilter(property)]),
      }))}
    >
      {children}
      {filters.length > 1 && (
        <SegmentedControl
          size="sm"
          aria-label={table ? "Match table filters" : "Match view filters"}
          items={[
            { value: "all", label: "Match all" },
            { value: "any", label: "Match any" },
          ]}
          value={match}
          onChange={(value) => update({ match: value })}
        />
      )}
      {filters.map((filter) => {
        const replace = (next: PropertyFilter) =>
          change(filters.map((item) => (item === filter ? next : item)));
        return (
          <PropertyFilterChip
            key={filter.id}
            filter={
              filter.kind === "enum"
                ? {
                    ...filter,
                    enumOptions: options.find(
                      (item) => item.baseUrl === filter.baseUrl,
                    )?.enumOptions,
                  }
                : filter
            }
            propertyOptions={options}
            onSwitchProperty={(property) =>
              replace(makeFilter(property, filter.id))
            }
            onCommit={replace}
            onRemove={() => change(filters.filter((item) => item !== filter))}
          />
        );
      })}
    </AddItems>
  );
};
