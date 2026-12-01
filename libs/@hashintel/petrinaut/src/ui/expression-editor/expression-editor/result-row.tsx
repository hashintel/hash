import { css } from "@hashintel/ds-helpers/css";

import type { ExpressionDiagnostic } from "@hashintel/petrinaut-core";

const rowStyle = css({
  display: "flex",
  alignItems: "baseline",
  gap: "2",
  minHeight: "[20px]",
  marginTop: "1.5",
  fontSize: "xs",
  lineHeight: "[1.4]",
  color: "neutral.s80",
  '&[data-tone="error"]': { color: "red.s90" },
});

const valueStyle = css({
  fontFamily: "mono",
  fontWeight: "medium",
  color: "neutral.s120",
  '&[data-holds="true"]': { color: "green.s100" },
  '&[data-holds="false"]': { color: "red.s90" },
});

const fixStyle = css({
  flexShrink: "0",
  paddingX: "1.5",
  borderRadius: "sm",
  borderWidth: "[1px]",
  borderColor: "neutral.a40",
  fontSize: "xs",
  color: "neutral.s120",
  cursor: "pointer",
  _hover: { backgroundColor: "neutral.a20" },
});

const formatValue = (value: number): string =>
  Number.isFinite(value) ? String(Number(value.toPrecision(6))) : String(value);

/** What the row under the field says, by what the text is. */
export type ExpressionResult =
  | { kind: "empty"; target: "metric" | "constraint" }
  | { kind: "error"; diagnostic: ExpressionDiagnostic }
  | { kind: "incomplete"; diagnostic: ExpressionDiagnostic }
  /** A metric: its value, or null where the model gives none. */
  | { kind: "number"; value: number | null }
  /** A constraint judged on one instant, or on a run where one is given. */
  | {
      kind: "condition";
      holds: boolean | null;
      /** What it was judged on: "the initial marking", "the sample run". */
      on: string;
    }
  /** A constraint that reads a run, with no run to judge it on. */
  | { kind: "awaitsRun"; horizon: number | null };

const emptyHints = {
  metric: "Type a name or a function. Ctrl+Space lists them.",
  constraint:
    "Type a condition, such as Infected.count < 500. Ctrl+Space lists names and functions.",
};

/**
 * The one row under the field: the value where the text is valid, the first
 * error where it is not, and what is expected next where it is unfinished.
 */
export const ResultRow: React.FC<{
  result: ExpressionResult;
  /** What a metric's value was computed on, such as "the initial marking". */
  valueContext: string;
  onFix: (diagnostic: ExpressionDiagnostic) => void;
}> = ({ result, valueContext, onFix }) => {
  switch (result.kind) {
    case "empty":
      return <div className={rowStyle}>{emptyHints[result.target]}</div>;
    case "incomplete":
      return <div className={rowStyle}>… {result.diagnostic.message}</div>;
    case "error": {
      const { diagnostic } = result;
      return (
        <div className={rowStyle} data-tone="error" role="alert">
          <span>{diagnostic.message}</span>
          {diagnostic.fix ? (
            <button
              type="button"
              className={fixStyle}
              onClick={() => onFix(diagnostic)}
            >
              {diagnostic.fix.label}
            </button>
          ) : null}
        </div>
      );
    }
    case "number":
      return (
        <div className={rowStyle}>
          {result.value === null ? (
            "Returns a number."
          ) : Number.isFinite(result.value) ? (
            <>
              <span className={valueStyle}>= {formatValue(result.value)}</span>
              <span>on {valueContext}</span>
            </>
          ) : (
            <span>
              Not a finite number on {valueContext}: a division by zero.
            </span>
          )}
        </div>
      );
    case "condition":
      return (
        <div className={rowStyle}>
          {result.holds === null ? (
            "Returns a condition."
          ) : (
            <>
              <span className={valueStyle} data-holds={result.holds}>
                {result.holds ? "Holds" : "Does not hold"}
              </span>
              <span>on {result.on}</span>
            </>
          )}
        </div>
      );
    case "awaitsRun":
      return (
        <div className={rowStyle}>
          Judged over a run.{" "}
          {result.horizon === null
            ? "Reads to the end of it."
            : `Reads ${formatValue(result.horizon)} time units ahead.`}
        </div>
      );
  }
};
