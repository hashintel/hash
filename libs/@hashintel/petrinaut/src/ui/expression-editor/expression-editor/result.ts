/** What the row under an expression field says: computed from the text, and held back while it is typed. */
import { useEffect, useState } from "react";

import {
  analyzeExpression,
  evaluateExpression,
  valuesOfModel,
  type ExpressionDialect,
  type ExpressionModel,
  type ExpressionTarget,
  type ExpressionTrace,
} from "@hashintel/petrinaut-core";

import type { ExpressionResult } from "./result-row";

/** A run a constraint is judged on, with what the row under the field calls it. */
export type ExpressionRun = { trace: ExpressionTrace; name: string };

/** How long a text must rest before the row under the field raises its error. */
export const errorDelay = 600;

/** The text as it was `delay` ms ago, or now where it has not changed since. */
export const useSettled = (text: string, delay: number): string => {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), delay);
    return () => clearTimeout(timer);
  }, [text, delay]);
  return settled;
};

export const resultOf = ({
  text,
  model,
  target,
  dialect,
  valueContext,
  run,
  errorsShown,
  typingAt,
  focused,
}: {
  text: string;
  model: ExpressionModel;
  target: ExpressionTarget;
  dialect: ExpressionDialect;
  valueContext: string;
  run: ExpressionRun | undefined;
  errorsShown: boolean;
  typingAt: number | null;
  focused: boolean;
}): ExpressionResult => {
  const { tree, references, diagnostics, type, lowered } = analyzeExpression(
    text,
    model,
    target,
    dialect,
  );
  if (tree === null) {
    return { kind: "empty", target: target.kind };
  }
  const error = diagnostics.find(
    (diagnostic) => diagnostic.severity === "error",
  );
  if (error) {
    // An error reads as unfinished until the text rests, and for as long as
    // the caret stands at the end of the name it is about.
    return errorsShown && error.to !== typingAt
      ? { kind: "error", diagnostic: error }
      : { kind: "incomplete", diagnostic: { ...error, message: "" } };
  }
  const [incomplete] = diagnostics;
  if (incomplete) {
    // Unfinished is a state of writing: a field that is left has an error.
    return { kind: focused ? "incomplete" : "error", diagnostic: incomplete };
  }
  if (target.kind === "metric") {
    const value = evaluateExpression(tree, references, valuesOfModel(model));
    return {
      kind: "number",
      value: typeof value === "number" ? value : null,
      on: valueContext,
    };
  }
  if (run) {
    const holds = evaluateExpression(tree, references, {
      trace: run.trace,
      at: 0,
    });
    return {
      kind: "condition",
      holds: typeof holds === "boolean" ? holds : null,
      on: run.name,
    };
  }
  if (type?.temporal) {
    return {
      kind: "awaitsRun",
      horizon: lowered?.kind === "constraint" ? lowered.program.horizon : null,
    };
  }
  const holds = evaluateExpression(tree, references, valuesOfModel(model));
  return {
    kind: "condition",
    holds: typeof holds === "boolean" ? holds : null,
    on: valueContext,
  };
};
