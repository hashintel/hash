// @vitest-environment jsdom
import { CompactSelection } from "@glideapps/glide-data-grid";
import { expect, test } from "vitest";

import { groupGridRows } from "./row-groups";

const rows = [
  { rowId: "3", type: "Terminal" },
  { rowId: "2", type: "Airport" },
  { rowId: "1", type: "Airport" },
];
const group = (collapsed: string[] = []) =>
  groupGridRows(
    rows,
    ({ type }) => ({ key: type, label: type }),
    new Set(collapsed),
  );

test("sorts groups by label, preserving the grid's row order within each group", () => {
  const layout = group();
  expect(layout.rows.map((row) => row.rowId)).toEqual(["2", "1", "3"]);
  expect(layout.dataIndexes).toEqual([undefined, 0, 1, undefined, 2]);
  expect(layout.displayIndexes).toEqual([1, 2, 4]);
  expect(
    [...layout.headers.values()].map(({ label, count }) => [label, count]),
  ).toEqual([
    ["Airport", 2],
    ["Terminal", 1],
  ]);
});

test("collapsing a group keeps the export intact and maps the next visible row to the right entity", () => {
  const layout = group(["Airport"]);
  expect(layout.dataIndexes).toEqual([undefined, undefined, 2]);
  expect(layout.rows).toHaveLength(3);
  const none = CompactSelection.empty();
  const terminal = layout.selectedRows([], none, none.add(2));
  expect(terminal).toEqual([rows[0]]);
  expect(layout.selectedIndexes(terminal).toArray()).toEqual([1, 2]);
});

test("group checkboxes select actual members even while collapsed", () => {
  const none = CompactSelection.empty();
  const collapsed = group(["Airport"]);
  const selected = collapsed.selectedRows([], none, none.add(0));
  expect(selected).toEqual(rows.slice(1));
  const expanded = group();
  expect(expanded.selectedIndexes(selected).toArray()).toEqual([0, 1, 2]);
  expect(
    expanded.selectedRows(
      selected,
      expanded.selectedIndexes(selected),
      none.add(1).add(2),
    ),
  ).toEqual([]);
  expect(collapsed.selectedRows([rows[2]!], none, none.add(2))).toEqual([
    rows[2],
    rows[0],
  ]);
});
