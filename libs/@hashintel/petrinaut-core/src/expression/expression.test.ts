import { describe, expect, it } from "vitest";

import { lowerAndCheck } from "../hir/compile";
import {
  lowerStateConstraintToHir,
  lowerTypeScriptToHir,
} from "../hir/lower-typescript";
import {
  analyzeExpression,
  evaluateExpression,
  readMetricExpression,
  staleMetricCodes,
  valuesOfModel,
  writeMetricExpression,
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
        'not always [0,50] (infected.count<500 and "Waiting room".count<=10) or true',
      ).formatted,
    ).toBe(
      'NOT ALWAYS[0, 50](infected.count < 500 AND "Waiting room".count <= 10) OR TRUE',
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
    expect(valueOf("Infected + 1")).toBe(11);
    expect(valueOf("-Queue")).toBe(-5);
    expect(valueOf("RATIO(Infected, Susceptible + Infected)")).toBe(0.01);
    expect(valueOf("IF(Queue > Served, Queue, Served)")).toBe(5);
    expect(valueOf("ABS(Served - Queue)")).toBe(5);
    expect(valueOf("FILTER(Queue, .urgent) * 10")).toBe(20);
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

  it("gives 0, or the last argument, where there is nothing to compute from", () => {
    expect(valueOf("Served.count")).toBe(0);
    expect(valueOf("SUM(Served, .wait)")).toBe(0);
    expect(valueOf("AVERAGE(Served, .wait)")).toBe(0);
    expect(valueOf("AVERAGE(Served, .wait, -1)")).toBe(-1);
    expect(valueOf("MIN(FILTER(Queue, .wait > 100), .wait, 99)")).toBe(99);
  });

  it("divides with RATIO, giving 0 or the last argument where the whole is 0", () => {
    expect(valueOf("RATIO(Infected.count, Population)")).toBe(0.01);
    expect(valueOf("RATIO(Infected.count, Recovered.count)")).toBe(0);
    expect(valueOf("RATIO(Infected.count, Recovered.count, -1)")).toBe(-1);
    expect(valueOf("Infected.count / Recovered.count")).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it("reads the token of the function it is written in", () => {
    expect(
      valueOf("SUM(Queue, FILTER(Queue, .priority > 2).count * .wait)"),
    ).toBe(75);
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
    "RATIO(Infected.count, Population)",
    "RATIO(Infected.count, Recovered.count, -1)",
    "- -rate",
    "(-2) ^ 2 - -(-1)",
    "SUM(Queue, FILTER(Queue, .priority > 2).count * .wait)",
    "MAX(FILTER(Queue, .priority > 1), .wait) - AVERAGE(FILTER(Queue, .priority > 1), .wait)",
  ];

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

  it.each(formulas)(
    "lowers %s to a body the metric surface accepts and that gives the value the text has",
    (text) => {
      const analysis = metric(text);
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
    expect(bodyOf("RATIO(rate, Served.count)")).toBe(
      'return (state.places["Served"].count === 0 ? 0 : parameters.rate / state.places["Served"].count);',
    );
  });

  it("lowers a constraint to its atoms and the formula over them", () => {
    const { lowered } = constraint(
      "ALWAYS[0, 50](Infected.count < 500 AND Population > 0) AND (NOT Infected.count > 100 OR EVENTUALLY[0, 200](MAX(Queue, .wait) = 0))",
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
          kind: "or",
          operands: [
            { kind: "not", operand: { kind: "atom", atom: 2 } },
            {
              kind: "eventually",
              window: { from: 0, to: 200 },
              operand: { kind: "atom", atom: 3 },
            },
          ],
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

  it("gives a window with no end no horizon, and a condition on one instant none to wait for", () => {
    const horizonOf = (text: string) => {
      const { lowered } = constraint(text);
      return lowered?.kind === "constraint" ? lowered.program.horizon : "none";
    };
    expect(horizonOf("ALWAYS(rate < 500)")).toBeNull();
    expect(horizonOf("rate < 500")).toBe(0);
    expect(horizonOf("ALWAYS[0, 30](EVENTUALLY[0, 10](rate < 5))")).toBe(40);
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
    expect(holds("ALWAYS[0, 10](Infected.count < 500)")).toBe(true);
    expect(holds("ALWAYS[0, 10](Infected.count < 500)", 1)).toBe(false);
    expect(holds("EVENTUALLY(Infected.count = 0)")).toBe(true);
    expect(holds("EVENTUALLY[0, 40](Infected.count = 0)")).toBe(false);
    expect(
      holds(
        "ALWAYS(NOT Infected.count > 500 OR EVENTUALLY[0, 20](Infected.count < 100))",
      ),
    ).toBe(true);
  });

  it("cannot judge a run on one instant", () => {
    const analysis = constraint("ALWAYS(Infected.count < 700)");
    expect(
      evaluateExpression(analysis.tree!, analysis, valuesOfModel(model)),
    ).toBeNull();
  });
});

describe("what a later stage adds", () => {
  it("is not read yet: the functions are unknown, and the rest does not parse", () => {
    for (const name of ["UNTIL", "REDUCE", "MEDIAN", "PERCENTILE"]) {
      expect(messages(constraint(`${name}(rate > 1)`))).toContain(
        `No function named ${name}.`,
      );
    }
    for (const text of [
      "rate > 1 => rate > 0",
      "AND(rate > 1, rate > 2)",
      "let double = rate * 2 in double > 1",
    ]) {
      const { diagnostics, lowered } = constraint(text);
      expect(diagnostics).toContainEqual(
        expect.objectContaining({ severity: "error" }),
      );
      expect(lowered).toBeNull();
    }
  });
});

describe("a metric's code", () => {
  it("keeps the expression in a comment above the body, and the body where the text does not check", () => {
    const code = writeMetricExpression("rate * 2", "return 1;", "return 0;");
    expect(code).toBe("// expression: rate * 2\nreturn 1;");
    expect(readMetricExpression(code)).toBe("rate * 2");
    expect(writeMetricExpression("rate +", null, code)).toBe(
      "// expression: rate +\nreturn 1;",
    );
    expect(readMetricExpression("return 1;")).toBeNull();
  });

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
      expect(readMetricExpression(code)).toBe("1\nreturn 999;");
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
        id: "metric-total",
        name: "total",
        code: "// expression: Infected.count + Recovered.count\nreturn 0;",
      },
      {
        id: "metric-share",
        name: "share",
        code: "// expression: Infected.count / total\nreturn 0;",
      },
      { id: "metric-handwritten", name: "handwritten", code: "return 1;" },
    ];
    const [total, share, ...rest] = staleMetricCodes(metrics, model);
    expect(rest).toEqual([]);
    expect(total).toEqual({
      id: "metric-total",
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
