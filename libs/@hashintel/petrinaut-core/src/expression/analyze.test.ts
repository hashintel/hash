import { describe, expect, it } from "vitest";

import { lowerAndCheck } from "../hir/compile";
import { lowerTypeScriptToHir } from "../hir/lower-typescript";
import { analyzeExpression, valuesOfModel } from "./analyze";
import { evaluateExpression } from "./evaluate";

import type { HirMetricContext } from "../hir/surface-context";
import type { ExpressionModel } from "./model";

const queue = [
  { wait: 4, priority: 1, urgent: false, kind: "walk-in" },
  { wait: 12, priority: 2, urgent: true, kind: "vip" },
  { wait: 30, priority: 2, urgent: false, kind: "walk-in" },
  { wait: 8, priority: 3, urgent: true, kind: 'it\'s "new"' },
  { wait: 21, priority: 1, urgent: false, kind: "walk-in" },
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
        { name: "kind", type: "text" },
      ],
      tokens: queue,
    },
    {
      name: "Served",
      attributes: [{ name: "wait", type: "number" }],
      tokens: [],
    },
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
const parameters = { rate: 1.5, open: true };
/** The value of each metric, as a body reads the metrics by their names. */
const metricValues = Object.fromEntries(
  model.metrics.map(({ name }) => [name, valuesOfModel(model).metric(name)]),
);

/** Runs the body an expression lowers to, as the simulator would. */
const run = (body: string): unknown => {
  // The body is the test's own output, run to check it means what the text does.
  // oxlint-disable-next-line typescript/no-implied-eval, no-new-func
  const metricFunction = new Function(
    "state",
    "parameters",
    "metrics",
    body,
  ) as (...args: unknown[]) => unknown;
  return metricFunction(state, parameters, metricValues);
};

describe("every stage in one call", () => {
  it("answers the tokens, the tree, the text formatted and what it lowers to", () => {
    const analysis = metric("rate*2");
    expect(analysis.tokens.map((token) => token.text)).toEqual([
      "rate",
      "*",
      "2",
    ]);
    expect(analysis.tree).toMatchObject({ kind: "binary", operator: "*" });
    expect(analysis.formatted).toBe("rate * 2");
    expect(analysis.type).toEqual({ type: "number", temporal: false });
    expect(analysis.lowered).toEqual({
      kind: "metric",
      body: "return (parameters.rate * 2);",
    });
  });

  it("computes by the precedence of the grammar", () => {
    expect(valueOf("1 + 2 * 3 ^ 2")).toBe(19);
    expect(valueOf("-2 ^ 2")).toBe(-4);
    expect(valueOf("2 ^ 3 ^ 2")).toBe(512);
  });

  it("reports what does not parse and what does not check in the order of the text, and lowers neither", () => {
    const analysis = metric("Populaton + * 2");
    expect(messages(analysis)).toEqual([
      'No place, parameter or metric named "Populaton".',
      'Expected a value, found "*".',
    ]);
    expect(analysis.formatted).toBeNull();
    expect(analysis.lowered).toBeNull();
    expect(metric("   ")).toMatchObject({ tree: null, lowered: null });
  });

  it("formats a text that checks and no other, which could come out as another text", () => {
    expect(constraint("not Queue<5").formatted).toBe("NOT Queue < 5");
    const negatedList = constraint("!Queue < 5");
    expect(messages(negatedList)).toEqual([
      "< takes a number, and this is a condition.",
      "NOT takes a condition, and this is a list of tokens.",
    ]);
    expect(negatedList).toMatchObject({
      tree: { kind: "binary", operator: "<" },
      formatted: null,
    });
  });

  it("reports a text too long to check, which no stage reads", () => {
    const nested = `${"(".repeat(3000)}rate${")".repeat(3000)}`;
    expect(metric(nested)).toMatchObject({
      tree: null,
      diagnostics: [
        {
          severity: "error",
          message: "This expression is too long to check.",
          from: 0,
          to: nested.length,
        },
      ],
      formatted: null,
      lowered: null,
    });
    expect(constraint(`${"NOT ".repeat(3000)}rate > 1`).lowered).toBeNull();
  });

  it.each([
    ["minus signs", (levels: number) => `${"-".repeat(levels)}rate`],
    ["powers", (levels: number) => `1${" ^ 1".repeat(levels)}`],
    [
      "parentheses",
      (levels: number) => `${"(".repeat(levels)}rate${")".repeat(levels)}`,
    ],
    [
      "calls",
      (levels: number) => `${"ABS(".repeat(levels)}rate${")".repeat(levels)}`,
    ],
  ])(
    "reads %s nested 32 levels, and refuses one level more",
    (_label, nested) => {
      const analysis = metric(nested(32));
      expect(analysis.diagnostics).toEqual([]);
      expect(analysis.lowered).not.toBeNull();
      expect(valueOf(nested(32))).not.toBeNull();
      const deeper = nested(33);
      expect(metric(deeper)).toMatchObject({
        tree: null,
        diagnostics: [
          {
            severity: "error",
            message: "This expression is nested too deeply to check.",
            from: 0,
            to: deeper.length,
          },
        ],
        formatted: null,
        lowered: null,
      });
    },
  );

  it.each([
    [
      "a sum",
      metric,
      `-${Array.from({ length: 125 }, () => "rate").join(" + ")}`,
    ],
    [
      "a conjunction",
      constraint,
      `NOT NOT NOT ${Array.from({ length: 62 }, () => "rate > 1").join(" AND ")}`,
    ],
    [
      "calls of IF, 31 levels deep",
      metric,
      `${"IF(TRUE, ".repeat(31)}rate - 1${", 0)".repeat(31)}${" + rate".repeat(15)}`,
    ],
  ])("reads %s of 250 tokens", (_label, analyze, text) => {
    const analysis = analyze(text);
    expect(analysis.tokens).toHaveLength(250);
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.lowered).not.toBeNull();
    expect(analyze(`${text} + rate`).diagnostics).toMatchObject([
      { message: "This expression is too long to check." },
    ]);
  });
});

describe("names", () => {
  it("lets a metric read metrics, each by its name where it lowers", () => {
    const share = metric('"Infected share" * 100');
    expect(share.diagnostics).toEqual([]);
    expect(share.lowered).toEqual({
      kind: "metric",
      body: 'return (metrics["Infected share"] * 100);',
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

  it("reads a chain of thousands of metrics in a call no deeper than for a short one", () => {
    const length = 5000;
    const chain: ExpressionModel = {
      places: [],
      parameters: [],
      metrics: Array.from({ length }, (_, index) => ({
        name: `M${index}`,
        expression: index === 0 ? "1" : `M${index - 1} + 1`,
      })),
    };
    const last = `M${length - 1}`;
    const analysis = analyzeExpression(last, chain, { kind: "metric" });
    expect(analysis.diagnostics).toEqual([]);
    expect(valuesOfModel(chain).metric(last)).toBe(length);
  });

  it("finds each name a long chain of metrics reads without looking through the model", () => {
    const length = 500;
    const metrics = Array.from({ length }, (_, index) => ({
      name: `M${index}`,
      expression:
        index === 0
          ? "1"
          : Array(20)
              .fill(`M${index - 1}`)
              .join(" + "),
    }));
    // Counts each time a metric is taken from the list, by whatever goes
    // through it.
    let taken = 0;
    const chain: ExpressionModel = {
      places: [],
      parameters: [],
      metrics: new Proxy(metrics, {
        get: (list, key, receiver) => {
          if (typeof key === "string" && /^\d+$/u.test(key)) {
            taken += 1;
          }
          return Reflect.get(list, key, receiver) as unknown;
        },
      }),
    };
    const analysis = analyzeExpression(`M${length - 1}`, chain, {
      kind: "metric",
    });
    expect(analysis.diagnostics).toEqual([]);
    // 10,000 reads of a name: a look through the list for each would take a
    // metric from it millions of times.
    expect(taken).toBeLessThan(10 * length);
  });

  it("checks a text that reads one metric without checking the metrics it does not read", () => {
    const crowd: ExpressionModel = {
      places: [],
      parameters: [],
      metrics: Array.from({ length: 30_000 }, (_, index) => ({
        name: `M${index}`,
        expression: "1",
      })),
    };
    const started = Date.now();
    const analysis = analyzeExpression("M7 + 1", crowd, { kind: "metric" });
    expect(analysis.diagnostics).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("gives no value to a text whose functions on lists, one inside another, take more work than the budget", () => {
    const crowded: ExpressionModel = {
      places: [
        {
          name: "Queue",
          attributes: [{ name: "wait", type: "number" }],
          tokens: Array.from({ length: 30 }, (_, wait) => ({ wait })),
        },
      ],
      parameters: [],
      metrics: [
        { name: "Light", expression: "SUM(Queue, .wait)" },
        {
          name: "Heavy",
          expression: Array.from({ length: 6 }).reduce<string>(
            (inner) => `SUM(Queue, .wait + ${inner})`,
            "1",
          ),
        },
        { name: "After", expression: "SUM(Queue, .wait)" },
      ],
    };
    const values = valuesOfModel(crowded);
    const started = Date.now();
    expect(values.metric("Light")).toBe(435);
    expect(
      analyzeExpression("Heavy", crowded, { kind: "metric" }).diagnostics,
    ).toEqual([]);
    expect(values.metric("Heavy")).toBeNull();
    // The metrics of one model share the budget, and it is spent.
    expect(values.metric("After")).toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
    // A text of its own has a budget of its own.
    const alone = analyzeExpression("SUM(Queue, .wait)", crowded, {
      kind: "metric",
    });
    expect(evaluateExpression(alone.tree!, alone, values)).toBe(435);
  });

  it("reads a metric written in TypeScript the same way, and none that does not check", () => {
    const { diagnostics, lowered } = metric("Handwritten + 1");
    expect(diagnostics).toEqual([]);
    expect(lowered).toMatchObject({
      kind: "metric",
      body: 'return (metrics["Handwritten"] + 1);',
    });
    expect(messages(metric("Broken + Broken"))).toEqual([
      '"Broken" does not check: it needs fixing first.',
    ]);
  });

  it("reads a metric whose text is blank as 0, the value its body returns", () => {
    const drafted: ExpressionModel = {
      places: [],
      parameters: [],
      metrics: [
        { name: "Blank", expression: "" },
        { name: "Spaces", expression: " \n " },
      ],
    };
    const analysis = analyzeExpression("Blank + Spaces + 1", drafted, {
      kind: "metric",
    });
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.lowered).toEqual({
      kind: "metric",
      body: 'return ((metrics["Blank"] + metrics["Spaces"]) + 1);',
    });
    const values = valuesOfModel(drafted);
    expect(values.metric("Blank")).toBe(0);
    expect(evaluateExpression(analysis.tree!, analysis, values)).toBe(1);
    expect(
      analyzeExpression("", drafted, { kind: "metric", self: "Blank" }),
      "the text of the metric itself has nothing in it",
    ).toMatchObject({ tree: null, lowered: null });
  });

  it("keeps what it computes of a model object: a change is a new model", () => {
    const before: ExpressionModel = {
      places: [{ name: "Queue", count: 1 }],
      parameters: [],
      metrics: [{ name: "Load", expression: "Queue * 2" }],
    };
    expect(valuesOfModel(before).metric("Load")).toBe(2);
    const after: ExpressionModel = {
      ...before,
      places: [{ name: "Queue", count: 5 }],
    };
    expect(valuesOfModel(after).metric("Load")).toBe(10);
    expect(valuesOfModel(before).metric("Load")).toBe(2);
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
  });

  it("reads SUM, AVERAGE, MIN and MAX over the tokens of a list where the next argument reads the token", () => {
    // Over the tokens of the list.
    expect(valueOf("MAX(Queue, .wait)")).toBe(30);
    // Of numbers: each list is its count.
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
      'return (0 + state.places["Queue"].count + state.places["Infected"].count);',
    );
    // The token read is the one of the function it is written in.
    expect(valueOf("SUM(Queue, SUM(Served, .wait))")).toBe(5);
    expect(valueOf("SUM(Queue, MAX(.wait, 20))")).toBe(111);
  });

  it("gives a list its count after a dot", () => {
    expect(valueOf("Queue.count")).toBe(5);
    expect(valueOf("Infected.count")).toBe(10);
    expect(valueOf("FILTER(Queue, .wait > 10).count")).toBe(3);
    expect(valueOf("FILTER(Queue, .urgent).count")).toBe(2);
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

  it("reads a place that holds no token as an empty list, where its tokens are not given one by one", () => {
    const counted: ExpressionModel = {
      places: [
        {
          name: "Queue",
          attributes: [{ name: "wait", type: "number" }],
          count: 0,
          tokens: null,
        },
        {
          name: "Lobby",
          attributes: [{ name: "wait", type: "number" }],
          count: 3,
          tokens: null,
        },
      ],
      parameters: [],
      metrics: [],
    };
    const counts = (text: string) => {
      const analysis = analyzeExpression(text, counted, { kind: "metric" });
      return evaluateExpression(
        analysis.tree!,
        analysis,
        valuesOfModel(counted),
      );
    };
    expect(counts("SUM(Queue, .wait)")).toBe(0);
    expect(counts("AVERAGE(Queue, .wait, 99)")).toBe(99);
    expect(counts("FILTER(Queue, .wait > 1).count")).toBe(0);
    expect(
      counts("SUM(Lobby, .wait)"),
      "three tokens, none of them given",
    ).toBeNull();
  });

  it("divides with RATIO, giving 0 or the last argument where the whole is 0", () => {
    expect(valueOf("RATIO(Infected.count, Population)")).toBe(0.01);
    expect(valueOf("RATIO(Infected.count, Recovered.count)")).toBe(0);
    expect(valueOf("RATIO(Infected.count, Recovered.count, -1)")).toBe(-1);
    expect(valueOf("Infected.count / Recovered.count")).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it("gives the fallback of RATIO for a whole of 0 before it reads the part, as its body does", () => {
    expect(bodyOf("RATIO(Handwritten, 0, 7)")).toBe(
      'const $value1 = 0; return ($value1 === 0 ? 7 : metrics["Handwritten"] / $value1);',
    );
    expect(
      valueOf("RATIO(Handwritten, 0, 7)"),
      "a metric written in TypeScript has no value outside a run",
    ).toBe(7);
    expect(valueOf("RATIO(Handwritten, Recovered.count)")).toBe(0);
    expect(valueOf("RATIO(Handwritten, Infected.count, 7)")).toBeNull();
    expect(valueOf("RATIO(Infected.count, Handwritten, 7)")).toBeNull();
  });

  it("reads the token of the function it is written in", () => {
    expect(
      valueOf("SUM(Queue, FILTER(Queue, .priority > 2).count * .wait)"),
    ).toBe(75);
  });

  it("has no value where the condition of FILTER is unknown for a token", () => {
    expect(
      valueOf("FILTER(Queue, .wait > Handwritten).count"),
      "a metric written in TypeScript has no value outside a run",
    ).toBeNull();
    expect(
      valueOf("SUM(FILTER(Queue, .wait > Handwritten), .wait)"),
    ).toBeNull();
    expect(valueOf("FILTER(Queue, .wait > rate).count")).toBe(5);
  });

  it("computes MIN and MAX over more tokens than a call takes arguments", () => {
    const crowd: ExpressionModel = {
      places: [
        {
          name: "Crowd",
          attributes: [{ name: "wait", type: "number" }],
          tokens: Array.from({ length: 200_000 }, (_token, index) => ({
            wait: index,
          })),
        },
      ],
      parameters: [],
      metrics: [],
    };
    const valueIn = (text: string) => {
      const analysis = analyzeExpression(text, crowd, { kind: "metric" });
      return evaluateExpression(analysis.tree!, analysis, valuesOfModel(crowd));
    };
    expect(valueIn("MAX(Crowd, .wait)")).toBe(199_999);
    expect(valueIn("MIN(Crowd, .wait)")).toBe(0);
    expect(valueIn("AVERAGE(Crowd, .wait)")).toBe(99_999.5);
  });
});

describe("a value that is unknown", () => {
  /** What a condition comes to on the values of the model. */
  const holds = (text: string) => {
    const analysis = constraint(text);
    return evaluateExpression(analysis.tree!, analysis, valuesOfModel(model));
  };

  it("is not needed beside the FALSE of an AND or the TRUE of an OR, as in the body the text lowers to", () => {
    expect(
      holds("Handwritten > 0"),
      "a metric written in TypeScript has no value outside a run",
    ).toBeNull();
    expect(holds("rate > 100 AND Handwritten > 0")).toBe(false);
    expect(holds("Handwritten > 0 AND rate > 100")).toBe(false);
    expect(holds("rate < 100 OR Handwritten > 0")).toBe(true);
    expect(holds("Handwritten > 0 OR rate < 100")).toBe(true);
    const text = "IF(FALSE AND Handwritten > 0, 1, 2)";
    expect(valueOf(text)).toBe(2);
    expect(run(bodyOf(text)!)).toBe(2);
  });

  it("gives the sum and the average of a zero below zero the same sign in a run and outside one", () => {
    for (const text of [
      "IF(1 / SUM(-Recovered) < 0, 1, 2)",
      "IF(1 / AVERAGE(-Recovered) < 0, 1, 2)",
    ]) {
      expect(valueOf(text), text).toBe(2);
      expect(run(bodyOf(text)!), text).toBe(2);
    }
  });

  it("is needed beside the value that settles neither", () => {
    expect(holds("rate < 100 AND Handwritten > 0")).toBeNull();
    expect(holds("rate > 100 OR Handwritten > 0")).toBeNull();
  });

  it("is not a missing operand: an AND or an OR that lacks a side has no value", () => {
    expect(holds("rate > 100 AND")).toBeNull();
    expect(holds("rate < 100 OR")).toBeNull();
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
    "SUM(Queue, RATIO(.wait, .priority - 1, .wait))",
    "AVERAGE(FILTER(Queue, RATIO(.wait, .priority) > 5), RATIO(rate, .wait))",
    "FILTER(Queue, .wait > AVERAGE(Queue, .wait)).count",
    "MAX(FILTER(Queue, .wait > MIN(FILTER(Queue, .urgent), .wait, .priority)), .wait)",
    "IF(open AND NOT Queue > 9, Population, FILTER(Queue, open).count)",
    "FILTER(Queue, .kind = 'walk-in').count",
    "SUM(FILTER(Queue, .kind <> 'walk-in' AND .wait > 10), .wait)",
    "SUM(Queue, IF('vip' = .kind, .wait, 0))",
    `FILTER(Queue, .kind = 'it''s "new"' OR 'a' = 'a').count`,
  ];

  /** The net the model stands for, as the metric surface is checked against it. */
  const context: HirMetricContext = {
    surface: "metric",
    parameters: [
      { name: "rate", type: "real" },
      { name: "open", type: "boolean" },
    ],
    places: model.places.map((place) => ({
      name: place.name,
      elements: (place.attributes ?? []).map((attribute) => ({
        name: attribute.name,
        type: ({ number: "real", boolean: "boolean", text: "string" } as const)[
          attribute.type
        ],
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
      'return state.places["Queue"].tokens.reduce(($acc, $token) => (($token.priority > 1) ? $acc + $token.wait : $acc), 0);',
    );
  });

  it("computes once what a function reads twice, in the loop whose token it reads or at the top of the body", () => {
    expect(bodyOf("RATIO(rate, Served.count)")).toBe(
      'const $value1 = state.places["Served"].count; return ($value1 === 0 ? 0 : parameters.rate / $value1);',
    );
    expect(bodyOf("SUM(Queue, RATIO(.wait, .priority))")).toBe(
      'return state.places["Queue"].tokens.reduce(($acc, $token) => { const $value1 = $token.priority; return $acc + ($value1 === 0 ? 0 : $token.wait / $value1); }, 0);',
    );
    expect(bodyOf("SUM(Queue, RATIO(.wait, rate))")).toBe(
      'const $value1 = parameters.rate; return state.places["Queue"].tokens.reduce(($acc, $token) => $acc + ($value1 === 0 ? 0 : $token.wait / $value1), 0);',
    );
    expect(bodyOf("AVERAGE(FILTER(Queue, .urgent), .wait)")).toBe(
      'const $value1 = state.places["Queue"].tokens.reduce(($acc, $token) => ($token.urgent ? $acc + 1 : $acc), 0); return ($value1 === 0 ? 0 : state.places["Queue"].tokens.reduce(($acc, $token) => ($token.urgent ? $acc + $token.wait : $acc), 0) / $value1);',
    );
  });

  it("computes a loop written inside another once, at the top of the body", () => {
    expect(bodyOf("FILTER(Queue, .wait > SUM(Served, .wait)).count")).toBe(
      'const $value1 = state.places["Served"].tokens.reduce(($acc, $token) => $acc + $token.wait, 0); return state.places["Queue"].tokens.reduce(($acc, $token) => (($token.wait > $value1) ? $acc + 1 : $acc), 0);',
    );
  });

  it.each([
    [
      "RATIO",
      (levels: number) =>
        `${"RATIO(Infected, ".repeat(levels)}Recovered + 1${")".repeat(levels)}`,
    ],
    [
      "a filter",
      (levels: number) =>
        `FILTER(Queue, .wait > ${"MAX(FILTER(Queue, .wait > ".repeat(levels)}.priority${"), .wait, .priority)".repeat(levels)}).count`,
    ],
  ])(
    "writes a body that grows with the text, not with each level of %s",
    (_label, nested) => {
      const [small, medium, large] = [2, 4, 6].map(
        (levels) => bodyOf(nested(levels))!.length,
      );
      expect(large! - medium!).toBeLessThan((medium! - small!) * 1.5);
      expect(bodyOf(nested(6))).toBe(bodyOf(nested(6)));
      expect(run(bodyOf(nested(3))!)).toBe(valueOf(nested(3)));
    },
  );

  it("lowers a constraint to its atoms and the formula over them", () => {
    const { lowered } = constraint(
      "ALWAYS[0, 50](Infected.count < 500 AND Population > 0) AND (NOT Infected.count > 100 OR EVENTUALLY[0, 200](MAX(Queue, .wait) = 0))",
    );
    if (lowered?.kind !== "constraint") {
      throw new Error("The expression should lower");
    }
    const { atoms, formula, horizon } = lowered.program;
    expect(atoms[0], "an atom holds these four and nothing else").toEqual({
      from: 14,
      to: 34,
      body: 'return (500 - state.places["Infected"].count);',
      holdsAtZero: false,
    });
    expect(atoms.slice(1, 3).map((atom) => atom.body)).toEqual([
      'return (metrics["Population"] - 0);',
      'return (state.places["Infected"].count - 100);',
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
      expect(lowerTypeScriptToHir(atom.body, "metric").ok).toBe(true);
    }
  });

  it("gives an atom the statements its margin needs, and each atom names of its own", () => {
    const { lowered } = constraint(
      "RATIO(Infected, Recovered) <= RATIO(rate, Served.count) AND RATIO(rate, Queue) > 0",
    );
    expect(
      lowered?.kind === "constraint" &&
        lowered.program.atoms.map((atom) => atom.body),
    ).toEqual([
      'const $value1 = state.places["Recovered"].count; const $value2 = state.places["Served"].count; return (($value2 === 0 ? 0 : parameters.rate / $value2) - ($value1 === 0 ? 0 : state.places["Infected"].count / $value1));',
      'const $value1 = state.places["Queue"].count; return (($value1 === 0 ? 0 : parameters.rate / $value1) - 0);',
    ]);
  });

  it("lowers a parameter that is true or false to an atom of margin 1 or -1", () => {
    const analysis = constraint("NOT open OR ALWAYS(open AND Queue < 9)");
    expect(analysis.diagnostics).toEqual([]);
    if (analysis.lowered?.kind !== "constraint") {
      throw new Error("The expression should lower");
    }
    const { atoms, formula } = analysis.lowered.program;
    expect(atoms).toEqual([
      {
        from: 4,
        to: 8,
        body: "return (parameters.open ? 1 : -1);",
        holdsAtZero: false,
      },
      {
        from: 19,
        to: 23,
        body: "return (parameters.open ? 1 : -1);",
        holdsAtZero: false,
      },
      {
        from: 28,
        to: 37,
        body: 'return (9 - state.places["Queue"].count);',
        holdsAtZero: false,
      },
    ]);
    expect(formula).toEqual({
      kind: "or",
      operands: [
        { kind: "not", operand: { kind: "atom", atom: 0 } },
        {
          kind: "always",
          window: null,
          operand: {
            kind: "and",
            operands: [
              { kind: "atom", atom: 1 },
              { kind: "atom", atom: 2 },
            ],
          },
        },
      ],
    });
    expect(run(atoms[0]!.body)).toBe(1);
    const instant = constraint("open AND Queue < 9");
    expect(
      evaluateExpression(instant.tree!, instant, valuesOfModel(model)),
    ).toBe(true);
  });

  it("gives two sides further apart than a number holds a margin that is not finite, with its sign", () => {
    const marginOf = (text: string) => {
      const { lowered } = constraint(text);
      return lowered?.kind === "constraint"
        ? lowered.program.atoms.map((atom) => run(atom.body))
        : null;
    };
    expect(marginOf("1e308 > -1e308")).toEqual([Number.POSITIVE_INFINITY]);
    expect(marginOf("1e308 < -1e308")).toEqual([Number.NEGATIVE_INFINITY]);
    expect(marginOf("1e308 = -1e308")).toEqual([Number.NEGATIVE_INFINITY]);
    expect(marginOf("1e308 <> -1e308")).toEqual([Number.POSITIVE_INFINITY]);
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
  it("is not judged on the values of one instant", () => {
    const analysis = constraint("ALWAYS(Infected.count < 700)");
    expect(
      evaluateExpression(analysis.tree!, analysis, valuesOfModel(model)),
    ).toBeNull();
  });

  it("is not judged where one instant settles the other side of an AND or an OR", () => {
    for (const text of [
      "rate > 100 AND ALWAYS(Infected.count < 700)",
      "ALWAYS(Infected.count < 700) OR rate < 100",
    ]) {
      const analysis = constraint(text);
      expect(analysis.diagnostics, text).toEqual([]);
      expect(
        evaluateExpression(analysis.tree!, analysis, valuesOfModel(model)),
        text,
      ).toBeNull();
    }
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

describe("a text", () => {
  it("is compared with the attribute of each token", () => {
    expect(valueOf("FILTER(Queue, .kind = 'walk-in')")).toBe(3);
    expect(valueOf("SUM(FILTER(Queue, .kind <> 'walk-in'), .wait)")).toBe(20);
    expect(valueOf("SUM(Queue, IF(.kind = 'vip', .wait, 0))")).toBe(12);
    expect(valueOf("FILTER(Queue, .kind = 'Walk-in')")).toBe(0);
  });

  it("lowers to a string of the body, whatever it holds", () => {
    expect(bodyOf("FILTER(Queue, .kind = 'walk-in').count")).toBe(
      'return state.places["Queue"].tokens.reduce(($acc, $token) => (($token.kind === "walk-in") ? $acc + 1 : $acc), 0);',
    );
    expect(bodyOf(`FILTER(Queue, .kind <> 'a "b" \\').count`)).toContain(
      String.raw`($token.kind !== "a \"b\" \\")`,
    );
  });

  it("is written back between its quotes, as it was typed", () => {
    expect(metric("filter(Queue,.kind='Walk  in')").formatted).toBe(
      "FILTER(Queue, .kind = 'Walk  in')",
    );
    expect(metric("FILTER(Queue, .kind='it''s')").formatted).toBe(
      "FILTER(Queue, .kind = 'it''s')",
    );
    expect(valueOf(`FILTER(Queue, .kind = 'it''s "new"')`)).toBe(1);
  });

  it("has no value where it is compared with nothing it can be", () => {
    expect(valueOf("FILTER(Queue, .kind = 3)")).toBeNull();
    expect(valueOf("SUM(Queue, .kind)")).toBeNull();
  });

  it("compared with a text in a constraint is an atom of margin 1 or -1", () => {
    const { lowered } = constraint("'open' = 'open' AND NOT 'a' <> 'a'");
    expect(lowered).toMatchObject({
      kind: "constraint",
      program: {
        atoms: [
          {
            body: 'return (("open" === "open") ? 1 : -1);',
            holdsAtZero: false,
          },
          { body: 'return (("a" !== "a") ? 1 : -1);', holdsAtZero: false },
        ],
      },
    });
    const { lowered: counted } = constraint(
      "FILTER(Queue, .kind = 'vip') <= 3",
    );
    expect(
      counted?.kind === "constraint" ? counted.program.atoms : [],
    ).toMatchObject([
      {
        body: 'return (3 - state.places["Queue"].tokens.reduce(($acc, $token) => (($token.kind === "vip") ? $acc + 1 : $acc), 0));',
        holdsAtZero: true,
      },
    ]);
  });
});

describe("a name in quotes", () => {
  it.each(["\r\n", "\r", "\u2028", "\u2029"])(
    "ends at a line broken by %j",
    (lineBreak) => {
      expect(messages(metric(`"Waiting${lineBreak}room".count`))).toContain(
        'A quoted name needs a closing ".',
      );
    },
  );
});
