import { describe, expect, it } from "vitest";

import { checkExpression } from "./check";
import {
  expressionFunctions,
  functionNamed,
  parameterAt,
  parametersOf,
  signatureOf,
} from "./functions";
import { metricChains } from "./metric-chains";
import { parseExpression } from "./parse";
import { tokenizeExpression } from "./tokenize";

import type { ExpressionModel, ExpressionTarget } from "./model";

const model: ExpressionModel = {
  places: [
    { name: "Susceptible", count: 990 },
    { name: "Infected", count: 10 },
    { name: "Recovered", count: 0 },
    { name: "Waiting room", count: 4 },
    {
      name: "Queue",
      attributes: [
        { name: "wait", type: "number" },
        { name: "priority", type: "number" },
        { name: "urgent", type: "boolean" },
        { name: "kind", type: "text" },
      ],
    },
    { name: "Served", attributes: [{ name: "wait", type: "number" }] },
  ],
  parameters: [
    { name: "rate", type: "number", value: 1.5 },
    { name: "open", type: "boolean", value: true },
  ],
  metrics: [
    {
      name: "Population",
      expression: "Susceptible.count + Infected.count + Recovered.count",
    },
    { name: "Infected share", expression: "Infected.count / Population" },
  ],
};

/** A text parsed and checked, with what does not parse first where both report. */
const check = (
  text: string,
  target: ExpressionTarget,
  chainFrom?: Parameters<typeof checkExpression>[3],
) => {
  const { tree, diagnostics: syntaxDiagnostics } = parseExpression(
    tokenizeExpression(text),
    text.length,
  );
  const checked = checkExpression(tree!, model, target, chainFrom);
  return {
    ...checked,
    diagnostics: [...syntaxDiagnostics, ...checked.diagnostics].sort(
      (left, right) => left.from - right.from,
    ),
  };
};
const metric = (text: string, self?: string) =>
  check(text, { kind: "metric", self });
const constraint = (text: string) => check(text, { kind: "constraint" });
const messages = (checked: { diagnostics: { message: string }[] }) =>
  checked.diagnostics.map((diagnostic) => diagnostic.message);

describe("names", () => {
  it("resolves a place, a parameter and a metric, and suggests the nearest name", () => {
    expect(
      metric(
        'Infected.count * rate + Population + "Waiting room".count',
      ).references.map((reference) => reference.target),
    ).toEqual(["place", "parameter", "metric", "place"]);
    expect(metric("Populaton").diagnostics).toMatchObject([
      {
        message: 'No place, parameter or metric named "Populaton".',
        fix: { label: "Use Population", replacement: "Population" },
      },
    ]);
    expect(metric("Waiting").diagnostics[0]?.fix).toBeUndefined();
    expect(metric("Popluation").diagnostics[0]?.fix?.replacement).toBe(
      "Population",
    );
    expect(metric("Pxpxlxtion").diagnostics[0]?.fix).toBeUndefined();
    expect(messages(metric("max + 1"))).toEqual([
      "MAX is a function: write MAX(…).",
    ]);
  });

  it("suggests a name for a very long word in time that grows with its length", () => {
    const long = "a".repeat(50_000);
    const crowded: ExpressionModel = {
      places: [
        { name: `${long}b`, count: 0 },
        { name: `b${long}`, count: 0 },
      ],
      parameters: [],
      metrics: [],
    };
    const text = `${long}c`;
    const { tree } = parseExpression(tokenizeExpression(text), text.length);
    const started = Date.now();
    const { diagnostics } = checkExpression(tree!, crowded, { kind: "metric" });
    expect(diagnostics[0]?.fix?.replacement).toBe(`${long}b`);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("stops suggesting names for one model once it has looked at enough of them", () => {
    const crowd: ExpressionModel = {
      places: [],
      parameters: [],
      metrics: Array.from({ length: 30_000 }, (_, index) => ({
        name: `M${index}`,
        expression: "1",
      })),
    };
    const { tree } = parseExpression(tokenizeExpression("Mx"), 2);
    const checked = Array.from(
      { length: 400 },
      () => checkExpression(tree!, crowd, { kind: "metric" }).diagnostics[0],
    );
    expect(checked[0]).toMatchObject({
      message: 'No place, parameter or metric named "Mx".',
      fix: { replacement: "M0" },
    });
    expect(checked.at(-1)?.message).toBe(checked[0]?.message);
    expect(checked.at(-1)?.fix).toBeUndefined();
  });

  it("refuses a metric that reads itself, and a chain of reads that never ends where it is told who reads whom", () => {
    expect(messages(metric("Population + 1", "Population"))).toEqual([
      "A metric cannot read itself.",
    ]);
    const reads: Record<string, string[]> = {
      Population: ["Infected share"],
      "Infected share": ["Population"],
    };
    expect(
      messages(
        check(
          '"Infected share" * 2',
          { kind: "metric", self: "Population" },
          metricChains((name) => reads[name] ?? []).chainFrom,
        ),
      ),
    ).toEqual([
      'This never ends: "Population" reads "Infected share" reads "Population".',
    ]);
  });
});

describe("types", () => {
  it("takes a number for a metric and a condition for a constraint", () => {
    expect(metric("IF(rate > 5, 1, 0)").type).toEqual({
      type: "number",
      temporal: false,
    });
    expect(messages(metric("rate > 5"))).toEqual([
      "A metric is a number, and this is a condition. IF(…, 1, 0) makes a number of it.",
    ]);
    expect(constraint("rate").diagnostics).toMatchObject([
      { severity: "incomplete" },
    ]);
    expect(constraint("rate > 5").diagnostics).toEqual([]);
  });

  it("reports a number where a condition is needed, and the reverse", () => {
    expect(messages(constraint("rate AND rate > 1"))).toEqual([
      "AND takes a condition, and this is a number.",
    ]);
    expect(messages(metric("(rate > 1) + 2"))).toEqual([
      "+ takes a number, and this is a condition.",
    ]);
    expect(messages(metric("IF(rate, 1, 0)"))).toEqual([
      "IF takes a condition, and this is a number.",
    ]);
  });

  it("reads a parameter that is true or false as a condition, and names it where a number is needed", () => {
    expect(constraint("open AND NOT (open OR rate > 1)").diagnostics).toEqual(
      [],
    );
    expect(metric("IF(open, rate, 0)").diagnostics).toEqual([]);
    expect(messages(metric("open * 2 + MAX(rate, -open)"))).toEqual([
      '* takes a number, and the parameter "open" is true or false.',
      '- takes a number, and the parameter "open" is true or false.',
    ]);
    expect(messages(constraint("open > 1"))).toEqual([
      '> takes a number, and the parameter "open" is true or false.',
    ]);
    expect(messages(metric("open"))).toEqual([
      "A metric is a number, and this is a condition. IF(…, 1, 0) makes a number of it.",
    ]);
  });

  it("checks the arguments a function is given", () => {
    expect(messages(metric("ABS(1, 2)"))).toEqual([
      "ABS is written ABS(value).",
    ]);
    expect(messages(metric("IF(rate > 1, 2)"))).toEqual([
      "IF is written IF(condition, then, otherwise).",
    ]);
    expect(metric("MAXX(1, 2)").diagnostics).toMatchObject([
      { message: "No function named MAXX.", fix: { replacement: "MAX" } },
    ]);
    expect(messages(metric("RATIO(1, 2, 3, 4)"))).toEqual([
      "RATIO is written RATIO(part, whole, otherwise?).",
    ]);
    expect(messages(constraint("ALWAYS(rate < 5, 10)"))).toEqual([
      "ALWAYS is written ALWAYS(condition), or ALWAYS[from, to](condition) over a window.",
    ]);
  });

  it("takes a time window in square brackets between a name and its arguments", () => {
    expect(constraint("EVENTUALLY[0, 10](rate < 5)").diagnostics).toEqual([]);
    expect(
      constraint("ALWAYS[0, 30](EVENTUALLY[0, 10](rate < 5))").diagnostics,
    ).toEqual([]);
    expect(messages(constraint("ALWAYS[20, 10](rate < 5)"))).toEqual([
      "A window runs forward: from is at most to.",
    ]);
    expect(messages(constraint("ALWAYS[rate, 10](rate < 5)"))).toEqual([
      "A window bound is a number written out, such as 10.",
    ]);
    expect(messages(constraint("ALWAYS[0, 5, 10](rate < 5)"))).toEqual([
      "A window is two numbers: [from, to].",
    ]);
    expect(constraint("ALWAYS[10](rate < 5)").diagnostics).toMatchObject([
      {
        severity: "incomplete",
        message: "A window is two numbers: [from, to].",
      },
    ]);
    expect(messages(constraint("RATIO[0, 10](rate, 2) > 1"))).toEqual([
      "RATIO takes no time window: only ALWAYS and EVENTUALLY read a stretch of a run.",
    ]);
    expect(messages(constraint("ALWAYS[0, 1e999](rate < 5)"))).toEqual([
      "A number goes up to about 1.8e308, and this one is larger.",
    ]);
  });

  it("rewrites a window given as two more arguments", () => {
    expect(constraint("always(rate<5, 0, 50)").diagnostics).toEqual([
      {
        severity: "error",
        message:
          "A time window is written in square brackets after the name: ALWAYS[0, 50](rate < 5).",
        from: 0,
        to: 21,
        fix: {
          label: "Write ALWAYS[0, 50](rate < 5)",
          replacement: "ALWAYS[0, 50](rate < 5)",
        },
      },
    ]);
    expect(messages(constraint("EVENTUALLY(rate < 5, [0, 10])"))).toEqual([
      "A time window is written right after the name of its function, as in ALWAYS[0, 10](…).",
    ]);
  });

  it("rewrites a `!` with what it took, which NOT alone would not keep", () => {
    const rewrites = constraint("always(!open = false, 0, 10)")
      .diagnostics.map((diagnostic) => diagnostic.fix?.replacement)
      .filter((replacement) => replacement !== undefined);
    expect(rewrites).toEqual(["ALWAYS[0, 10]((NOT open) = FALSE)"]);
  });

  it("gives every bound of a window its type", () => {
    const { types, diagnostics } = constraint("ALWAYS[0, 10](rate < 5)");
    expect(diagnostics).toEqual([]);
    const bounds = [...types].filter(
      ([node]) => node.kind === "number" && node.to <= 13,
    );
    expect(bounds.map(([node, found]) => [node.from, found.type])).toEqual([
      [7, "number"],
      [10, "number"],
    ]);
  });

  it("waits for a window that is still being typed", () => {
    for (const text of ["ALWAYS[", "ALWAYS[0", "ALWAYS[0,", "ALWAYS[0, 10"]) {
      const { diagnostics } = constraint(text);
      expect(
        diagnostics.map((diagnostic) => diagnostic.severity),
        text,
      ).not.toContain("error");
    }
    expect(messages(constraint("ALWAYS[0, 10]"))).toEqual([
      'Expected "(" after the window.',
    ]);
  });

  it("keeps what reads a whole run out of a metric and out of IF", () => {
    expect(messages(metric("IF(ALWAYS(rate < 5), 1, 0)"))).toEqual([
      "ALWAYS reads a whole run: it belongs in a constraint, and a metric is computed at one instant.",
    ]);
    expect(messages(constraint("IF(ALWAYS(rate < 5), 1, 0) > 0"))).toEqual([
      "IF chooses at one instant, and this condition reads a whole run.",
    ]);
    expect(constraint("NOT EVENTUALLY(rate > 500)").type).toEqual({
      type: "boolean",
      temporal: true,
    });
  });
});

describe("lists of tokens", () => {
  it("takes a place for how many tokens it holds where a number is needed", () => {
    expect(metric("Infected + 1").diagnostics).toEqual([]);
    expect(metric("FILTER(Queue, .urgent) * 10").diagnostics).toEqual([]);
    const whole = metric('"Waiting room"');
    expect(whole.diagnostics).toEqual([]);
    expect(whole.type).toEqual({ type: "number", temporal: false });
    // A count is a number, and a constraint compares one.
    expect(constraint("Queue").diagnostics).toMatchObject([
      {
        severity: "incomplete",
        message: "A constraint is a condition: compare this number, as in > 0.",
      },
    ]);
    expect(constraint("Queue > Served").diagnostics).toEqual([]);
    expect(messages(constraint("Queue AND rate > 1"))).toEqual([
      "AND takes a condition, and this is a list of tokens.",
    ]);
  });

  it("reads SUM, AVERAGE, MIN and MAX over the tokens of a list where the next argument reads the token", () => {
    // Over the tokens of the list.
    expect(metric("MAX(Queue, .wait)").overTokens).toEqual([0]);
    // Of numbers: each list is its count.
    expect(metric("MAX(Queue, Served)").diagnostics).toEqual([]);
    expect(metric("MAX(Queue, Served)").overTokens).toEqual([]);
    // An argument not written yet is waited for as the value per token.
    expect(metric("MAX(Queue, ").overTokens).toEqual([0]);
    expect(metric("MAX(Infected, ").overTokens).toEqual([]);
    // The attributes of the list can be written in the argument either way.
    expect(metric("MAX(Queue, Served)").rowScopes).toMatchObject([
      { place: "Queue" },
    ]);
  });

  it("gives a list its count after a dot, and nothing else", () => {
    expect(metric("Queue.count").diagnostics).toEqual([]);
    expect(messages(metric("Queue.wait"))).toEqual([
      '"wait" belongs to one token, and this is the whole list: read it inside a function, as in SUM(Queue, .wait).',
    ]);
    expect(metric("Queue.length").diagnostics).toMatchObject([
      {
        message: "A list of tokens has .count and nothing else.",
        fix: { replacement: "count" },
      },
    ]);
    expect(messages(metric("rate.count"))).toEqual([
      "Only a list of tokens has something after a dot, and this is a number.",
    ]);
  });

  it("reads an attribute of the token at hand as a name after a dot", () => {
    const summed = metric("SUM(FILTER(Queue, .wait > 10 AND .urgent), .wait)");
    expect(summed.diagnostics).toEqual([]);
    expect(summed.references).toMatchObject([
      { name: "Queue", target: "place" },
    ]);
    expect(summed.rowScopes).toEqual([
      { from: 17, to: 40, place: "Queue" },
      { from: 42, to: 48, place: "Queue" },
    ]);
    expect(summed.memberScopes).toEqual([
      { from: 19, to: 23, of: "token", place: "Queue" },
      { from: 34, to: 40, of: "token", place: "Queue" },
      { from: 44, to: 48, of: "token", place: "Queue" },
    ]);
    expect(messages(metric(".wait + 1"))).toEqual([
      "A name after a dot is an attribute of one token: it is read inside a function on a list, as in SUM(Queue, .wait).",
    ]);
    expect(metric("SUM(Queue, wait)").diagnostics).toMatchObject([
      {
        message: "An attribute of the token is written .wait.",
        fix: { label: "Use .wait", replacement: ".wait" },
      },
    ]);
  });

  it("reports a list nobody has once, and reads the argument after it with a token in reach", () => {
    const summed = metric("SUM(Unknwn, .wait)");
    expect(messages(summed)).toEqual([
      'No place, parameter or metric named "Unknwn".',
    ]);
    expect(summed.overTokens).toEqual([0]);
    expect(summed.memberScopes).toEqual([
      { from: 13, to: 17, of: "token", place: null },
    ]);
    expect(
      messages(metric("SUM(rate, .wait)")),
      "a number is no list, so the attribute has no token to be read from",
    ).toEqual([
      "A name after a dot is an attribute of one token: it is read inside a function on a list, as in SUM(Queue, .wait).",
    ]);
  });

  it("reports an attribute the tokens do not have, and one that is no number", () => {
    expect(metric("SUM(Queue, .wiat)").diagnostics).toMatchObject([
      {
        message: 'The tokens of "Queue" have no attribute "wiat".',
        fix: { label: "Use wait", replacement: "wait" },
      },
    ]);
    expect(messages(metric("SUM(Queue, .urgent)"))).toEqual([
      "SUM takes a number, and this is a condition.",
    ]);
    expect(messages(metric("FILTER(Infected, TRUE)"))).toEqual([
      'The tokens of "Infected" carry no attributes: there is nothing to compute from them but how many there are.',
    ]);
    expect(messages(metric("SUM(Infected, .wait)"))).toEqual([
      'The tokens of "Infected" carry no attributes: there is nothing to compute from them but how many there are.',
      'The tokens of "Infected" carry no attributes.',
    ]);
  });

  it("checks what each function on a list takes", () => {
    expect(messages(metric("FILTER(Queue)"))).toEqual([
      "FILTER is written FILTER(tokens, condition).",
    ]);
    expect(messages(metric("FILTER(rate, TRUE).count"))).toEqual([
      "FILTER takes a list of tokens first, and this is a number.",
    ]);
    expect(messages(metric("SUM(Queue, .wait, 0)"))).toEqual([
      "SUM is written SUM(tokens, value).",
    ]);
    expect(metric("1 + SUM(Queue, .wait)").overTokens).toEqual([4]);
    expect(metric("SUM(rate, 2)").overTokens).toEqual([]);
  });
});

describe("a text", () => {
  it("is an attribute of a token or is written out, and is compared with = and <>", () => {
    expect(messages(metric("FILTER(Queue, .kind = 'walk-in')"))).toEqual([]);
    expect(
      messages(metric("SUM(FILTER(Queue, 'walk-in' <> .kind), .wait)")),
    ).toEqual([]);
    expect(messages(constraint("FILTER(Queue, .kind = 'vip') <= 3"))).toEqual(
      [],
    );
    expect(constraint("'open' = 'open'").type).toEqual({
      type: "boolean",
      temporal: false,
    });
  });

  it("is put in no order, and compared with nothing but a text", () => {
    expect(messages(metric("FILTER(Queue, .kind < 'vip')"))).toEqual([
      "Texts are compared with = and <>: < puts numbers in order.",
    ]);
    expect(messages(metric("FILTER(Queue, .kind = 3)"))).toEqual([
      "A text is compared with a text, and this is a number.",
    ]);
    expect(messages(metric("FILTER(Queue, .wait = 'long')"))).toEqual([
      "A text is compared with a text, and this is a number.",
    ]);
    expect(messages(metric("FILTER(Queue, Served = .kind)"))).toEqual([
      "A text is compared with a text, and this is a list of tokens.",
    ]);
  });

  it("is no number, no condition and no argument of a function", () => {
    expect(messages(metric("SUM(Queue, .kind)"))).toEqual([
      "SUM takes a number, and this is a text.",
    ]);
    expect(messages(metric("FILTER(Queue, .kind)"))).toEqual([
      "FILTER takes a condition, and this is a text.",
    ]);
    expect(messages(metric("SUM(Queue, .wait + 'late')"))).toEqual([
      "+ takes a number, and this is a text.",
    ]);
    expect(messages(metric("'open'"))).toEqual([
      "A metric is a number, and this is a text.",
    ]);
    expect(messages(constraint("'open'"))).toEqual([
      "A constraint is a condition, and this is a text: compare it, as in = 'open'.",
    ]);
  });

  it("written between double quotes is a name, and beside a text the fix writes it between single ones", () => {
    expect(
      metric('FILTER(Queue, .kind = "walk-in")').diagnostics,
    ).toMatchObject([
      {
        message: "A text is written between single quotes: 'walk-in'.",
        from: 22,
        to: 31,
        fix: { label: "Use 'walk-in'", replacement: "'walk-in'" },
      },
    ]);
    expect(messages(metric('FILTER(Queue, "vip" = .kind)'))).toEqual([
      "A text is written between single quotes: 'vip'.",
    ]);
    // A name that something has is read as that name.
    expect(messages(metric('FILTER(Queue, .kind = "Waiting room")'))).toEqual([
      "A text is compared with a text, and this is a list of tokens.",
    ]);
    // Beside a number it is a name nothing has.
    expect(messages(metric('FILTER(Queue, .wait = "long")'))).toEqual([
      'No place, parameter or metric named "long".',
    ]);
  });
});

describe("the functions", () => {
  it("are one table that the check, the hint and the completion read", () => {
    const names = expressionFunctions.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    expect(functionNamed("always")?.name).toBe("ALWAYS");
    expect(functionNamed("MEDIAN")).toBeUndefined();
  });

  it("writes the form of a function, of the one it has on a list, and of a time window", () => {
    const max = functionNamed("MAX")!;
    expect(signatureOf(max)).toBe("MAX(value, …)");
    expect(signatureOf(max, true)).toBe("MAX(tokens, value, otherwise?)");
    expect(parameterAt(max, 5)?.name).toBe("value");
    expect(parameterAt(max, 2, true)?.name).toBe("otherwise");
    expect(
      parametersOf(max, true).required.map((parameter) => parameter.name),
    ).toEqual(["tokens", "value"]);
    const always = functionNamed("ALWAYS")!;
    expect(signatureOf(always)).toBe("ALWAYS[from, to](condition)");
    expect(signatureOf(always, false, false)).toBe("ALWAYS(condition)");
  });
});
