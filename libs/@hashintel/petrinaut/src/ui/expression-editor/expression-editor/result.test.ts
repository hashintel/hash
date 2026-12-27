import { describe, expect, it } from "vitest";

import { resultOf } from "./result";

import type { ExpressionVerdict } from "./result-row";
import type {
  ExpressionModel,
  ExpressionTarget,
} from "@hashintel/petrinaut-core";

const model: ExpressionModel = {
  places: [{ name: "Queue", count: 2 }],
  parameters: [],
  metrics: [],
};

const metric: ExpressionTarget = { kind: "metric" };
const constraint: ExpressionTarget = { kind: "constraint" };

/** The row for a text, in a field that is left unless `given` says otherwise. */
const resultFor = (
  text: string,
  target: ExpressionTarget,
  given: Partial<Parameters<typeof resultOf>[0]> = {},
) =>
  resultOf({
    text,
    model,
    target,
    valueContext: "the initial marking",
    verdict: undefined,
    errorsShown: true,
    typingAt: null,
    focused: false,
    ...given,
  });

describe("resultOf", () => {
  it("says a text with nothing written is empty", () => {
    expect(resultFor("  ", metric)).toEqual({
      kind: "empty",
      target: "metric",
    });
  });

  it("gives the value of a metric on the values of the model", () => {
    expect(resultFor("Queue * 3", metric)).toEqual({
      kind: "number",
      value: 6,
      on: "the initial marking",
    });
  });

  it("judges a condition on one instant on the values of the model", () => {
    expect(resultFor("Queue <= 3", constraint)).toEqual({
      kind: "condition",
      holds: true,
      on: "the initial marking",
    });
  });

  it("says how far a constraint that reads a run reads", () => {
    expect(resultFor("ALWAYS[0, 50](Queue <= 3)", constraint)).toEqual({
      kind: "awaitsRun",
      horizon: 50,
    });
    expect(resultFor("ALWAYS(Queue <= 3)", constraint)).toEqual({
      kind: "awaitsRun",
      horizon: null,
    });
  });

  it("holds an error back until the text rests and the caret leaves the name", () => {
    expect(resultFor("Lost <= 3", constraint).kind).toBe("error");
    expect(
      resultFor("Lost <= 3", constraint, { errorsShown: false }),
    ).toMatchObject({ kind: "incomplete", diagnostic: { message: "" } });
    // The caret stands at the end of `Lost`.
    expect(resultFor("Lost <= 3", constraint, { typingAt: 4 }).kind).toBe(
      "incomplete",
    );
    // The caret stands before the quote that closes `"Lost"`.
    expect(resultFor('"Lost" <= 3', constraint, { typingAt: 5 }).kind).toBe(
      "incomplete",
    );
    expect(resultFor('"Lost" <= 3', constraint, { typingAt: 4 }).kind).toBe(
      "error",
    );
  });

  it("reads an unfinished text as an error once the field is left", () => {
    expect(resultFor("Queue <=", constraint, { focused: true }).kind).toBe(
      "incomplete",
    );
    expect(resultFor("Queue <=", constraint).kind).toBe("error");
  });

  it("gives the error of a text that is not parsed", () => {
    const tooLong = Array.from({ length: 3000 }, () => "Queue").join(" + ");
    expect(resultFor(tooLong, metric)).toMatchObject({
      kind: "error",
      diagnostic: { message: "This expression is too long to check." },
    });
  });
});

const fails: ExpressionVerdict = {
  state: "fails",
  lead: "Does not hold",
  rest: "on this run",
};

describe("resultOf with the verdict of a run", () => {
  it("gives the verdict in place of what the text alone says", () => {
    expect(
      resultFor("ALWAYS(Queue <= 3)", constraint, { verdict: fails }),
    ).toEqual({ kind: "verdict", verdict: fails });
    // On the initial marking this one holds: the run is what counts.
    expect(resultFor("Queue <= 3", constraint, { verdict: fails })).toEqual({
      kind: "verdict",
      verdict: fails,
    });
  });

  it("keeps the error of a text that does not check", () => {
    expect(
      resultFor("ALWAYS(Lost <= 3)", constraint, { verdict: fails }).kind,
    ).toBe("error");
  });
});
