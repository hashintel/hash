import { css, cva, cx } from "@hashintel/ds-helpers/css";

import { onOneLine, rowLimit, rowLimitNote } from "./outline/rows";
import { emptyStyle, rowStopStyle, useRowStops } from "./use-row-stops";

import type { DocChangeEvent, NetPatch } from "../../../plugin";

const listStyle = css({
  fontFamily: "mono",
  textStyle: "xs",
  color: "neutral.s120",
});

/**
 * Two columns: the operation, as wide as the longest one's name so that
 * paths start level, then the path with the value under it. Neither wraps.
 */
const lineStyle = css({
  display: "grid",
  gridTemplateColumns: "[7ch minmax(0, 1fr)]",
  columnGap: "2",
  paddingY: "0.5",
  paddingX: "1",
  whiteSpace: "nowrap",
  // A rule between one change and the one before it.
  "&[data-starts-change]:not(:first-child)": {
    marginTop: "1.5",
    paddingTop: "2",
    borderTop: "[1px solid {colors.neutral.s30}]",
    borderTopRadius: "[0]",
  },
});

const opStyle = cva({
  base: { fontWeight: "medium" },
  variants: {
    op: {
      add: { color: "green.s100" },
      replace: { color: "blue.s100" },
      text: { color: "blue.s100" },
      remove: { color: "red.s100" },
      move: { color: "purple.s100" },
    },
  },
});

const pathStyle = css({ overflow: "hidden", textOverflow: "ellipsis" });

/** Under the path, a little smaller. */
const valueStyle = css({
  gridColumn: "2",
  textStyle: "xs",
  color: "neutral.s90",
  overflow: "hidden",
  textOverflow: "ellipsis",
});

/** A change the handle reported, under its number among them: its rows go by it, and stay its own when a newer change arrives. */
export type RecordedChange = {
  readonly serial: number;
  readonly change: DocChangeEvent;
};

/** What a row says: what was done, to what, and what was put there. */
type Line = {
  op: NetPatch["op"];
  target: string;
  value?: string;
};

const lineOf = (patch: NetPatch): Line => {
  const line = { op: patch.op, target: `/${patch.path.join("/")}` };
  switch (patch.op) {
    case "add":
    case "replace":
      return { ...line, value: onOneLine(patch.value) };
    case "text":
      return {
        ...line,
        value: patch.edits
          .map(
            ({ index, removed, inserted }) =>
              `${index}: ${onOneLine(removed)} → ${onOneLine(inserted)}`,
          )
          .join(", "),
      };
    case "move":
      return { ...line, value: `${patch.from} → ${patch.to}` };
    case "remove":
      return line;
  }
};

/**
 * The changes, latest first, each line on two rows that do not wrap: what
 * was done and to what, then the value put there, or what changed in a text
 * and where. A rule sets one change apart from the next. The list is one stop
 * of the tab order, walked by ArrowUp and ArrowDown.
 */
export const ChangeList = ({
  changes,
  empty,
}: {
  changes: readonly RecordedChange[];
  /** What the list says while there are no changes. */
  empty: string;
}) => {
  const found = changes.flatMap(({ serial, change }) =>
    change.patches.map((patch, index) => ({
      id: `${serial}/${index}`,
      startsChange: index === 0,
      line: lineOf(patch),
    })),
  );
  // One change can hold any number of patches.
  const rows = found.slice(0, rowLimit);
  const { attach, rowProps } = useRowStops(rows);

  return (
    <div ref={attach} role="list" aria-label="Changes" className={listStyle}>
      {rows.length === 0 ? <p className={emptyStyle}>{empty}</p> : null}
      {rows.map(({ id, startsChange, line }) => (
        <div
          key={id}
          role="listitem"
          className={cx(rowStopStyle, lineStyle)}
          data-starts-change={startsChange || undefined}
          {...rowProps(id)}
        >
          <span className={opStyle({ op: line.op })}>{line.op}</span>
          <span className={pathStyle}>{line.target}</span>
          {line.value === undefined ? null : (
            <span className={valueStyle}>{line.value}</span>
          )}
        </div>
      ))}
      {found.length > rowLimit ? (
        <p className={emptyStyle}>{rowLimitNote}</p>
      ) : null}
    </div>
  );
};
