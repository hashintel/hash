import { describe, expect, test } from "vitest";

import { namesReadFrom, readsState } from "./code-reads.ts";

describe("namesReadFrom", () => {
  test("finds member reads, bracket reads and destructured names", () => {
    const code = [
      "// parameters.commented_out",
      "const { a, b: renamed, ...rest } = parameters;",
      "return parameters.c + parameters?.d + parameters['e'] + other.parameters.f;",
    ].join("\n");
    expect(
      [...namesReadFrom({ code, object: "parameters" })].toSorted(),
    ).toEqual(["a", "b", "c", "d", "e"]);
  });

  test("reads scenario parameters as `scenario.name`", () => {
    expect([
      ...namesReadFrom({ code: "scenario.agents * 2", object: "scenario" }),
    ]).toEqual(["agents"]);
  });
});

describe("readsState", () => {
  test("is true when code refers to `state`, outside comments and member names", () => {
    expect(readsState("return state.places.Queue.count;")).toBe(true);
    expect(readsState("return 54; // state.places.Queue")).toBe(false);
    expect(readsState("return parameters.state + token.state;")).toBe(false);
  });
});
