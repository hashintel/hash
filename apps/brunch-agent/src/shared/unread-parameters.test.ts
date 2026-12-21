import { expect, test } from "vitest";

import { unreadParametersOf } from "./unread-parameters.ts";

import type { NetStructure } from "@hashintel/brunch-agent";

type NetTransition = NetStructure["transitions"][number];

const transition = (
  name: string,
  code: Partial<Pick<NetTransition, "lambdaCode" | "transitionKernelCode">>,
): NetTransition => ({
  id: `id-${name}`,
  name,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "stochastic",
  lambdaCode: code.lambdaCode ?? "",
  transitionKernelCode: code.transitionKernelCode ?? "",
});

const parameter = (name: string): NetStructure["parameters"][number] => ({
  id: `id-${name}`,
  name,
  type: "real",
  defaultValue: "1",
});

const net = (overrides: Partial<NetStructure>): NetStructure => ({
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...overrides,
});

/** The parameters no code reads when each named parameter is declared and `lambdaCode` is the only code. */
const unreadWithLambda = (names: string[], lambdaCode: string) =>
  unreadParametersOf(
    net({
      parameters: names.map(parameter),
      transitions: [transition("Fire", { lambdaCode })],
    }),
  );

test("a parameter is read by dot access, optional access and either bracket quote", () => {
  expect(
    unreadWithLambda(
      ["dot", "optional", "double", "single", "unread"],
      `return parameters.dot + parameters?.optional + parameters["double"] + parameters['single'];`,
    ),
  ).toEqual(["unread"]);
});

test("a parameter is read by destructuring from `parameters`, with or without an alias", () => {
  expect(
    unreadWithLambda(
      ["rate", "capacity", "delay", "unread"],
      "const { rate, capacity: cap, delay = 2 } = parameters;\nreturn rate * cap * delay;",
    ),
  ).toEqual(["unread"]);
});

test("a rest pattern counts every parameter as read", () => {
  expect(
    unreadWithLambda(
      ["rate", "other"],
      "const { ...all } = parameters; return all.rate;",
    ),
  ).toEqual([]);
});

test("a name that prefixes another is not read by the longer one", () => {
  expect(
    unreadWithLambda(["rate", "rate_max"], "return parameters.rate_max;"),
  ).toEqual(["rate"]);
  expect(
    unreadWithLambda(["rate", "rate_max"], 'return parameters["rate_max"];'),
  ).toEqual(["rate"]);
});

test("a name only in a comment is not a read", () => {
  expect(
    unreadWithLambda(
      ["rate", "delay"],
      "// parameters.rate\n/* parameters.delay */ return 1;",
    ),
  ).toEqual(["rate", "delay"]);
});

test("a parameter read only in a metric, an equation, a kernel or a scenario is read", () => {
  const unread = unreadParametersOf(
    net({
      parameters: ["metric", "equation", "kernel", "scenario", "unread"].map(
        parameter,
      ),
      transitions: [
        transition("Ship", {
          transitionKernelCode: "return { Out: [{ x: parameters.kernel }] };",
        }),
      ],
      differentialEquations: [
        {
          id: "d1",
          name: "decay",
          colorId: null,
          code: "return { x: -parameters.equation };",
          arity: 1,
        },
      ],
      metrics: [
        {
          id: "m1",
          name: "throughput",
          code: "return state.places.Done.count / parameters.metric;",
        },
      ],
      scenarios: [
        {
          id: "s1",
          name: "baseline",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: {
            type: "per_place",
            content: { p1: "parameters.scenario * 2" },
          },
        },
      ],
    }),
  );
  expect(unread).toEqual(["unread"]);
});

test("a component's code and an instance's values read no root parameter", () => {
  expect(
    unreadParametersOf(
      net({
        parameters: [parameter("rate"), parameter("capacity")],
        components: [
          {
            id: "c1",
            name: "Desk",
            places: [],
            types: [],
            differentialEquations: [],
            parameters: [parameter("rate")],
            transitions: [
              transition("Serve", { lambdaCode: "return parameters.rate;" }),
            ],
          },
        ],
        componentInstances: [
          {
            id: "i1",
            name: "Desk 1",
            component: { id: "c1" },
            parameterValues: { "id-rate": "parameters.capacity * 2" },
          },
        ],
      }),
    ),
  ).toEqual(["rate", "capacity"]);
});

test("a read-back missing a code field reads as having none", () => {
  const { lambdaCode: _omitted, ...withoutLambda } = transition("Fire", {
    transitionKernelCode: "return { Out: [{ x: parameters.rate }] };",
  });
  expect(
    unreadParametersOf(
      net({
        parameters: [parameter("rate"), parameter("unread")],
        transitions: [withoutLambda as NetTransition],
      }),
    ),
  ).toEqual(["unread"]);
});

test("an empty destructured key or trailing comma reads no parameter", () => {
  expect(
    unreadParametersOf(
      net({
        parameters: [parameter("")],
        transitions: [
          transition("Fire", {
            lambdaCode: "const { rate, } = parameters; return rate;",
          }),
        ],
      }),
    ),
  ).toEqual([""]);
});

test("a fully wired net has no unread parameter", () => {
  expect(
    unreadParametersOf(
      net({
        parameters: [parameter("rate")],
        transitions: [
          transition("Fire", { lambdaCode: "return parameters.rate;" }),
        ],
      }),
    ),
  ).toEqual([]);
});

test("a read-back whose collections are not lists, or hold non-objects, does not throw", () => {
  const malformed = {
    places: [],
    types: [],
    parameters: [null, parameter("rate"), "stray", parameter("unread")],
    transitions: { Fire: "return parameters.rate;" },
    differentialEquations: [null],
    metrics: "return parameters.unread;",
    scenarios: [null],
    componentInstances: [42],
  } as unknown as NetStructure;
  expect(unreadParametersOf(malformed)).toEqual(["rate", "unread"]);
});

test("a member named `parameters` on another object is not a read", () => {
  expect(
    unreadWithLambda(
      ["rate", "limit"],
      'return input.parameters.rate > scenario.parameters["limit"];',
    ),
  ).toEqual(["rate", "limit"]);
});

test("a name declared twice is listed once", () => {
  expect(
    unreadParametersOf(net({ parameters: [parameter("x"), parameter("x")] })),
  ).toEqual(["x"]);
});

test("an unclosed block comment hides the rest of its own string, in linear time", () => {
  const start = performance.now();
  expect(
    unreadWithLambda(
      ["rate"],
      `${"/* ".repeat(300_000)}return parameters.rate;`,
    ),
  ).toEqual(["rate"]);
  expect(performance.now() - start).toBeLessThan(1_000);
});

test("spreading from `parameters` reads the spread parameter", () => {
  expect(unreadWithLambda(["items"], "return [...parameters.items];")).toEqual(
    [],
  );
});

test("a parameter whose name is not a string is not listed", () => {
  const malformed = net({
    parameters: [
      parameter("rate"),
      {
        ...parameter("x"),
        name: 3,
      } as unknown as NetStructure["parameters"][number],
    ],
  });
  expect(unreadParametersOf(malformed)).toEqual(["rate"]);
});

test("deeply nested scenario state is scanned in linear time without overflowing the stack", () => {
  const wrapped = (depth: number, inner: unknown): unknown =>
    Array.from({ length: depth }).reduce<unknown>((value) => [value], inner);
  const malformed = {
    ...net({
      parameters: [parameter("rate"), parameter("unread")],
    }),
    scenarios: [
      {
        initialState: [
          wrapped(
            200,
            Array.from({ length: 1_000_000 }, () => "0"),
          ),
          wrapped(200_000, "return parameters.rate;"),
        ],
      },
    ],
  } as unknown as NetStructure;
  const start = performance.now();
  expect(unreadParametersOf(malformed)).toEqual(["unread"]);
  expect(performance.now() - start).toBeLessThan(1_000);
});

test("counts a parameter that a metric or a constraint reads in its expression", () => {
  expect(
    unreadParametersOf(
      net({
        parameters: [
          parameter("selling_price"),
          parameter("limit"),
          parameter("price"),
        ],
        metrics: [
          {
            id: "metric-revenue",
            name: "Revenue",
            expression: "SUM(Sold, .price) * selling_price",
          },
        ],
        constraints: [
          {
            id: "constraint-queue",
            name: "ShortQueue",
            expression: "Queue <= limit",
          },
        ],
      }),
    ),
  ).toEqual(["price"]);
});
