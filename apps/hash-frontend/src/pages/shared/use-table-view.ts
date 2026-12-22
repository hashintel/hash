import { arrayMove } from "@dnd-kit/sortable";
import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";

import type { ColumnSort } from "../../components/grid/utils/sorting";
import type { Sorter } from "@hashintel/ds-components";

const settingsSchema = z.object({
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

export const useTableView = <Key extends string>({
  list,
  singleTypeKind,
  sorters,
  defaultSort,
  onSortChange,
}: {
  list?: "entities" | "types";
  singleTypeKind?: boolean;
  sorters: readonly Sorter<Key>[];
  defaultSort: ColumnSort<Key>;
  onSortChange?: () => void;
}) => {
  const storageKey = list && `hash.table-view.${list}`;
  const [settings, setSettings] = useState<Settings>({
    groupBy: "none",
    sort: defaultSort,
    frozen: 1,
    hidden: [],
    order: [],
  });
  const [freezeLimit, setFreezeLimit] = useState(0);

  useEffect(() => {
    if (storageKey) {
      try {
        const stored = localStorage.getItem(storageKey);
        if (stored) {
          setSettings(settingsSchema.parse(JSON.parse(stored)));
        }
      } catch {
        // Keep the defaults if storage is unavailable or the format changed.
      }
    }
  }, [storageKey]);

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
