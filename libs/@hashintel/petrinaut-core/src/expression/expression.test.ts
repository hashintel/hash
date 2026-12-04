import { describe, expect, it } from "vitest";

import { lowerAndCheck } from "../hir/compile";
import {
  lowerStateConstraintToHir,
  lowerTypeScriptToHir,
} from "../hir/lower-typescript";
import {
  analyzeExpression,
  convertExpressionText,
  evaluateBindings,
  evaluateExpression,
  layoutExpression,
  readMetricExpression,
  staleMetricCodes,
  valuesOfModel,
  writeMetricExpression,
  type ExpressionDialect,
  type ExpressionModel,
  type ExpressionTrace,
} from "./expression";

import type { HirMetricContext } from "../hir/surface-context";

const queue = [
  { wait: 4, priority: 1, urgent: false },
  { wait: 12, priority: 2, urgent: true },
  { wait: 30, priority: 2, urgent: false },
  { wait: 8, priority: 3, urgent: true },
  { wait: 21, priority: 1, urgent: false },
];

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
      ],
      tokens: queue,
    },
    {
      name: "Served",
      attributes: [{ name: "wait", type: "number" }],
      tokens: [],
    },
  ],
  parameters: [{ variableName: "rate", value: 1.5 }],
  metrics: [
    {
      name: "Population",
      expression: "Susceptible.count + Infected.count + Recovered.count",
    },
    { name: "Infected share", expression: "Infected.count / Population" },
    { name: "Handwritten", expression: null },
    { name: "Ping", expression: "Pong + 1" },
    { name: "Pong", expression: "Ping + 1" },
    { name: "Broken", expression: "Infected.count +" },
  ],
};

const metric = (text: string, self?: string) =>
  analyzeExpression(text, model, { kind: "metric", self });
const constraint = (text: string) =>
  analyzeExpression(text, model, { kind: "constraint" });
const messages = (analysis: { diagnostics: { message: string }[] }) =>
  analysis.diagnostics.map((diagnostic) => diagnostic.message);
const valueOf = (text: string) => {
  const analysis = metric(text);
  return evaluateExpression(analysis.tree!, analysis, valuesOfModel(model));
};
const bodyOf = (text: string) => {
  const { lowered } = metric(text);
  return lowered?.kind === "metric" ? lowered.body : null;
};

/** The state a metric function is given, built from the model. */
const state = {
  places: Object.fromEntries(
    model.places.map((place) => [
      place.name,
      {
        count: place.tokens?.length ?? place.count ?? 0,
        tokens: place.tokens ?? [],
      },
    ]),
  ),
};
const parameters = { rate: 1.5 };

/** Runs the body an expression lowers to, as the simulator would. */
const run = (body: string): unknown => {
  // The body is the test's own output, run to check it means what the text does.
  // oxlint-disable-next-line typescript/no-implied-eval, no-new-func
  const metricFunction = new Function("state", "parameters", body) as (
    ...args: unknown[]
  ) => unknown;
  return metricFunction(state, parameters);
};

describe("the grammar", () => {
  it("reads operators by precedence and leaves the text formatted", () => {
    expect(metric("rate*2+ -rate^2^3").formatted).toBe(
      "rate * 2 + -rate ^ 2 ^ 3",
    );
    expect(valueOf("1 + 2 * 3 ^ 2")).toBe(19);
    expect(valueOf("-2 ^ 2")).toBe(-4);
    expect(valueOf("2 ^ 3 ^ 2")).toBe(512);
  });

  it("writes functions and the words of a condition in capitals, in any case typed", () => {
    expect(
      constraint(
        'not always(infected.count<500 and "Waiting room".count<=10,0,50) or true',
      ).formatted,
    ).toBe(
      'NOT ALWAYS(infected.count < 500 AND "Waiting room".count <= 10, 0, 50) OR TRUE',
    );
    expect(constraint("And(rate > 1, or(rate = 2, rate <> 3))").formatted).toBe(
      "AND(rate > 1, OR(rate = 2, rate <> 3))",
    );
    expect(constraint("rate == 2 && !(rate != 3)").formatted).toBe(
      "rate = 2 AND NOT (rate <> 3)",
    );
  });

  it("writes a number too large for a double as a number", () => {
    expect(metric("1e999").formatted).toBe("1e999");
    expect(metric("rate * 1e400").formatted).toBe("rate * 1e999");
  });

  it("keeps the parentheses of the text, and writes an attribute after its dot", () => {
    expect(metric("(rate+(1))*2").formatted).toBe("(rate + (1)) * 2");
    expect(metric("sum( Queue , . wait )").formatted).toBe("SUM(Queue, .wait)");
    expect(metric("filter(Queue,.urgent) . count").formatted).toBe(
      "FILTER(Queue, .urgent).count",
    );
  });

  it("reads on past a missing operand, and calls what more typing can finish unfinished", () => {
    const trailing = metric("rate + ");
    expect(trailing.diagnostics).toMatchObject([{ severity: "incomplete" }]);
    expect(trailing.formatted).toBeNull();
    expect(metric("MAX(rate, )").diagnostics).toMatchObject([
      { severity: "incomplete", message: "Expected a value." },
    ]);
    expect(metric("ABS()").diagnostics).toMatchObject([
      { severity: "incomplete", message: "ABS is written ABS(value)." },
    ]);
    expect(metric("Queue.").diagnostics).toMatchObject([
      { severity: "incomplete", message: "Expected a name after the dot." },
    ]);
    expect(metric("rate + * 2").diagnostics).toMatchObject([
      { severity: "error", message: 'Expected a value, found "*".' },
    ]);
    expect(messages(metric("rate rate"))).toEqual([
      'Expected an operator before "rate".',
    ]);
  });

  it("reads a method whose arguments the text ends before", () => {
    for (const text of ["Queue.sum(", "Queue.sum(.wait,"]) {
      expect(
        analyzeExpression(text, model, { kind: "metric" }, "fluent")
          .diagnostics,
      ).toMatchObject([
        { severity: "incomplete", message: "Expected a value." },
        { severity: "incomplete", message: 'Expected ")".' },
      ]);
    }
  });
});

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
    expect(messages(metric("max + 1"))).toEqual([
      "MAX is a function: write MAX(…).",
    ]);
  });

  it("lets a metric read metrics, and writes them out where it lowers", () => {
    const share = metric('"Infected share" * 100');
    expect(share.diagnostics).toEqual([]);
    expect(share.lowered).toMatchObject({
      kind: "metric",
      body: 'return ((state.places["Infected"].count / ((state.places["Susceptible"].count + state.places["Infected"].count) + state.places["Recovered"].count)) * 100);',
    });
    expect(valueOf('"Infected share" * 100')).toBe(1);
  });

  it("refuses a metric that reads itself, straight or through others", () => {
    expect(messages(metric("Population + 1", "Population"))).toEqual([
      "A metric cannot read itself.",
    ]);
    expect(messages(metric('"Infected share" * 2', "Population"))).toEqual([
      'This never ends: "Population" reads "Infected share" reads "Population".',
    ]);
    expect(messages(metric("Ping"))).toEqual([
      'This never ends: "Ping" reads "Pong" reads "Ping".',
    ]);
  });

  it("takes a name a let gives for no metric when it looks for a chain that never ends", () => {
    const shadowing: ExpressionModel = {
      places: [],
      parameters: [],
      metrics: [
        { name: "A", expression: "let B = 1 in B + 1" },
        { name: "B", expression: "A + 1" },
      ],
    };
    expect(
      analyzeExpression("A + 1", shadowing, { kind: "metric", self: "B" })
        .diagnostics,
    ).toEqual([]);
  });

  it("reads a long chain of metrics that each read the two before in linear time", () => {
    const chain: ExpressionModel = {
      places: [],
      parameters: [],
      metrics: Array.from({ length: 30 }, (_, index) => ({
        name: `M${index}`,
        expression: index < 2 ? "1" : `M${index - 1} + M${index - 2}`,
      })),
    };
    const started = Date.now();
    const analysis = analyzeExpression("M29", chain, { kind: "metric" });
    expect(analysis.diagnostics).toEqual([]);
    expect(
      evaluateExpression(analysis.tree!, analysis, valuesOfModel(chain)),
    ).toBe(832040);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("reads a metric written in TypeScript through the metrics of the body, and none that does not check", () => {
    const { diagnostics, lowered } = metric("Handwritten + 1");
    expect(diagnostics).toEqual([]);
    expect(lowered).toMatchObject({
      kind: "metric",
      body: 'return (metrics["Handwritten"] + 1);',
    });
    expect(messages(metric("Broken + 1"))).toEqual([
      '"Broken" does not check: it needs fixing first.',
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
    expect(messages(constraint("ALWAYS(rate < 5, 10)"))).toEqual([
      "ALWAYS is written ALWAYS(condition, [from, to]).",
    ]);
    expect(messages(constraint("ALWAYS(rate < 5, 20, 10)"))).toEqual([
      "A window runs forward: from is at most to.",
    ]);
    expect(messages(constraint("ALWAYS(rate < 5, rate, 10)"))).toEqual([
      "A window bound is a number written out, such as 10.",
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
    expect(valueOf("Infected + 1")).toBe(11);
    expect(valueOf("-Queue")).toBe(-5);
    expect(valueOf("RATIO(Infected, Susceptible + Infected)")).toBe(0.01);
    expect(valueOf("IF(Queue > Served, Queue, Served)")).toBe(5);
    expect(valueOf("ABS(Served - Queue)")).toBe(5);
    expect(valueOf("FILTER(Queue, .urgent) * 10")).toBe(20);
    expect(valueOf("REDUCE(Queue, acc + .wait, Infected)")).toBe(85);
    expect(valueOf("let waiting = Queue in waiting * 2")).toBe(10);
    // The long form says the same.
    expect(valueOf("Infected.count + 1")).toBe(valueOf("Infected + 1"));
    expect(bodyOf("Infected + 1")).toBe(bodyOf("Infected.count + 1"));
  });

  it("takes a list as the whole expression for its count", () => {
    const whole = metric('"Waiting room"');
    expect(whole.diagnostics).toEqual([]);
    expect(whole.type).toEqual({ type: "number", temporal: false });
    expect(valueOf('"Waiting room"')).toBe(4);
    expect(bodyOf('"Waiting room"')).toBe(
      'return state.places["Waiting room"].count;',
    );
    expect(valueOf("FILTER(Queue, .urgent)")).toBe(2);
    expect(run(bodyOf("FILTER(Queue, .urgent)")!)).toBe(2);
    expect(run(bodyOf("let slow = FILTER(Queue, .wait > 10) in slow")!)).toBe(
      3,
    );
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
    expect(valueOf("MAX(Queue, .wait)")).toBe(30);
    expect(metric("MAX(Queue, .wait)").overTokens).toEqual([0]);
    // Of numbers: each list is its count.
    expect(metric("MAX(Queue, Served)").diagnostics).toEqual([]);
    expect(metric("MAX(Queue, Served)").overTokens).toEqual([]);
    expect(valueOf("MAX(Queue, Served)")).toBe(5);
    expect(valueOf("MIN(Queue, Served, Infected)")).toBe(0);
    expect(valueOf("SUM(Susceptible, Infected, Recovered)")).toBe(1000);
    expect(valueOf("AVERAGE(Queue, 1)")).toBe(3);
    expect(valueOf("SUM(Infected, 1)")).toBe(11);
    expect(valueOf("MAX(Queue)")).toBe(5);
    expect(valueOf("MAX(Queue, Served.count)")).toBe(
      valueOf("MAX(Queue, Served)"),
    );
    expect(run(bodyOf("MAX(Queue, Served)")!)).toBe(5);
    expect(bodyOf("SUM(Queue, Infected)")).toBe(
      'return (state.places["Queue"].count + state.places["Infected"].count);',
    );
    // The token read is the one of the function it is written in.
    expect(valueOf("SUM(Queue, SUM(Served, .wait))")).toBe(5);
    expect(valueOf("SUM(Queue, MAX(.wait, 20))")).toBe(111);
    // An argument not written yet is waited for as the value per token.
    expect(metric("MAX(Queue, ").overTokens).toEqual([0]);
    expect(metric("MAX(Infected, ").overTokens).toEqual([]);
    // The attributes of the list can be written in the argument either way.
    expect(metric("MAX(Queue, Served)").rowScopes).toMatchObject([
      { place: "Queue" },
    ]);
  });

  it("gives a list its count after a dot, and nothing else", () => {
    expect(valueOf("Queue.count")).toBe(5);
    expect(valueOf("Infected.count")).toBe(10);
    expect(valueOf("FILTER(Queue, .wait > 10).count")).toBe(3);
    expect(valueOf("FILTER(Queue, .urgent).count")).toBe(2);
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
      { from: 17, to: 40, place: "Queue", names: [] },
      { from: 42, to: 48, place: "Queue", names: [] },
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
    expect(messages(metric("MEDIAN(Infected, 1)"))).toEqual([
      'The tokens of "Infected" carry no attributes: there is nothing to compute from them but how many there are.',
    ]);
    expect(messages(metric("SUM(Infected, .wait)"))).toEqual([
      'The tokens of "Infected" carry no attributes: there is nothing to compute from them but how many there are.',
      'The tokens of "Infected" carry no attributes.',
    ]);
  });

  it("checks what each function on a list takes", () => {
    expect(messages(metric("MEDIAN(Queue)"))).toEqual([
      "MEDIAN is written MEDIAN(tokens, value, [otherwise]).",
    ]);
    expect(messages(metric("FILTER(rate, TRUE).count"))).toEqual([
      "FILTER takes a list of tokens first, and this is a number.",
    ]);
    expect(messages(metric("PERCENTILE(Queue, .wait, 95)"))).toEqual([
      "A share is from 0 to 1: 0.95 is the 95th percentile.",
    ]);
    expect(messages(metric("PERCENTILE(Queue, .wait, 0.5, middle)"))).toEqual([
      "The method of PERCENTILE is one of linear, lower, higher, nearest.",
    ]);
    expect(messages(metric("SUM(Queue, .wait, 0)"))).toEqual([
      "SUM is written SUM(tokens, value).",
    ]);
    expect(messages(metric("REDUCE(Queue, acc + .wait)"))).toEqual([
      "REDUCE is written REDUCE(tokens, step, initial).",
    ]);
    expect(
      metric("PERCENTILE(Queue, .wait, 0.5, lower, 0)").diagnostics,
    ).toEqual([]);
    expect(metric("1 + SUM(Queue, .wait)").overTokens).toEqual([4]);
    expect(metric("SUM(rate, 2)").overTokens).toEqual([]);
  });

  it("filters and aggregates", () => {
    expect(valueOf("SUM(Queue, .wait)")).toBe(75);
    expect(valueOf("AVERAGE(Queue, .wait)")).toBe(15);
    expect(valueOf("MIN(Queue, .wait)")).toBe(4);
    expect(valueOf("MAX(Queue, .wait * .priority)")).toBe(60);
    expect(
      valueOf("SUM(FILTER(Queue, .priority > 1 AND NOT .urgent), .wait)"),
    ).toBe(30);
    expect(valueOf("MAX(SUM(Queue, .wait), 100)")).toBe(100);
  });

  it("builds a number token by token with REDUCE", () => {
    const reduced = metric("REDUCE(Queue, acc + .wait, 0)");
    expect(reduced.diagnostics).toEqual([]);
    expect(reduced.references).toMatchObject([
      { name: "Queue", target: "place" },
      { name: "acc", target: "accumulator" },
    ]);
    expect(reduced.rowScopes).toMatchObject([{ names: ["acc"] }]);
    expect(valueOf("REDUCE(Queue, acc + .wait, 0)")).toBe(75);
    expect(valueOf("REDUCE(Queue, MAX(acc, .wait), 0)")).toBe(30);
    expect(valueOf("REDUCE(FILTER(Queue, .urgent), acc + 1, 0)")).toBe(2);
    expect(valueOf("REDUCE(Queue, acc + .wait, rate)")).toBe(76.5);
    expect(messages(metric("acc + 1"))).toEqual([
      'No place, parameter or metric named "acc".',
    ]);
    expect(messages(metric("REDUCE(Queue, .urgent, 0)"))).toEqual([
      "REDUCE takes a number, and this is a condition.",
    ]);
  });

  it("finds the median and other percentiles, by each method", () => {
    expect(valueOf("MEDIAN(Queue, .wait)")).toBe(12);
    expect(valueOf("PERCENTILE(Queue, .wait, 0)")).toBe(4);
    expect(valueOf("PERCENTILE(Queue, .wait, 1)")).toBe(30);
    expect(valueOf("PERCENTILE(Queue, .wait, 0.9)")).toBeCloseTo(26.4);
    expect(valueOf("PERCENTILE(Queue, .wait, 0.9, lower)")).toBe(21);
    expect(valueOf("PERCENTILE(Queue, .wait, 0.9, higher)")).toBe(30);
    expect(valueOf("PERCENTILE(Queue, .wait, 0.6, nearest)")).toBe(12);
    expect(valueOf("MEDIAN(FILTER(Queue, .priority > 1), .wait)")).toBe(12);
  });

  it("gives 0, or the last argument, where there is nothing to compute from", () => {
    expect(valueOf("Served.count")).toBe(0);
    expect(valueOf("SUM(Served, .wait)")).toBe(0);
    expect(valueOf("AVERAGE(Served, .wait)")).toBe(0);
    expect(valueOf("AVERAGE(Served, .wait, -1)")).toBe(-1);
    expect(valueOf("MIN(FILTER(Queue, .wait > 100), .wait, 99)")).toBe(99);
    expect(valueOf("MEDIAN(Served, .wait)")).toBe(0);
    expect(valueOf("MEDIAN(Served, .wait, 7)")).toBe(7);
    expect(valueOf("PERCENTILE(Served, .wait, 0.9, linear, 7)")).toBe(7);
    expect(valueOf("REDUCE(Served, acc + .wait, 3)")).toBe(3);
  });

  it("divides with RATIO, giving 0 or the last argument where the whole is 0", () => {
    expect(valueOf("RATIO(Infected.count, Population)")).toBe(0.01);
    expect(valueOf("RATIO(Infected.count, Recovered.count)")).toBe(0);
    expect(valueOf("RATIO(Infected.count, Recovered.count, -1)")).toBe(-1);
    expect(valueOf("Infected.count / Recovered.count")).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it("reads the token of the function it is written in, and the result so far of the REDUCE around", () => {
    expect(
      valueOf("SUM(Queue, FILTER(Queue, .priority > 2).count * .wait)"),
    ).toBe(75);
    expect(
      valueOf(
        "REDUCE(Queue, SUM(FILTER(Queue, .priority > 2), acc + .wait), 1)",
      ),
    ).toBe(41);
  });
});

describe("the fluent style", () => {
  const fluent = (text: string) =>
    analyzeExpression(text, model, { kind: "metric" }, "fluent");
  const fluentValue = (text: string) => {
    const analysis = fluent(text);
    return evaluateExpression(analysis.tree!, analysis, valuesOfModel(model));
  };
  const fluentBody = (text: string) => {
    const { lowered } = fluent(text);
    return lowered?.kind === "metric" ? lowered.body : null;
  };

  it("writes what works on a list as a method of it", () => {
    const text = "Queue.filter(.wait > 10 && !.urgent).sum(.wait)";
    const analysis = fluent(text);
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.formatted).toBe(text);
    expect(
      analysis.references.map((reference) => [
        reference.name,
        reference.target,
      ]),
    ).toEqual([["Queue", "place"]]);
    expect(analysis.rowScopes).toMatchObject([
      { place: "Queue", names: [] },
      { place: "Queue", names: [] },
    ]);
    expect(fluentValue(text)).toBe(51);
    expect(fluentValue("Queue.filter(.urgent).count")).toBe(2);
    expect(fluentValue("Queue.percentile(.wait, 0.9, lower)")).toBe(21);
    expect(fluentValue("max(Queue.max(.wait), 100)")).toBe(100);
    expect(fluentValue("Served.average(.wait, -1)")).toBe(-1);
    expect(fluentValue("Queue.median(5)")).toBe(5);
  });

  it("takes a place for its count, and a function of numbers as a function", () => {
    expect(fluentValue("Queue + Infected")).toBe(15);
    expect(fluentValue("max(Queue, Served)")).toBe(5);
    expect(fluentValue("sum(Queue, 1)")).toBe(6);
    expect(fluent("Queue.count + 1").diagnostics).toEqual([]);
    expect(
      convertExpressionText(
        "MAX(Queue, Served) + MAX(Queue, .wait)",
        model,
        { kind: "metric" },
        "formula",
        "fluent",
      ),
    ).toBe("max(Queue, Served) + Queue.max(.wait)");
  });

  it("reduces with `acc` as the result so far", () => {
    const text = "Queue.reduce(acc + .wait, 0)";
    expect(fluent(text).diagnostics).toEqual([]);
    expect(fluent(text).rowScopes).toMatchObject([{ names: ["acc"] }]);
    expect(fluentValue(text)).toBe(75);
    expect(fluentValue("Queue.reduce(max(acc, .wait), 0)")).toBe(30);
    expect(fluentBody(text)).toBe(bodyOf("REDUCE(Queue, acc + .wait, 0)"));
  });

  it("is the same tree as a formula: the two lower to one body", () => {
    expect(fluentBody("Queue.filter(.priority > 1).sum(.wait)")).toBe(
      bodyOf("SUM(FILTER(Queue, .priority > 1), .wait)"),
    );
    expect(fluentBody("round(Queue.median(.wait)) + rate")).toBe(
      bodyOf("ROUND(MEDIAN(Queue, .wait)) + rate"),
    );
  });

  it("leaves the text in lower case, with the operators of TypeScript", () => {
    expect(
      fluent("Queue . FILTER( .wait>10 and not .urgent ).count = 2 or TRUE")
        .formatted,
    ).toBe("Queue.filter(.wait > 10 && !.urgent).count == 2 || true");
    expect(fluent("NOT rate > 1").formatted).toBe("!(rate > 1)");
    expect(fluent("!(rate > 1) && rate != 2").formatted).toBe(
      "!(rate > 1) && rate != 2",
    );
    expect(fluent("Queue.reduce( MAX(acc,.wait),0 )").formatted).toBe(
      "Queue.reduce(max(acc, .wait), 0)",
    );
  });

  it("reports what is not written as a method, and an attribute without its dot", () => {
    const first = (text: string) => fluent(text).diagnostics[0];
    expect(first("Queue.sum(wait)")).toMatchObject({
      message: "An attribute of the token is written .wait.",
      fix: { replacement: ".wait" },
    });
    // The token has no name: an arrow is the implication it is everywhere else.
    expect(first("Queue.sum(t => t.wait)")).toMatchObject({
      message: 'No place, parameter or metric named "t".',
    });
    expect(first("Queue.filter")).toMatchObject({
      message: ".filter is a method: write .filter(condition).",
    });
    expect(first("Queue.wait")).toMatchObject({
      message:
        '"wait" belongs to one token, and this is the whole list: read it inside a function, as in Queue.sum(.wait).',
    });
    expect(first("sum(Queue, .wait)")).toMatchObject({
      message:
        "What works on a list is a method of it here: tokens.sum(value).",
    });
    // A method is over the tokens whatever it is given: one that reads none
    // would mean something else written as a function.
    expect(first("Queue.sum(5)")).toMatchObject({
      message:
        ".sum computes on each token, and this reads none: an attribute of the token is written after a dot, as in .wait.",
    });
    expect(first("rate.sum(1)")).toMatchObject({
      message: "Only a list of tokens has methods, and this is a number.",
    });
    expect(first("Queue.total(1)")).toMatchObject({
      message: "A list of tokens has no method named total.",
    });
    expect(first("Queue.sum(.wait")).toMatchObject({
      severity: "incomplete",
    });
    expect(first("Queue.reduce(acc + .wait, ")).toMatchObject({
      severity: "incomplete",
    });
  });

  it("is kept in a metric's code as what it is, and read by a formula", () => {
    const text = "Queue.sum(.wait)";
    const code = writeMetricExpression(
      text,
      "return 1;",
      "return 0;",
      "fluent",
    );
    expect(code).toBe(`// expression (fluent): ${text}\nreturn 1;`);
    expect(readMetricExpression(code)).toEqual({ text, dialect: "fluent" });
    const reading = analyzeExpression(
      "Waiting / 2",
      {
        ...model,
        metrics: [{ name: "Waiting", expression: text, dialect: "fluent" }],
      },
      { kind: "metric" },
    );
    expect(reading.lowered).toMatchObject({
      body: 'return (state.places["Queue"].tokens.reduce(($acc1, $token1) => $acc1 + $token1.wait, 0) / 2);',
    });
  });
});

describe("lowering", () => {
  it("writes a metric body the metric surface lowers to HIR", () => {
    const body = bodyOf(
      "IF(rate >= 1 AND NOT rate = 0, ROUND(SQRT(ABS(rate - 2 ^ 3)) + LN(MAX(rate, 1))), AVERAGE(MIN(rate, 3), SUM(1, 2), FLOOR(rate), CEILING(rate), EXP(0), LOG10(100)))",
    );
    expect(lowerTypeScriptToHir(body!, "metric").ok).toBe(true);
  });

  const formulas = [
    "Queue.count",
    "FILTER(Queue, .wait > 10).count",
    "FILTER(Queue, .urgent).count",
    "SUM(Queue, .wait)",
    "SUM(Served, .wait)",
    "AVERAGE(Queue, .wait)",
    "AVERAGE(Served, .wait, -1)",
    "MIN(Queue, .wait)",
    "MIN(FILTER(Queue, .wait > 100), .wait, 99)",
    "MAX(Queue, .wait * .priority)",
    "SUM(FILTER(Queue, .priority > 1 AND NOT .urgent), .wait)",
    "REDUCE(Queue, acc + .wait, 0)",
    "REDUCE(Queue, MAX(acc, .wait), 0)",
    "REDUCE(FILTER(Queue, .urgent), acc + 1, 0)",
    "REDUCE(Served, acc + .wait, 3)",
    "REDUCE(Queue, SUM(FILTER(Queue, .priority > 2), acc + .wait), 1)",
    "MEDIAN(Queue, .wait)",
    "MEDIAN(Served, .wait, 7)",
    "MEDIAN(FILTER(Queue, .priority > 1), .wait)",
    "PERCENTILE(Queue, .wait, 0)",
    "PERCENTILE(Queue, .wait, 1)",
    "PERCENTILE(Queue, .wait, 0.9)",
    "PERCENTILE(Queue, .wait, 0.9, lower)",
    "PERCENTILE(Queue, .wait, 0.9, higher)",
    "PERCENTILE(Queue, .wait, 0.6, nearest)",
    "PERCENTILE(Served, .wait, 0.9, linear, 7)",
    "PERCENTILE(Queue, .wait, -0.5)",
    "RATIO(Infected.count, Population)",
    "RATIO(Infected.count, Recovered.count, -1)",
    "- -rate",
    "(-2) ^ 2 - -(-1)",
    "let acc = 100 in REDUCE(Queue, acc + .wait, 0)",
    "SUM(Queue, FILTER(Queue, .priority > 2).count * .wait)",
    "let slow = FILTER(Queue, .priority > 1) in let top = MAX(slow, .wait) in top - MEDIAN(slow, .wait)",
    "let limit = 10 in FILTER(Queue, .wait > limit).count + FILTER(Queue, .wait > limit * 2).count",
  ].map((text) => ["formula", text] as const);

  const fluents = [
    "Queue.filter(.wait > 10 && !.urgent).sum(.wait * .priority)",
    "Queue.reduce(max(acc, .wait), 0)",
    "Queue.sum(Queue.filter(.priority > 2).count * .wait)",
    "Queue.reduce(max(acc, Queue.filter(.priority > 2).reduce(acc + 1, 0)), 0)",
    "Queue.percentile(.wait, 0.9, nearest)",
    "let slow = Queue.filter(.wait > 10) in slow.average(.wait) - slow.count",
  ].map((text) => ["fluent", text] as const);

  /** The net the model stands for, as the metric surface is checked against it. */
  const context: HirMetricContext = {
    surface: "metric",
    parameters: [{ name: "rate", type: "real" }],
    places: model.places.map((place) => ({
      name: place.name,
      elements: (place.attributes ?? []).map((attribute) => ({
        name: attribute.name,
        type: attribute.type === "boolean" ? "boolean" : "real",
      })),
    })),
  };

  it.each([...formulas, ...fluents])(
    "lowers the %s %s to a body the metric surface accepts and that gives the value the text has",
    (dialect, text) => {
      const analysis = analyzeExpression(
        text,
        model,
        { kind: "metric" },
        dialect,
      );
      const { tree, lowered, diagnostics } = analysis;
      expect(diagnostics).toEqual([]);
      const body = lowered?.kind === "metric" ? lowered.body : "";
      const checked = lowerAndCheck(body, "metric", context);
      expect(checked.ok ? [] : checked.diagnostics).toEqual([]);
      expect(run(body)).toBeCloseTo(
        evaluateExpression(tree!, analysis, valuesOfModel(model)) as number,
      );
    },
  );

  it("writes a filter into the loop of the function that ends it", () => {
    expect(bodyOf("SUM(FILTER(Queue, .priority > 1), .wait)")).toBe(
      'return state.places["Queue"].tokens.reduce(($acc1, $token1) => (($token1.priority > 1) ? $acc1 + $token1.wait : $acc1), 0);',
    );
    expect(bodyOf("REDUCE(Queue, MAX(acc, .wait), rate)")).toBe(
      'return state.places["Queue"].tokens.reduce(($acc1, $token1) => Math.max($acc1, $token1.wait), parameters.rate);',
    );
    expect(bodyOf("RATIO(rate, Served.count)")).toBe(
      'return (state.places["Served"].count === 0 ? 0 : parameters.rate / state.places["Served"].count);',
    );
  });

  it("lowers a constraint to its atoms and the formula over them", () => {
    const { lowered } = constraint(
      "ALWAYS(Infected.count < 500 AND Population > 0, 0, 50) AND (Infected.count > 100 => EVENTUALLY(MEDIAN(Queue, .wait) = 0, 0, 200))",
    );
    if (lowered?.kind !== "constraint") {
      throw new Error("The expression should lower");
    }
    const { atoms, formula, horizon } = lowered.program;
    expect(atoms.slice(0, 3).map((atom) => atom.margin)).toEqual([
      '(500 - state.places["Infected"].count)',
      '(((state.places["Susceptible"].count + state.places["Infected"].count) + state.places["Recovered"].count) - 0)',
      '(state.places["Infected"].count - 100)',
    ]);
    expect(formula).toEqual({
      kind: "and",
      operands: [
        {
          kind: "always",
          window: { from: 0, to: 50 },
          operand: {
            kind: "and",
            operands: [
              { kind: "atom", atom: 0 },
              { kind: "atom", atom: 1 },
            ],
          },
        },
        {
          kind: "implies",
          left: { kind: "atom", atom: 2 },
          right: {
            kind: "eventually",
            window: { from: 0, to: 200 },
            operand: { kind: "atom", atom: 3 },
          },
        },
      ],
    });
    expect(horizon).toBe(200);
    for (const atom of atoms) {
      expect(lowerStateConstraintToHir(atom.condition).ok).toBe(true);
      expect(lowerTypeScriptToHir(`return ${atom.margin};`, "metric").ok).toBe(
        true,
      );
    }
  });

  it.each([...formulas, ...fluents])(
    "writes the %s %s in the other style, with the value it has",
    (dialect, text) => {
      const other = dialect === "formula" ? "fluent" : "formula";
      const converted = convertExpressionText(
        text,
        model,
        { kind: "metric" },
        dialect,
        other,
      );
      // A formula has no way to read the token of a function around.
      if (converted === null) {
        expect(text).toMatch(/t\.priority|t\.wait, n/u);
        return;
      }
      const written = analyzeExpression(
        converted,
        model,
        { kind: "metric" },
        other,
      );
      expect(written.diagnostics).toEqual([]);
      const original = analyzeExpression(
        text,
        model,
        { kind: "metric" },
        dialect,
      );
      expect(
        evaluateExpression(written.tree!, written, valuesOfModel(model)),
      ).toEqual(
        evaluateExpression(original.tree!, original, valuesOfModel(model)),
      );
      expect(
        convertExpressionText(
          converted,
          model,
          { kind: "metric" },
          other,
          dialect,
        ),
      ).toEqual(
        // On the way back a function that named its token is written
        // with `.name`, so the text is not always the one that was given.
        dialect === "formula" ? original.formatted : expect.any(String),
      );
    },
  );

  it("writes a formula as methods of the list, and methods as a formula", () => {
    const convert = (text: string, to: "formula" | "fluent") =>
      convertExpressionText(
        text,
        model,
        { kind: "metric" },
        to === "fluent" ? "formula" : "fluent",
        to,
      );
    expect(
      convert(
        "MAX(FILTER(Queue, .wait > 100 AND NOT .urgent), .wait, -1)",
        "fluent",
      ),
    ).toBe("Queue.filter(.wait > 100 && !.urgent).max(.wait, -1)");
    expect(convert("REDUCE(Queue, MAX(acc, .wait), 0)", "fluent")).toBe(
      "Queue.reduce(max(acc, .wait), 0)",
    );
    expect(
      convert(
        "SUM(Queue, FILTER(Queue, .priority > 2).count * .wait)",
        "fluent",
      ),
    ).toBe("Queue.sum(Queue.filter(.priority > 2).count * .wait)");
    expect(convert("Queue.reduce(acc + .wait, rate)", "formula")).toBe(
      "REDUCE(Queue, acc + .wait, rate)",
    );
    expect(
      convert("Queue.filter(.urgent).reduce(acc + .wait, 0)", "formula"),
    ).toBe("REDUCE(FILTER(Queue, .urgent), acc + .wait, 0)");
    expect(convert("Queue.sum(", "formula")).toBeNull();
    // A receiver that is a `let` is parenthesized before its method.
    expect(convert("2 * SUM(let q = Queue in q, .wait) + 1", "fluent")).toBe(
      "2 * (let q = Queue in q).sum(.wait) + 1",
    );
  });

  it("gives a window with no end no horizon, and a condition on one instant none to wait for", () => {
    const horizonOf = (text: string) => {
      const { lowered } = constraint(text);
      return lowered?.kind === "constraint" ? lowered.program.horizon : "none";
    };
    expect(horizonOf("ALWAYS(rate < 500)")).toBeNull();
    expect(horizonOf("rate < 500")).toBe(0);
    expect(horizonOf("ALWAYS(EVENTUALLY(rate < 5, 0, 10), 0, 30)")).toBe(40);
  });
});

describe("a run", () => {
  const infected = [10, 200, 600, 300, 50, 0];
  const trace: ExpressionTrace = {
    times: [0, 10, 20, 30, 40, 50],
    valuesAt: (sample) => ({
      ...valuesOfModel(model),
      place: (name) => ({
        tokens: null,
        count: name === "Infected" ? infected[sample]! : 0,
      }),
    }),
  };
  const holds = (text: string, at = 0) => {
    const analysis = constraint(text);
    return evaluateExpression(analysis.tree!, analysis, { trace, at });
  };

  it("judges ALWAYS and EVENTUALLY over the run or a window of it", () => {
    expect(holds("ALWAYS(Infected.count < 700)")).toBe(true);
    expect(holds("ALWAYS(Infected.count < 500)")).toBe(false);
    expect(holds("ALWAYS(Infected.count < 500, 0, 10)")).toBe(true);
    expect(holds("ALWAYS(Infected.count < 500, 0, 10)", 1)).toBe(false);
    expect(holds("EVENTUALLY(Infected.count = 0)")).toBe(true);
    expect(holds("EVENTUALLY(Infected.count = 0, 0, 40)")).toBe(false);
    expect(
      holds(
        "ALWAYS(Infected.count > 500 => EVENTUALLY(Infected.count < 100, 0, 20))",
      ),
    ).toBe(true);
  });

  it("judges UNTIL by the first release", () => {
    expect(holds("UNTIL(Infected.count < 700, Infected.count = 0)")).toBe(true);
    expect(holds("UNTIL(Infected.count < 500, Infected.count = 0)")).toBe(
      false,
    );
    expect(
      holds("UNTIL(Infected.count < 700, Infected.count = 0, 0, 20)"),
    ).toBe(false);
  });

  it("cannot judge a run on one instant", () => {
    const analysis = constraint("ALWAYS(Infected.count < 700)");
    expect(
      evaluateExpression(analysis.tree!, analysis, valuesOfModel(model)),
    ).toBeNull();
  });

  it("reads a named condition again at each instant of a run", () => {
    expect(holds("let calm = Infected.count < 500 in ALWAYS(calm)")).toBe(
      false,
    );
    expect(holds("let limit = 700 in ALWAYS(Infected.count < limit)")).toBe(
      true,
    );
  });
});

describe("named values", () => {
  const text =
    "let total = Susceptible.count + Infected.count + Recovered.count in let share = Infected.count / total in ROUND(share * 100)";

  it("gives each let a line of its own, and its body the last", () => {
    expect(metric(text).formatted).toBe(
      "let total = Susceptible.count + Infected.count + Recovered.count in\nlet share = Infected.count / total in\nROUND(share * 100)",
    );
    expect(metric("MAX(let a = 1 in a + 1, 3)").formatted).toBe(
      "MAX(let a = 1 in a + 1, 3)",
    );
  });

  it("resolves a name to the let around it, before the names of the model", () => {
    const analysis = metric("let Infected = 5 in Infected + rate");
    expect(analysis.references.map((reference) => reference.target)).toEqual([
      "local",
      "parameter",
    ]);
    expect(valueOf("let Infected = 5 in Infected + rate")).toBe(6.5);
    expect(messages(metric("(let a = 1 in a) + a"))).toEqual([
      'No place, parameter or metric named "a".',
    ]);
  });

  it("says what is expected next while a let is being written", () => {
    const next = (written: string) => metric(written).diagnostics[0];
    expect(next("let")).toMatchObject({
      severity: "incomplete",
      message: "Expected a name for the value.",
    });
    expect(next("let total")).toMatchObject({ message: 'Expected "=".' });
    expect(next("let total =")).toMatchObject({ message: "Expected a value." });
    expect(next("let total = 1")).toMatchObject({
      severity: "incomplete",
      message: 'Expected "in", then the expression that uses the value.',
    });
    expect(next("let total = 1 in")).toMatchObject({
      message: "Expected a value.",
    });
    expect(next("let total = 1 in total")).toBeUndefined();
  });

  it("lowers the numbers a metric names to constants of its body, and writes named tokens into the loop that ends them", () => {
    const analysis = metric(text);
    const { lowered, tree } = analysis;
    if (lowered?.kind !== "metric") {
      throw new Error("The expression should lower");
    }
    expect(lowered.body).toBe(
      [
        'const total = ((state.places["Susceptible"].count + state.places["Infected"].count) + state.places["Recovered"].count);',
        'const share = (state.places["Infected"].count / total);',
        "return Math.round((share * 100));",
      ].join("\n"),
    );
    expect(lowerTypeScriptToHir(lowered.body, "metric").ok).toBe(true);
    expect(
      lowerTypeScriptToHir(`return ${lowered.expression};`, "metric").ok,
    ).toBe(true);
    expect(
      evaluateBindings(tree!, analysis, valuesOfModel(model)).map(
        ({ binding, value }) => [binding.name, value],
      ),
    ).toEqual([
      ["total", 1000],
      ["share", 0.01],
    ]);
    expect(
      bodyOf("let slow = FILTER(Queue, .wait > 10) in let n = slow.count in n"),
    ).toBe(
      [
        'const n = state.places["Queue"].tokens.reduce(($acc1, $token1) => (($token1.wait > 10) ? $acc1 + 1 : $acc1), 0);',
        "return n;",
      ].join("\n"),
    );
  });

  it("shows what a named list holds", () => {
    const analysis = metric(
      "let slow = FILTER(Queue, .wait > 10) in SUM(slow, .wait)",
    );
    expect(
      evaluateBindings(analysis.tree!, analysis, valuesOfModel(model)).map(
        ({ value }) => value,
      ),
    ).toMatchObject([{ count: 3 }]);
  });

  it("writes a named value out where a name cannot be a constant or is given twice", () => {
    expect(bodyOf("let state = 2 in state * 3")).toBe("return ((2) * 3);");
    expect(bodyOf("let a = 1 in let a = a + 1 in a")).toBe(
      "return (((1) + 1));",
    );
  });

  it("reads `acc` as the innermost binding of it, a let or a REDUCE", () => {
    expect(valueOf("let acc = 100 in REDUCE(Queue, acc + .wait, 0)")).toBe(75);
    expect(valueOf("REDUCE(Queue, let acc = 1 in acc + .wait, 0)")).toBe(22);
  });

  it("writes a named condition out in the atom of a constraint that reads it", () => {
    const atomsOf = (expression: string) => {
      const { lowered } = constraint(expression);
      return lowered?.kind === "constraint" ? lowered.program : null;
    };
    expect(
      atomsOf("let calm = Infected.count < 500 in IF(calm, 1, 0) > 0")?.atoms,
    ).toMatchObject([
      {
        condition: '((((state.places["Infected"].count < 500)) ? 1 : 0) > 0)',
      },
    ]);
    expect(
      atomsOf(
        "let calm = (let low = Infected.count < 500 in low) in ALWAYS(calm)",
      )?.formula,
    ).toEqual({
      kind: "always",
      window: null,
      operand: { kind: "atom", atom: 0 },
    });
  });

  it("writes a metric that names values out in the metric that reads it", () => {
    const reading = analyzeExpression(
      "Doubled + 1",
      {
        ...model,
        metrics: [
          { name: "Doubled", expression: "let twice = rate * 2 in twice" },
        ],
      },
      { kind: "metric" },
    );
    expect(reading.lowered).toMatchObject({
      body: "return (((parameters.rate * 2)) + 1);",
    });
  });

  it("keeps the lines of an expression in a metric's code", () => {
    const formatted = metric(text).formatted!;
    const code = writeMetricExpression(formatted, "return 1;", "return 0;");
    expect(code.split("\n")).toHaveLength(4);
    expect(readMetricExpression(code)).toEqual({
      text: formatted,
      dialect: "formula",
    });
    expect(writeMetricExpression("rate +", null, code)).toBe(
      "// expression: rate +\nreturn 1;",
    );
    expect(readMetricExpression("return 1;")).toBeNull();
  });
});

describe("a metric's code", () => {
  it.each(["\r\n", "\r", "\u2028", "\u2029"])(
    "keeps a text broken by %j in comments, one line each",
    (lineBreak) => {
      const code = writeMetricExpression(
        `1${lineBreak}return 999;`,
        "return 1;",
        "return 0;",
      );
      expect(code).toBe(
        "// expression: 1\n// expression: return 999;\nreturn 1;",
      );
      expect(readMetricExpression(code)?.text).toBe("1\nreturn 999;");
      expect(messages(metric(`"Waiting${lineBreak}room".count`))).toContain(
        'A quoted name needs a closing ".',
      );
    },
  );
});

describe("staleMetricCodes", () => {
  it("writes again the body of a metric whose dependency changed", () => {
    const metrics = [
      {
        id: "total",
        code: "// expression: Infected.count + Recovered.count\nreturn 0;",
      },
      {
        id: "share",
        code: "// expression: Infected.count / total\nreturn 0;",
      },
      { id: "handwritten", code: "return 1;" },
    ];
    const [total, share, ...rest] = staleMetricCodes(metrics, model);
    expect(rest).toEqual([]);
    expect(total).toEqual({
      id: "total",
      code: '// expression: Infected.count + Recovered.count\nreturn (state.places["Infected"].count + state.places["Recovered"].count);',
    });
    expect(share?.code).toContain(
      'return (state.places["Infected"].count / (state.places["Infected"].count + state.places["Recovered"].count));',
    );
    const fresh = metrics.map((entry) => ({
      ...entry,
      code:
        [total, share].find((update) => update?.id === entry.id)?.code ??
        entry.code,
    }));
    expect(staleMetricCodes(fresh, model)).toEqual([]);
  });
});

describe("the layout over lines", () => {
  const laidOut = (
    text: string,
    columns: number,
    dialect: ExpressionDialect = "formula",
  ) => {
    const { tree } = analyzeExpression(
      text,
      model,
      { kind: "constraint" },
      dialect,
    );
    return layoutExpression(tree!, dialect, columns);
  };
  const response =
    "ALWAYS(Infected.count > 300 => EVENTUALLY(Infected.count < 150, 0, 30))";

  it("leaves on one line what fits", () => {
    expect(laidOut(response, 80)).toBe(response);
  });

  it("gives a call that does not fit a line per argument, and what an implication leads to a step in", () => {
    expect(laidOut(response, 44)).toBe(
      [
        "ALWAYS(",
        "  Infected.count > 300 =>",
        "    EVENTUALLY(Infected.count < 150, 0, 30)",
        ")",
      ].join("\n"),
    );
    expect(laidOut(response, 30)).toBe(
      [
        "ALWAYS(",
        "  Infected.count > 300 =>",
        "    EVENTUALLY(",
        "      Infected.count < 150,",
        "      0,",
        "      30",
        "    )",
        ")",
      ].join("\n"),
    );
  });

  it("keeps a short operand on the line a call closes on", () => {
    expect(laidOut("SUM(FILTER(Queue, NOT .urgent), .wait) > 100", 30)).toBe(
      ["SUM(", "  FILTER(Queue, NOT .urgent),", "  .wait", ") > 100"].join(
        "\n",
      ),
    );
  });

  it("breaks a method after its opening parenthesis, with the list before it", () => {
    expect(
      laidOut("Queue.filter(!.urgent).sum(.wait * .priority)", 30, "fluent"),
    ).toBe(
      ["Queue.filter(!.urgent).sum(", "  .wait * .priority", ")"].join("\n"),
    );
  });

  it("reads back as the same expression", () => {
    for (const columns of [10, 24, 40]) {
      expect(constraint(laidOut(response, columns)).formatted).toBe(response);
    }
  });
});
