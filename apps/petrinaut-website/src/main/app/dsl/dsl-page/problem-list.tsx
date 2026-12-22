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
  color: "red.s100",
});

/**
 * Each diagnostic with the line and the column it starts at in `text`, both
 * counted from 1. The diagnostics come in the order of the text, so the text
 * is read once.
 */
const positionsOf = (text: string, diagnostics: readonly DslDiagnostic[]) => {
  let line = 1;
  let lineStart = 0;
  let lineEnd = text.indexOf("\n");
  return diagnostics.map((diagnostic) => {
    while (lineEnd !== -1 && lineEnd < diagnostic.from) {
      line += 1;
      lineStart = lineEnd + 1;
      lineEnd = text.indexOf("\n", lineStart);
    }
    return { diagnostic, line, column: diagnostic.from - lineStart + 1 };
  });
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
    {positionsOf(text, diagnostics).map(({ diagnostic, line, column }) => (
      <li key={`${diagnostic.from}:${diagnostic.to}:${diagnostic.message}`}>
        <button
          className={rowStyle}
          onClick={() => onSelect(diagnostic)}
          type="button"
        >
          <span className={positionStyle}>
            {line}:{column}
          </span>
          <span>{diagnostic.message}</span>
        </button>
      </li>
    ))}
  </ul>
);
