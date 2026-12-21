/** What the row under an expression field says: computed from the text, and held back while it is typed. */
import { useEffect, useState } from "react";

import {
  analyzeExpression,
  evaluateExpression,
  valuesOfModel,
  type ExpressionModel,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import { endsWhereTyped } from "./typing";

import type { ExpressionResult, ExpressionVerdict } from "./result-row";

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

/**
 * What the row under the field says of a text: that it is empty, its first
 * error, that it is unfinished, or what it gives. A metric gives its value,
 * and a constraint the verdict of a run, or what the values of the model
 * say of it where it reads one instant.
 */
export const resultOf = ({
  text,
  model,
  target,
  valueContext,
  verdict,
  errorsShown,
  typingAt,
  focused,
}: {
  text: string;
  model: ExpressionModel;
  target: ExpressionTarget;
  valueContext: string;
  verdict: ExpressionVerdict | undefined;
  errorsShown: boolean;
  typingAt: number | null;
  focused: boolean;
}): ExpressionResult => {
  const analysis = analyzeExpression(text, model, target);
  const { tree, diagnostics, type, lowered } = analysis;
  const error = diagnostics.find(
    (diagnostic) => diagnostic.severity === "error",
  );
  if (error) {
    // An error reads as unfinished until the text rests, and for as long as
    // the caret stands at the end of the name it is about.
    return errorsShown && !endsWhereTyped(text, error.to, typingAt)
      ? { kind: "error", diagnostic: error }
      : { kind: "incomplete", diagnostic: { ...error, message: "" } };
  }
  // A text with no tree and no error has nothing written in it.
  if (tree === null) {
    return { kind: "empty", target: target.kind };
  }
  const [incomplete] = diagnostics;
  if (incomplete) {
    // Unfinished is a state of writing: a field that is left has an error.
    return { kind: focused ? "incomplete" : "error", diagnostic: incomplete };
  }
  if (target.kind === "metric") {
    const value = evaluateExpression(tree, analysis, valuesOfModel(model));
    return {
      kind: "number",
      value: typeof value === "number" ? value : null,
      on: valueContext,
    };
  }
  // A run that judged the constraint says more than its text alone does.
  if (verdict) {
    return { kind: "verdict", verdict };
  }
  if (type?.temporal) {
    return {
      kind: "awaitsRun",
      horizon: lowered?.kind === "constraint" ? lowered.program.horizon : null,
    };
  }
  const holds = evaluateExpression(tree, analysis, valuesOfModel(model));
  return {
    kind: "condition",
    holds: typeof holds === "boolean" ? holds : null,
    on: valueContext,
  };
};
