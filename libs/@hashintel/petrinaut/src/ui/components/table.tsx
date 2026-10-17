import { useRef } from "react";

import { css, cx } from "@hashintel/ds-helpers/css";

import { focusLands } from "../worksheet/focus-flow";
import { useFocusStops } from "../worksheet/use-focus-stops";

import type { FocusStop, FocusStopTarget } from "../worksheet/use-focus-stops";
import type { CSSProperties, ReactNode } from "react";

type TableCellTone = "emphasis" | "subtle";

/** `compact` halves the row height for dense lists such as the bottom panel. */
type TableDensity = "default" | "compact";

export type TableColumn<Row> = {
  id: string;
  header: ReactNode;
  render: (row: Row) => ReactNode;
  flex?: CSSProperties["flex"];
  minWidth?: CSSProperties["minWidth"];
  width?: CSSProperties["width"];
  tone?: TableCellTone;
};

type TableProps<Row> = {
  columns: readonly TableColumn<Row>[];
  emptyLabel: string;
  getRowId: (row: Row) => string;
  rows: readonly Row[];
  /** Omit for inert rows. */
  onRowSelect?: (row: Row) => void;
  selectedRowId?: string | null;
  density?: TableDensity;
};

const tableStyle = css({
  display: "flex",
  flexDirection: "column",
  width: "full",
  backgroundColor: "neutral.s00",
});

const tableHeaderStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[24px]",
  minHeight: "[36px]",
  paddingX: "[20px]",
  paddingY: "[8px]",
  backgroundColor: "neutral.s10",
  borderBottomWidth: "[1px]",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.bd.subtle",
  flexShrink: 0,
});

const compactTableHeaderStyle = css({
  gap: "[16px]",
  minHeight: "[28px]",
  paddingX: "[12px]",
  paddingY: "[4px]",
});

// The header stays in view while a compact table scrolls inside its pane.
const compactTableHeaderGroupStyle = css({
  position: "sticky",
  top: "[0]",
  zIndex: "base",
});

const compactTableRowStyle = css({
  gap: "[16px]",
  minHeight: "[32px]",
  paddingX: "[12px]",
  paddingY: "[6px]",
});

const tableBodyStyle = css({
  display: "flex",
  flexDirection: "column",
  width: "full",
});

const tableHeaderCellStyle = css({
  display: "flex",
  alignItems: "center",
  height: "full",
  overflow: "hidden",
  color: "neutral.s80",
  fontSize: "xs",
  fontWeight: "medium",
  lineHeight: "[12px]",
  minWidth: "[0]",
  whiteSpace: "nowrap",
});

const tableRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[24px]",
  minHeight: "[56px]",
  paddingX: "[20px]",
  paddingY: "[12px]",
  borderBottomWidth: "[1px]",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.bd.subtle",
  transition: "[background-color 0.1s ease]",
  _hover: {
    backgroundColor: "neutral.s20",
  },
});

const selectedRowStyle = css({
  "&[aria-selected=true]": {
    backgroundColor: "neutral.s30",
    boxShadow: "[inset 3px 0 0 {colors.neutral.s120}]",
    "& [role=cell]": { color: "neutral.s120" },
    "& [role=cell] > span": { color: "neutral.s120" },
    _hover: { backgroundColor: "neutral.s40" },
  },
});

const selectableTableRowStyle = css({
  cursor: "pointer",
  outline: "none",
  _focusVisible: {
    outline: "[2px solid {colors.neutral.s90}]",
    outlineOffset: "[-2px]",
  },
});

const tableCellStyle = css({
  display: "flex",
  alignItems: "center",
  minWidth: "[0]",
});

const tableCellTextStyle = css({
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: "sm",
  fontWeight: "medium",
  lineHeight: "[18px]",
});

const tableCellTextEmphasisStyle = css({
  color: "neutral.s120",
});

const tableCellTextSubtleStyle = css({
  color: "neutral.s80",
});

const tableEmptyStateStyle = css({
  flex: "1",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  color: "neutral.s80",
  fontSize: "sm",
});

const getColumnStyle = <Row,>(column: TableColumn<Row>): CSSProperties => ({
  flex: column.flex ?? (column.width ? "0 0 auto" : "1 1 0"),
  minWidth: column.minWidth,
  width: column.width,
});

const renderCellContent = (
  content: ReactNode,
  tone: TableCellTone = "emphasis",
) => {
  if (typeof content === "string" || typeof content === "number") {
    return (
      <span
        className={cx(
          tableCellTextStyle,
          tone === "emphasis"
            ? tableCellTextEmphasisStyle
            : tableCellTextSubtleStyle,
        )}
      >
        {content}
      </span>
    );
  }

  return content;
};

/**
 * A read-only data table. With `onRowSelect` its rows follow the worksheet
 * keyboard flow: the table is one Tab stop, ArrowUp/ArrowDown walk the rows,
 * and a click or arrow move selects and opens the focused row.
 */
export function Table<Row>({
  columns,
  emptyLabel,
  getRowId,
  rows,
  onRowSelect,
  selectedRowId,
  density = "default",
}: TableProps<Row>) {
  const compact = density === "compact";
  const targets = useRef<Map<string, HTMLElement>>(new Map());

  const stops: FocusStop[] = rows.map((row) => ({
    id: getRowId(row),
    kind: "row",
  }));
  const { onKeyDown, onFocusTarget, tabIndexFor, attach } = useFocusStops({
    stops,
    columnCount: 1,
    focusTarget: (target) => {
      const focused = focusLands(targets.current.get(target.stopId));
      const row = rows.find(
        (candidate) => getRowId(candidate) === target.stopId,
      );
      if (focused && row !== undefined && target.stopId !== selectedRowId) {
        onRowSelect?.(row);
      }
      return focused;
    },
  });

  if (rows.length === 0) {
    return <div className={tableEmptyStateStyle}>{emptyLabel}</div>;
  }

  const selectableRowProps = (
    row: Row,
    rowId: string,
    select: (row: Row) => void,
  ) => {
    const target: FocusStopTarget = { stopId: rowId, column: 0 };
    return {
      ref: (element: HTMLElement | null) => {
        if (element) {
          targets.current.set(rowId, element);
        } else {
          targets.current.delete(rowId);
        }
      },
      tabIndex: tabIndexFor(target),
      "aria-selected": rowId === selectedRowId,
      onFocus: (event: React.FocusEvent) => {
        if (event.target === event.currentTarget) {
          onFocusTarget(target);
        }
      },
      onClick: (event: React.MouseEvent<HTMLElement>) => {
        event.currentTarget.focus();
        select(row);
      },
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.target !== event.currentTarget) {
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          select(row);
        } else {
          onKeyDown(target)(event);
        }
      },
    };
  };

  return (
    <div
      ref={attach}
      aria-colcount={columns.length}
      aria-rowcount={rows.length + 1}
      className={tableStyle}
      role="table"
    >
      <div
        className={compact ? compactTableHeaderGroupStyle : undefined}
        role="rowgroup"
      >
        <div
          aria-rowindex={1}
          className={cx(
            tableHeaderStyle,
            compact ? compactTableHeaderStyle : undefined,
          )}
          role="row"
        >
          {columns.map((column, columnIndex) => (
            <span
              key={column.id}
              aria-colindex={columnIndex + 1}
              className={tableHeaderCellStyle}
              role="columnheader"
              style={getColumnStyle(column)}
            >
              {column.header}
            </span>
          ))}
        </div>
      </div>

      <div className={tableBodyStyle} role="rowgroup">
        {rows.map((row, rowIndex) => {
          const rowId = getRowId(row);
          const isSelected = rowId === selectedRowId;
          return (
            <div
              key={rowId}
              aria-rowindex={rowIndex + 2}
              className={cx(
                tableRowStyle,
                compact ? compactTableRowStyle : undefined,
                onRowSelect ? selectableTableRowStyle : undefined,
                isSelected ? selectedRowStyle : undefined,
              )}
              role="row"
              {...(onRowSelect
                ? selectableRowProps(row, rowId, onRowSelect)
                : undefined)}
            >
              {columns.map((column, columnIndex) => (
                <div
                  key={column.id}
                  aria-colindex={columnIndex + 1}
                  className={tableCellStyle}
                  role="cell"
                  style={getColumnStyle(column)}
                >
                  {renderCellContent(column.render(row), column.tone)}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
