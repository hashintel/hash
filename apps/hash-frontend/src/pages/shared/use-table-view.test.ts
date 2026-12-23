// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { getFreezeLimit } from "../../components/grid/utils/freeze-limit";
import { generateCsvFile } from "../../shared/table-header/generate-csv-file";
import { listHref, readListQuery } from "./list-query";
import {
  columnOrderForLink,
  moveColumn,
  useTableColumns,
  useTableView,
  withTableView,
} from "./use-table-view";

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

test("only includes the reordered prefix and waits for columns before shortening", () => {
  expect(columnOrderForLink(["kind", "web"], columns)).toEqual([]);
  expect(columnOrderForLink(["web", "kind"], columns)).toEqual(["web"]);
  expect(columnOrderForLink(["web"], columns)).toEqual(["web"]);
  expect(columnOrderForLink(["web", "kind"], [])).toEqual(["web", "kind"]);
});

test("a link from a single type category preserves the order on All Types", () => {
  const order = ["web", "kind"];
  const singleKind = columns.filter(({ id }) => id !== "kind");
  const shared = columnOrderForLink(order, singleKind);
  expect(shared).toEqual(order);
  const { result } = renderHook(() =>
    useTableColumns(columns, { order: shared, hidden: [] }),
  );
  expect(result.current.visible.map(({ id }) => id)).toEqual([
    "title",
    "web",
    "kind",
  ]);
});

test("shared settings take precedence without overwriting the recipient's saved view", () => {
  const render = (initialQuery?: URLSearchParams) =>
    renderHook(() =>
      useTableView({ list: "types", initialQuery, sorters, defaultSort }),
    );
  const local = render();
  act(() =>
    local.result.current.update({ groupBy: "lastEditedBy", hidden: ["web"] }),
  );
  local.unmount();
  const incoming = readListQuery(
    "/types?others=1&view=graph&sort=-web&group=type&freeze=0&hide=kind&order=web&order=kind",
  );
  const shared = render(incoming);
  expect(shared.result.current).toMatchObject({
    groupBy: "type",
    sort: { columnKey: "web", direction: "desc" },
    hidden: ["kind"],
    order: ["web", "kind"],
    settings: { frozen: 0 },
  });
  const query = withTableView(
    new URLSearchParams({ others: "1" }),
    shared.result.current,
  );
  expect(listHref("/types", query)).toBe(`/types?${incoming.toString()}`);
  act(() => shared.result.current.restore(readListQuery("/types?archived=1")));
  expect(shared.result.current).toMatchObject({
    groupBy: "none",
    hidden: [],
    sort: defaultSort,
    settings: { frozen: 1 },
  });
  act(() => shared.result.current.restore(readListQuery("/types")));
  expect(shared.result.current).toMatchObject({
    groupBy: "lastEditedBy",
    hidden: ["web"],
  });
  shared.unmount();
  expect(render().result.current).toMatchObject({
    groupBy: "lastEditedBy",
    hidden: ["web"],
  });
});

test.each(["types", "entities"] as const)(
  "a link to the default %s view overrides the recipient's preferences",
  (list) => {
    const render = (initialQuery?: URLSearchParams) =>
      renderHook(() =>
        useTableView({ list, initialQuery, sorters, defaultSort }),
      );
    const sender = render();
    const query = withTableView(new URLSearchParams(), sender.result.current);
    expect(query.toString()).toBe("view=table");
    const recipient = render();
    act(() => recipient.result.current.update({ hidden: ["web"] }));
    const shared = render(readListQuery(listHref(`/${list}`, query)));
    expect(shared.result.current.hidden).toEqual([]);
    expect(render().result.current.hidden).toEqual(["web"]);
  },
);

test("a bare list visit falls back to defaults if saved settings are invalid", () => {
  localStorage.setItem(
    "hash.table-view.types",
    JSON.stringify({ hidden: "web" }),
  );
  const { result } = renderHook(() =>
    useTableView({ list: "types", sorters, defaultSort }),
  );
  expect(result.current.hidden).toEqual([]);
  act(() => result.current.restore(readListQuery("/types?hide=kind")));
  expect(result.current.hidden).toEqual(["kind"]);
  act(() => result.current.restore(readListQuery("/types")));
  expect(result.current.hidden).toEqual([]);
});

test.each([
  ["0", 0],
  ["000003", 3],
  ["999999", 999999],
  ["1000000", 1],
  ["1e2", 1],
  ["3.0", 1],
  [" 2", 1],
  ["", 1],
  ["9".repeat(10000), 1],
] as const)(
  "parses a bounded decimal freeze count (case %#)",
  (freeze, expected) => {
    const { result } = renderHook(() =>
      useTableView({
        list: "types",
        initialQuery: new URLSearchParams({ freeze }),
        sorters,
        defaultSort,
      }),
    );
    expect(result.current.settings.frozen).toBe(expected);
  },
);

test("ignores invalid grouping, freeze values, unavailable sorters and duplicate columns", () => {
  const initialQuery = readListQuery(
    "/types?sort=oops&group=oops&freeze=-1&order=web&order=web&hide=&hide=kind",
  );
  const { result } = renderHook(() =>
    useTableView({ list: "types", initialQuery, sorters, defaultSort }),
  );
  expect(result.current).toMatchObject({
    groupBy: "none",
    sort: defaultSort,
    settings: { frozen: 1 },
    order: ["web"],
    hidden: ["kind"],
  });
});

test("restores the list's settings without changing another list or embedded tables", () => {
  const render = (list?: "entities" | "types") =>
    renderHook(() => useTableView({ list, sorters, defaultSort }));
  const first = render("types");
  const sort = { columnKey: "web", direction: "desc" } as const;
  act(() =>
    first.result.current.update({
      hidden: ["kind"],
      frozen: 0,
      sort,
      order: ["web", "kind"],
    }),
  );
  first.unmount();

  const types = render("types");
  act(() => types.result.current.onFreezeLimitChange?.(2));
  expect(types.result.current).toMatchObject({
    hidden: ["kind"],
    order: ["web", "kind"],
    freezeColumns: 0,
    sort,
  });
  expect(render("entities").result.current).toMatchObject({
    hidden: [],
    order: [],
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
    order: [],
    freezeColumns: 1,
    sort: defaultSort,
  });
});

test.each([
  ["types", "flat"],
  ["types", "graph"],
  ["entities", "graph"],
  ["entities", "grid"],
  ["entities", "table"],
] as const)(
  "saves and resets the %s layout (%s) without persisting shared links",
  (list, layout) => {
    const render = (initialQuery?: URLSearchParams) =>
      renderHook(() =>
        useTableView({ list, initialQuery, sorters, defaultSort }),
      );
    const first = render();
    act(() => first.result.current.update({ layout }));
    first.unmount();

    const direct = render();
    expect(direct.result.current.settings.layout).toBe(layout);
    expect(
      withTableView(new URLSearchParams(), direct.result.current).get("view"),
    ).toBe(layout);
    const sharedLayout = layout === "graph" ? "table" : "graph";
    const shared = new URLSearchParams({ view: sharedLayout });
    expect(render(shared).result.current.settings.layout).toBe(sharedLayout);
    act(() => direct.result.current.restore(shared));
    expect(direct.result.current.settings.layout).toBe(sharedLayout);
    act(() => direct.result.current.restore(new URLSearchParams()));
    expect(direct.result.current.settings.layout).toBe(layout);
    act(() => direct.result.current.reset());
    expect(direct.result.current.settings.layout).toBeUndefined();
    expect(render().result.current.settings.layout).toBeUndefined();
  },
);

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

test("keeps grouping per list and restores type grouping when leaving a single-kind tab", () => {
  const render = (list: "entities" | "types") =>
    renderHook(
      (singleTypeKind: boolean) =>
        useTableView({ list, singleTypeKind, sorters, defaultSort }),
      { initialProps: false },
    );
  const types = render("types");
  act(() => types.result.current.update({ groupBy: "type" }));
  types.rerender(true);
  expect(types.result.current.groupBy).toBe("none");
  types.rerender(false);
  expect(types.result.current.groupBy).toBe("type");
  expect(render("entities").result.current.groupBy).toBe("none");
  const restored = render("types");
  expect(restored.result.current.groupBy).toBe("type");
  act(() => restored.result.current.reset());
  expect(restored.result.current.groupBy).toBe("none");
});

test("keeps the title and exports the same visible columns as the grid", () => {
  const { result } = renderHook(() =>
    useTableColumns(columns, { hidden: ["title", "kind"], order: [] }),
  );
  const csv = generateCsvFile({
    columns: result.current.visible,
    rows: [{ rowId: "1", title: "Airport", kind: "Entity Type", web: "Alice" }],
    title: "Types",
  });
  expect(csv.content).toEqual([
    ["Title", "Web"],
    ["Airport", "Alice"],
  ]);
});

test("reorders the grid, frozen columns and CSV together while keeping Title first", () => {
  const order = moveColumn([], columns, "web", "kind");
  expect(moveColumn(order, columns, "title", "kind")).toEqual(order);
  expect(moveColumn(order, columns, "kind", "title")).toEqual(order);
  const { result } = renderHook(() =>
    useTableColumns(columns, { hidden: [], order }),
  );
  const { visible, ordered } = result.current;
  expect(visible).toEqual(ordered);
  expect(visible.slice(0, 2).map(({ id }) => id)).toEqual(["title", "web"]);
  expect(
    generateCsvFile({
      columns: visible,
      rows: [
        { rowId: "1", title: "Airport", kind: "Entity Type", web: "Alice" },
      ],
      title: "Types",
    }).content,
  ).toEqual([
    ["Title", "Web", "Type"],
    ["Airport", "Alice", "Entity Type"],
  ]);
});

test("remembers hidden and temporarily missing columns and appends new properties", () => {
  const changed = [
    ...columns,
    { id: "edited", title: "Last Edited", width: 200 },
  ];
  const order = moveColumn(
    ["kind", "web", "edited"],
    changed.filter(({ id }) => id !== "kind"),
    "edited",
    "web",
  );
  const { result } = renderHook(() =>
    useTableColumns(
      [...changed, { id: "created", title: "Created", width: 200 }],
      { hidden: ["kind"], order },
    ),
  );
  expect(result.current.ordered.map(({ id }) => id)).toEqual([
    "title",
    "kind",
    "edited",
    "web",
    "created",
  ]);
  expect(result.current.visible.map(({ id }) => id)).toEqual([
    "title",
    "edited",
    "web",
    "created",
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
