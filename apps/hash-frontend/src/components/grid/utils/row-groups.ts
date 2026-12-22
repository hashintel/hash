import { CompactSelection, GridCellKind } from "@glideapps/glide-data-grid";

import { formatNumber } from "@local/hash-isomorphic-utils/format-number";

import type { GridRow } from "../grid";
import type { CustomCell, CustomRenderer } from "@glideapps/glide-data-grid";

export type RowGroup = { key: string; label: string };

type Header = RowGroup & {
  start: number;
  count: number;
  collapsed: boolean;
};

/** Keep presentation rows out of the underlying data, bulk actions and CSV. */
export const groupGridRows = <Row extends GridRow>(
  source: Row[],
  identify: (row: Row) => RowGroup,
  collapsed: ReadonlySet<string>,
) => {
  const buckets = new Map<string, RowGroup & { members: Row[] }>();
  for (const row of source) {
    const group = identify(row);
    const bucket = buckets.get(group.key);
    if (bucket) {
      bucket.members.push(row);
    } else {
      buckets.set(group.key, { ...group, members: [row] });
    }
  }

  const rows: Row[] = [];
  const headers = new Map<number, Header>();
  const dataIndexes: (number | undefined)[] = [];
  const displayIndexes: number[] = [];
  for (const { key, label, members } of [...buckets.values()].sort(
    (a, b) =>
      a.label.localeCompare(b.label, undefined, { numeric: true }) ||
      a.key.localeCompare(b.key),
  )) {
    const folded = collapsed.has(key);
    headers.set(dataIndexes.length, {
      key,
      label,
      start: rows.length,
      count: members.length,
      collapsed: folded,
    });
    dataIndexes.push(undefined);
    for (const row of members) {
      if (!folded) {
        displayIndexes[rows.length] = dataIndexes.length;
        dataIndexes.push(rows.length);
      }
      rows.push(row);
    }
  }

  const selectedIndexes = (selected: Row[]) => {
    const ids = new Set(selected.map(({ rowId }) => rowId));
    let result = CompactSelection.empty();
    for (const [index, { start, count, collapsed: folded }] of headers) {
      let checked = 0;
      for (let offset = 0; offset < count; offset++) {
        if (ids.has(rows[start + offset]!.rowId)) {
          checked++;
          if (!folded) {
            result = result.add(index + offset + 1);
          }
        }
      }
      if (checked === count) {
        result = result.add(index);
      }
    }
    return result;
  };

  // A header checkbox toggles its whole group, including collapsed members.
  const selectedRows = (
    previous: Row[],
    before: CompactSelection,
    after: CompactSelection,
  ) => {
    const selected = new Set(previous.map(({ rowId }) => rowId));
    const result: Row[] = [];
    for (const [index, { start, count, collapsed: folded }] of headers) {
      const checked = after.hasIndex(index);
      const toggleGroup = checked !== before.hasIndex(index);
      for (let offset = 0; offset < count; offset++) {
        const row = rows[start + offset]!;
        const include = toggleGroup
          ? checked
          : folded
            ? selected.has(row.rowId)
            : after.hasIndex(index + offset + 1);
        if (include) {
          result.push(row);
        }
      }
    }
    return result;
  };

  return {
    rows,
    headers,
    dataIndexes,
    displayIndexes,
    selectedIndexes,
    selectedRows,
  };
};

type GroupHeaderCell = CustomCell<{
  kind: "row-group";
  header: Header;
  count: string;
  toggle?: (key: string) => void;
}>;

export const groupHeaderCell = (
  header: Header,
  columnCount: number,
  partial: boolean,
  toggle?: (key: string) => void,
): GroupHeaderCell => {
  const count = `${formatNumber(header.count)}${partial ? " loaded" : ""}`;
  return {
    kind: GridCellKind.Custom,
    readonly: true,
    allowOverlay: false,
    span: [0, columnCount - 1],
    cursor: toggle ? "pointer" : "default",
    data: { kind: "row-group", header, count, toggle },
    copyData: `${header.label} (${count})`,
  };
};

export const renderGroupHeader: CustomRenderer<GroupHeaderCell> = {
  kind: GridCellKind.Custom,
  isMatch: (cell): cell is GroupHeaderCell =>
    "kind" in cell.data && cell.data.kind === "row-group",
  // A pointer toggle must not select the header's full-width cell range.
  onSelect: ({ preventDefault }) => preventDefault(),
  onClick: ({ cell, preventDefault }) => {
    preventDefault();
    cell.data.toggle?.(cell.data.header.key);
    return undefined;
  },
  draw: ({ ctx, rect, theme }, { data: { header, count } }) => {
    const x = Math.max(0, rect.x) + 4;
    const y = rect.y + rect.height / 2;
    ctx.save();
    ctx.translate(x + 6, y);
    if (header.collapsed) {
      ctx.rotate(-Math.PI / 2);
    }
    ctx.strokeStyle = theme.textMedium;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-4, -2);
    ctx.lineTo(0, 2);
    ctx.lineTo(4, -2);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.textBaseline = "middle";
    ctx.font = theme.headerFontStyle;
    ctx.fillStyle = theme.textHeader;
    const textWidth = ctx.measureText(header.label).width;
    const available = Math.max(
      0,
      rect.width - ctx.measureText(count).width - 44,
    );
    ctx.fillText(header.label, x + 21, y, available);
    ctx.fillStyle = theme.textMedium;
    ctx.font = `500 12px ${theme.fontFamily}`;
    ctx.fillText(count, x + 31 + Math.min(available, textWidth), y);
    ctx.restore();
    return true;
  },
};
