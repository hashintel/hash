import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";

import type { ColumnSort } from "../../components/grid/utils/sorting";
import type { Sorter } from "@hashintel/ds-components";

const settingsSchema = z.object({
  hidden: z.array(z.string()),
  frozen: z.number().int().nonnegative(),
  sort: z.object({ columnKey: z.string(), direction: z.enum(["asc", "desc"]) }),
});

type Settings = z.infer<typeof settingsSchema>;

export const useTableView = <Key extends string>({
  list,
  sorters,
  defaultSort,
  onSortChange,
}: {
  list?: "entities" | "types";
  sorters: readonly Sorter<Key>[];
  defaultSort: ColumnSort<Key>;
  onSortChange?: () => void;
}) => {
  const storageKey = list && `hash.table-view.${list}`;
  const [settings, setSettings] = useState<Settings>({
    sort: defaultSort,
    frozen: 1,
    hidden: [],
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

  return {
    sort,
    setSort,
    sorters,
    hidden: settings.hidden,
    freezeLimit,
    freezeColumns: list ? Math.min(settings.frozen, freezeLimit) : 1,
    onFreezeLimitChange: list ? setFreezeLimit : undefined,
    update,
    reset: () => update({ sort: defaultSort, frozen: 1, hidden: [] }),
  };
};

/** The first column opens the row and carries the data type tree controls. */
export const useVisibleColumns = <Column extends { id: string }>(
  columns: Column[],
  hidden: string[],
) =>
  useMemo(() => {
    if (hidden.length === 0) {
      return columns;
    }
    const omitted = new Set(hidden);
    return columns.filter(
      (column, index) => index === 0 || !omitted.has(column.id),
    );
  }, [columns, hidden]);
