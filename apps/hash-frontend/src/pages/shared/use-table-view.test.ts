// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { getFreezeLimit } from "../../components/grid/utils/freeze-limit";
import { generateCsvFile } from "../../shared/table-header/generate-csv-file";
import { useTableView, useVisibleColumns } from "./use-table-view";

const columns = [
  { id: "title", title: "Title", width: 252 },
  { id: "kind", title: "Type", width: 200 },
  { id: "web", title: "Web", width: 280 },
];
const sorters = columns.map(({ id, title }) => ({ sortKey: id, name: title }));
const defaultSort = { columnKey: "title", direction: "asc" } as const;

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test("restores the list's settings without changing another list or embedded tables", () => {
  const render = (list?: "entities" | "types") =>
    renderHook(() => useTableView({ list, sorters, defaultSort }));
  const first = render("types");
  const sort = { columnKey: "web", direction: "desc" } as const;
  act(() => first.result.current.update({ hidden: ["kind"], frozen: 0, sort }));
  first.unmount();

  const types = render("types");
  act(() => types.result.current.onFreezeLimitChange?.(2));
  expect(types.result.current).toMatchObject({
    hidden: ["kind"],
    freezeColumns: 0,
    sort,
  });
  expect(render("entities").result.current).toMatchObject({
    hidden: [],
    sort: defaultSort,
  });
  expect(render().result.current).toMatchObject({
    hidden: [],
    freezeColumns: 1,
    sort: defaultSort,
  });
  act(() => types.result.current.reset());
  expect(types.result.current).toMatchObject({
    hidden: [],
    freezeColumns: 1,
    sort: defaultSort,
  });
});

test("only freezes leading columns that fit and restores the preference when space returns", () => {
  const { result } = renderHook(() =>
    useTableView({ list: "types", sorters, defaultSort }),
  );
  act(() => result.current.update({ frozen: 2 }));
  for (const [availableWidth, expected] of [
    [900, 2],
    [500, 1],
    [300, 0],
    [800, 2],
  ] as const) {
    act(() =>
      result.current.onFreezeLimitChange?.(
        getFreezeLimit(columns, availableWidth),
      ),
    );
    expect(result.current.freezeColumns).toBe(expected);
  }
  expect(getFreezeLimit([columns[0]!], 900)).toBe(0);
});

test("keeps the title and exports the same visible columns as the grid", () => {
  const { result } = renderHook(() =>
    useVisibleColumns(columns, ["title", "kind"]),
  );
  const csv = generateCsvFile({
    columns: result.current,
    rows: [{ rowId: "1", title: "Airport", kind: "Entity Type", web: "Alice" }],
    title: "Types",
  });
  expect(csv.content).toEqual([
    ["Title", "Web"],
    ["Airport", "Alice"],
  ]);
});

test("temporarily falls back to Title when a type category omits the sort field", () => {
  const { result, rerender } = renderHook(
    (items: typeof sorters) =>
      useTableView({ list: "types", sorters: items, defaultSort }),
    { initialProps: sorters },
  );
  const sort = { columnKey: "kind", direction: "desc" } as const;
  act(() => result.current.setSort(sort));
  rerender(sorters.filter(({ sortKey }) => sortKey !== "kind"));
  expect(result.current.sort).toEqual(defaultSort);
  rerender(sorters);
  expect(result.current.sort).toEqual(sort);
});
