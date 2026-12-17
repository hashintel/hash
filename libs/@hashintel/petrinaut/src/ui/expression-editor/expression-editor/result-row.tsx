import { css } from "@hashintel/ds-helpers/css";

import { formatNumber } from "./values";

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
  // A word or two that the sentence after it must not break in two.
  flexShrink: "0",
  whiteSpace: "nowrap",
  fontFamily: "mono",
  fontWeight: "medium",
  color: "neutral.s120",
  '&[data-verdict="holds"]': { color: "green.s100" },
  '&[data-verdict="fails"]': { color: "red.s90" },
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

/** What a run says of a constraint, in the words of who has the run. */
export type ExpressionVerdict = {
  /**
   * `open` while the run has not settled the constraint, and `unjudged`
   * where it gives no verdict at all.
   */
  state: "holds" | "fails" | "open" | "unjudged";
  /** The verdict in a word or two: "Holds". */
  lead: string;
  /** What follows it in the sentence: "on this run, first at 15.300 seconds". */
  rest: string;
};

/** What the row under the field says, by what the text is. */
export type ExpressionResult =
  | { kind: "empty"; target: "metric" | "constraint" }
  | { kind: "error"; diagnostic: ExpressionDiagnostic }
  | { kind: "incomplete"; diagnostic: ExpressionDiagnostic }
  /** A metric: its value, or null where the model gives none. */
  | { kind: "number"; value: number | null; on: string }
  /** A constraint judged on one instant, or on a run where one is given. */
  | { kind: "condition"; holds: boolean | null; on: string }
  /** A constraint that reads a run, with no run to judge it on. */
  | { kind: "awaitsRun"; horizon: number | null }
  /** A constraint as a run judged it, as far as the run has gone. */
  | { kind: "verdict"; verdict: ExpressionVerdict };

const emptyHints = {
  metric: "Type a name or a function. Ctrl+Space lists them.",
  constraint:
    "Type a condition, such as Infected < 500. Ctrl+Space lists names and functions.",
};

/** A row under the field, in its colour for an error. */
export const Row: React.FC<{
  id?: string;
  tone?: "error";
  role?: "status" | "alert";
  children: React.ReactNode;
}> = ({ id, tone, role, children }) => (
  <div id={id} className={rowStyle} data-tone={tone} role={role}>
    {children}
  </div>
);

/** What the row says of the number a metric gives. */
const NumberResult: React.FC<{ value: number | null; on: string }> = ({
  value,
  on,
}) => {
  if (value === null) {
    return "Returns a number.";
  }
  if (!Number.isFinite(value)) {
    return `Not a finite number on ${on}.`;
  }
  return (
    <>
      <span className={valueStyle}>= {formatNumber(value)}</span>
      <span>on {on}</span>
    </>
  );
};

/** What the row says for a result. */
const ResultText: React.FC<{
  result: ExpressionResult;
  onFix?: (diagnostic: ExpressionDiagnostic) => void;
}> = ({ result, onFix }) => {
  switch (result.kind) {
    case "empty":
      return emptyHints[result.target];
    case "incomplete":
      return `… ${result.diagnostic.message}`;
    case "error": {
      const { diagnostic } = result;
      return (
        <>
          <span>{diagnostic.message}</span>
          {diagnostic.fix && onFix ? (
            <button
              type="button"
              className={fixStyle}
              onClick={() => onFix(diagnostic)}
            >
              {diagnostic.fix.label}
            </button>
          ) : null}
        </>
      );
    }
    case "number":
      return <NumberResult value={result.value} on={result.on} />;
    case "condition":
      if (result.holds === null) {
        return "Returns a condition.";
      }
      return (
        <>
          <span
            className={valueStyle}
            data-verdict={result.holds ? "holds" : "fails"}
          >
            {result.holds ? "Holds" : "Does not hold"}
          </span>
          <span>on {result.on}</span>
        </>
      );
    case "awaitsRun":
      return `Judged over a run. ${
        result.horizon === null
          ? "Reads to the end of it."
          : `Reads ${formatNumber(result.horizon)} time units ahead.`
      }`;
    case "verdict":
      return (
        <>
          <span className={valueStyle} data-verdict={result.verdict.state}>
            {result.verdict.lead}
          </span>
          <span>{result.verdict.rest}</span>
        </>
      );
  }
};

/**
 * The one row under the field: the value where the text is valid, the first
 * error where it is not, and what is expected next where it is unfinished.
 * The text of the field names it by `id` as what describes it.
 */
export const ResultRow: React.FC<{
  id: string;
  result: ExpressionResult;
  /** Applies the fix of an error. Without it the row offers none. */
  onFix?: (diagnostic: ExpressionDiagnostic) => void;
}> = ({ id, result, onFix }) => {
  const error = result.kind === "error";
  return (
    <Row
      id={id}
      tone={error ? "error" : undefined}
      // A verdict changes while the run goes on, and is said when it does.
      role={error || result.kind === "verdict" ? "status" : undefined}
    >
      <ResultText result={result} onFix={onFix} />
    </Row>
  );
};
