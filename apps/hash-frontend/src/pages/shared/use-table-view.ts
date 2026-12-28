import { arrayMove } from "@dnd-kit/sortable";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";

import { expandUrl, shortenUrl } from "./list-query";

import type { ColumnSort } from "../../components/grid/utils/sorting";
import type { Sorter } from "@hashintel/ds-components";

const layoutSchema = z.enum(["table", "graph", "grid", "flat"]);

const settingsSchema = z.object({
  layout: layoutSchema.optional(),
  groupBy: z
    .enum(["none", "type", "web", "createdBy", "lastEditedBy"])
    .default("none"),
  hidden: z.array(z.string()),
  order: z.array(z.string()).default([]),
  frozen: z.number().int().nonnegative(),
  sort: z.object({ columnKey: z.string(), direction: z.enum(["asc", "desc"]) }),
});

type Settings = z.infer<typeof settingsSchema>;
export type TableGroupBy = Settings["groupBy"];

const readSettings = (
  query: URLSearchParams,
  defaultSort: Settings["sort"],
  storageKey?: string,
): Settings => {
  // Even a filter-only link describes a complete view. Only bare list visits
  // use local preferences, whether on first load or via the breadcrumb.
  if (storageKey && !query.size) {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        return settingsSchema.parse(JSON.parse(stored));
      }
    } catch {
      // Use the defaults if storage is unavailable or the format changed.
    }
  }

  const layout = layoutSchema.safeParse(query.get("view"));
  const sort = query.get("sort");
  const group = settingsSchema.shape.groupBy.safeParse(query.get("group"));
  const frozen = query.get("freeze");
  const validFreeze =
    frozen &&
    frozen.length <= 6 &&
    [...frozen].every((digit) => digit >= "0" && digit <= "9");
  const columns = (key: string) => [
    ...new Set(query.getAll(key).filter(Boolean).map(expandUrl)),
  ];
  return {
    layout: layout.success ? layout.data : undefined,
    sort:
      sort && sort !== "-"
        ? {
            columnKey: sort.startsWith("-") ? sort.slice(1) : sort,
            direction: sort.startsWith("-") ? "desc" : "asc",
          }
        : defaultSort,
    groupBy: group.success ? group.data : "none",
    frozen: validFreeze ? Number(frozen) : 1,
    hidden: columns("hide"),
    order: columns("order"),
  };
};

// The grid appends every unspecified column in its natural order. Only send
// the prefix needed to reproduce the current order on the receiving table.
export const columnOrderForLink = (
  order: string[],
  columns?: { id: string }[],
) => {
  if (!order.length || !columns?.length) {
    return order;
  }
  const natural = columns.slice(1).map(({ id }) => id);
  const positions = new Map(natural.map((id, index) => [id, index]));
  // A different type category or filter may bring back a missing column.
  if (order.some((id) => !positions.has(id))) {
    return order;
  }
  const prefix = [...order];
  const placed = new Set(prefix);
  const firstMissing = natural.findIndex((id) => !placed.has(id));
  let boundary = firstMissing < 0 ? natural.length : firstMissing;
  while (prefix.length) {
    const last = prefix.at(-1);
    const position = last === undefined ? undefined : positions.get(last);
    if (position === undefined || position >= boundary) {
      break;
    }
    boundary = position;
    prefix.pop();
  }
  return prefix;
};

export const withTableView = (
  filters: URLSearchParams,
  {
    settings,
    defaultSort,
  }: { settings: Settings; defaultSort: Settings["sort"] },
  columns?: { id: string }[],
  layout: Settings["layout"] = settings.layout,
) => {
  const query = new URLSearchParams(filters);
  const { sort, groupBy, frozen, hidden, order } = settings;
  // Even the default view needs a marker to override the recipient's preferences.
  query.set("view", layout ?? "table");
  if (
    sort.columnKey !== defaultSort.columnKey ||
    sort.direction !== defaultSort.direction
  ) {
    query.set("sort", (sort.direction === "desc" ? "-" : "") + sort.columnKey);
  }
  if (groupBy !== "none") {
    query.set("group", groupBy);
  }
  if (frozen !== 1) {
    query.set("freeze", String(frozen));
  }
  for (const id of hidden) {
    query.append("hide", shortenUrl(id));
  }
  for (const id of columnOrderForLink(order, columns)) {
    query.append("order", shortenUrl(id));
  }
  return query;
};

export const useTableView = <Key extends string>({
  list,
  initialQuery,
  singleTypeKind,
  sorters,
  defaultSort,
  onSortChange,
}: {
  list?: "entities" | "types";
  initialQuery?: URLSearchParams;
  singleTypeKind?: boolean;
  sorters: readonly Sorter<Key>[];
  defaultSort: ColumnSort<Key>;
  onSortChange?: () => void;
}) => {
  const storageKey = list && `hash.table-view.${list}`;
  const [settings, setSettings] = useState<Settings>(() =>
    readSettings(
      initialQuery ?? new URLSearchParams(),
      defaultSort,
      storageKey,
    ),
  );
  const [freezeLimit, setFreezeLimit] = useState(0);

  const update = useCallback(
    (change: Partial<Settings>) => {
      const next = { ...settings, ...change };
      setSettings(next);
      if (storageKey) {
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Private browsing may only allow the in-memory preference.
        }
      }
      if (change.sort) {
        onSortChange?.();
      }
    },
    [settings, storageKey, onSortChange],
  );

  // A category change can temporarily remove the selected sort field.
  const sort = useMemo<ColumnSort<Key>>(() => {
    const sorter = sorters.find(
      ({ sortKey }) => sortKey === settings.sort.columnKey,
    );
    return sorter
      ? { columnKey: sorter.sortKey, direction: settings.sort.direction }
      : defaultSort;
  }, [settings.sort, sorters, defaultSort]);

  const setSort = useCallback(
    (next: ColumnSort<Key>) => update({ sort: next }),
    [update],
  );

  const groupOptions: { value: TableGroupBy; text: string }[] = [
    { value: "none", text: "None" },
  ];
  if (!singleTypeKind) {
    groupOptions.push({
      value: "type",
      text: list === "entities" ? "Entity type" : "Type kind",
    });
  }
  groupOptions.push({ value: "web", text: "Web" });
  if (list === "entities") {
    groupOptions.push({ value: "createdBy", text: "Created by" });
  }
  groupOptions.push({ value: "lastEditedBy", text: "Last edited by" });

  return {
    settings,
    defaultSort,
    restore: (query: URLSearchParams) =>
      setSettings(readSettings(query, defaultSort, storageKey)),
    groupOptions,
    groupBy:
      groupOptions.find(({ value }) => value === settings.groupBy)?.value ??
      "none",
    sort,
    setSort,
    sorters,
    hidden: settings.hidden,
    order: settings.order,
    freezeLimit,
    freezeColumns: list ? Math.min(settings.frozen, freezeLimit) : 1,
    onFreezeLimitChange: list ? setFreezeLimit : undefined,
    update,
    reset: () =>
      update({
        layout: undefined,
        sort: defaultSort,
        groupBy: "none",
        frozen: 1,
        hidden: [],
        order: [],
      }),
  };
};

/** Retain positions for properties temporarily absent from the current query. */
export const moveColumn = (
  order: string[],
  columns: { id: string }[],
  from: string,
  to: string,
) => {
  const ids = [...new Set([...order, ...columns.slice(1).map(({ id }) => id)])];
  const start = ids.indexOf(from);
  const end = ids.indexOf(to);
  return start < 0 || end < 0 ? order : arrayMove(ids, start, end);
};

export const useTableColumns = <Column extends { id: string }>(
  columns: Column[],
  { hidden, order }: Pick<Settings, "hidden" | "order">,
) =>
  useMemo(() => {
    // Keep Entity/Title first for row links and data type tree controls.
    const requiredId = columns[0]?.id;
    const positions = new Map(order.map((id, index) => [id, index]));
    if (requiredId) {
      positions.set(requiredId, -1);
    }
    const ordered = order.length
      ? [...columns].sort(
          (a, b) =>
            (positions.get(a.id) ?? order.length) -
            (positions.get(b.id) ?? order.length),
        )
      : columns;
    const omitted = new Set(hidden);
    const visible = hidden.length
      ? ordered.filter(({ id }) => id === requiredId || !omitted.has(id))
      : ordered;
    return { ordered, visible };
  }, [columns, hidden, order]);
