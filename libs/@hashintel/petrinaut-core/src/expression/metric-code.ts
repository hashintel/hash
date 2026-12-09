/**
 * How a metric keeps its expression: in the first lines of its code, as
 * comments, followed by the function body the expression stands for.
 */
import { DEFAULT_METRIC_CODE } from "../actions/default-codes";

const marker = "// expression: ";
const bodyOfNothing = "return 0;";
/** Every character that ends a `//` comment in TypeScript. */
const lineTerminator = /\r\n|[\n\r\u2028\u2029]/u;

/** How many lines at the top of a metric's code hold its expression. */
const expressionLines = (lines: readonly string[]): number => {
  const end = lines.findIndex((line) => !line.startsWith(marker));
  return end === -1 ? lines.length : end;
};

/**
 * The expression a metric's code holds in its first lines, or null for code
 * written by hand.
 */
export const readMetricExpression = (code: string): string | null => {
  const lines = code.split("\n");
  const held = expressionLines(lines);
  return held === 0
    ? null
    : lines
        .slice(0, held)
        .map((line) => line.slice(marker.length))
        .join("\n");
};

/**
 * A metric's code for an expression: each line of the text in a comment,
 * then its body. A null body is a text that does not check: the code keeps
 * the body it had while it held an expression, so the metric goes on
 * compiling.
 */
export const writeMetricExpression = (
  text: string,
  body: string | null,
  previousCode: string,
): string => {
  const previousLines = previousCode.split("\n");
  const held = expressionLines(previousLines);
  const previousBody =
    held === 0 ? bodyOfNothing : previousLines.slice(held).join("\n");
  return [
    ...text.split(lineTerminator).map((line) => `${marker}${line}`),
    body ?? previousBody,
  ].join("\n");
};

/**
 * Whether a metric's code is TypeScript written by hand: it holds no
 * expression, and it is more than the template a metric used to start with.
 * Such a metric still runs and can be read, and it is not edited any more.
 */
export const isTypeScriptMetric = (code: string): boolean =>
  readMetricExpression(code) === null &&
  code.trim() !== "" &&
  code !== DEFAULT_METRIC_CODE;
