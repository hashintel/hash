import { describe, expect, it } from "vitest";

import { resultOf } from "./result";

import type { ExpressionVerdict } from "./result-row";
import type { ExpressionModel } from "@hashintel/petrinaut-core";

const model: ExpressionModel = {
  places: [{ name: "Queue", count: 0 }],
  parameters: [],
  metrics: [],
};

const resultFor = (text: string, verdict?: ExpressionVerdict) =>
  resultOf({
    text,
    model,
    target: { kind: "constraint" },
    valueContext: "the initial marking",
    run: undefined,
    verdict,
    errorsShown: true,
    typingAt: null,
    focused: false,
  });

const fails: ExpressionVerdict = {
  state: "fails",
  lead: "Does not hold",
  rest: "on this run",
};

describe("resultOf with the verdict of a run", () => {
  it("waits for a run where the constraint reads one and none judged it", () => {
    expect(resultFor("ALWAYS(Queue <= 3)")).toEqual({
      kind: "awaitsRun",
      horizon: null,
    });
  });

  it("gives the verdict in place of what the text alone says", () => {
    expect(resultFor("ALWAYS(Queue <= 3)", fails)).toEqual({
      kind: "verdict",
      verdict: fails,
    });
    // On the initial marking this one holds: the run is what counts.
    expect(resultFor("Queue <= 3", fails)).toEqual({
      kind: "verdict",
      verdict: fails,
    });
  });

  it("keeps the error of a text that does not check", () => {
    expect(resultFor("ALWAYS(Lost <= 3)", fails).kind).toBe("error");
  });
});
