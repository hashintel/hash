import { css } from "@hashintel/ds-helpers/css";

import type { DslDiagnostic } from "@hashintel/petrinaut-core/dsl";

const listStyle = css({
  flexShrink: "0",
  maxHeight: "[9.5rem]",
  margin: "0",
  padding: "0",
  overflowY: "auto",
  listStyle: "none",
  borderTopWidth: "[1px]",
  borderTopStyle: "solid",
  borderTopColor: "neutral.s30",
  fontSize: "sm",
});

const rowStyle = css({
  display: "flex",
  alignItems: "baseline",
  gap: "3",
  width: "full",
  paddingX: "4",
  paddingY: "1",
  textAlign: "left",
  color: "neutral.s100",
  cursor: "pointer",
  _hover: { backgroundColor: "neutral.s10" },
});

const positionStyle = css({
  flexShrink: "0",
  minWidth: "[3.5rem]",
  fontFamily: "['JetBrains Mono Variable', monospace]",
  fontSize: "xs",
  color: "neutral.s85",
  "[data-severity='error'] > &": { color: "red.s100" },
});

/** The line and the column of an offset of `text`, both counted from 1. */
const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset);
  return {
    line: before.split("\n").length,
    column: offset - before.lastIndexOf("\n"),
  };
};

/**
 * What the checks found in `text`, one row each, in the order of the text.
 * A row hands its diagnostic to `onSelect`.
 */
export const ProblemList = ({
  text,
  diagnostics,
  onSelect,
}: {
  text: string;
  diagnostics: readonly DslDiagnostic[];
  onSelect: (diagnostic: DslDiagnostic) => void;
}) => (
  <ul aria-label="Problems" className={listStyle}>
    {diagnostics.map((diagnostic) => {
      const { line, column } = positionOf(text, diagnostic.from);
      return (
        <li key={`${diagnostic.from}:${diagnostic.to}:${diagnostic.message}`}>
          <button
            className={rowStyle}
            data-severity={diagnostic.severity}
            onClick={() => onSelect(diagnostic)}
            type="button"
          >
            <span className={positionStyle}>
              {line}:{column}
            </span>
            <span>{diagnostic.message}</span>
          </button>
        </li>
      );
    })}
  </ul>
);
