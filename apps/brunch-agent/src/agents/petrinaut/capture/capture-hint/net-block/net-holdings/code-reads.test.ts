import { describe, expect, test } from "vitest";

import { namesReadFrom, readsState, withoutComments } from "./code-reads.ts";

const parametersRead = (code: string) =>
  namesReadFrom({ code, object: "parameters" });

describe("namesReadFrom", () => {
  test("finds member reads, bracket reads and destructured names", () => {
    const code = [
      "// parameters.commented_out",
      "const { a, b: renamed } = parameters;",
      "return parameters.c + parameters?.d + parameters['e'] + other.parameters.f;",
    ].join("\n");
    const read = parametersRead(code);
    expect(read.whole).toBe(false);
    expect([...read.names].toSorted()).toEqual(["a", "b", "c", "d", "e"]);
  });

  test("reads scenario parameters as `scenario.name`", () => {
    expect(
      namesReadFrom({ code: "scenario.agents * 2", object: "scenario" }),
    ).toEqual({ names: new Set(["agents"]), whole: false });
  });

  test("keeps a read on a line where a string holds `//`", () => {
    expect(
      parametersRead(
        "const u = 'http://x'; const t = `a//b`; return parameters.serviceRate;",
      ),
    ).toEqual({ names: new Set(["serviceRate"]), whole: false });
  });

  test("follows the exported function's second argument under another name", () => {
    expect(
      parametersRead(
        "export default Lambda((input, params) => params.serviceRate * input.length);",
      ),
    ).toEqual({ names: new Set(["serviceRate"]), whole: false });
  });

  test("reads the names the exported function destructures from its second argument", () => {
    expect(
      parametersRead(
        "export default Lambda((input, { serviceRate, limit: cap = { max: 1 }.max }) => serviceRate + cap);",
      ),
    ).toEqual({ names: new Set(["serviceRate", "limit"]), whole: false });
    expect(
      parametersRead(
        "export default TransitionKernel(function (input, { serviceRate } = {}) { return serviceRate; });",
      ),
    ).toEqual({ names: new Set(["serviceRate"]), whole: false });
  });

  test.each([
    ["an alias", "const p = parameters; return p.serviceRate;"],
    ["a computed key", 'return parameters["service" + "Rate"];'],
    ["a variable key", "return parameters[key];"],
    ["a spread", "return { ...parameters }.serviceRate;"],
    ["passing it on", "return rate(parameters);"],
    ["a destructuring rest", "const { a, ...rest } = parameters;"],
    [
      "a destructuring default with braces",
      "const { serviceRate = { x: 1 }.x } = parameters;",
    ],
    [
      "a renamed argument used whole",
      "export default Lambda((input, params) => rate(params));",
    ],
    [
      "a destructured argument with a rest",
      "export default Lambda((input, { a, ...rest }) => rest.b);",
    ],
  ])("counts %s as using the parameters whole", (_case, code) => {
    expect(parametersRead(code).whole).toBe(true);
  });

  test("counts `scenario` used whole the same way", () => {
    expect(
      namesReadFrom({ code: "spawn({ ...scenario })", object: "scenario" })
        .whole,
    ).toBe(true);
  });
});

describe("withoutComments", () => {
  test("blanks comments and keeps strings and templates whole", () => {
    expect(withoutComments("a /* b */ + 'c // d' + `e /* f */` // g\nh")).toBe(
      "a   + 'c // d' + `e /* f */`  \nh",
    );
  });
});

describe("readsState", () => {
  test("is true when code refers to `state`, outside comments and member names", () => {
    expect(readsState("return state.places.Queue.count;")).toBe(true);
    expect(readsState("return 54; // state.places.Queue")).toBe(false);
    expect(readsState("return parameters.state + token.state;")).toBe(false);
  });
});
