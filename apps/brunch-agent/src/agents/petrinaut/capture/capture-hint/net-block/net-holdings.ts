import type { NetStructure } from "@hashintel/brunch-agent";

type Net = NetStructure | NonNullable<NetStructure["components"]>[number];

/** How many of each kind of element a net holds, components included. */
export interface NetLayers {
  readonly places: number;
  readonly transitions: number;
  readonly types: number;
  readonly equations: number;
  readonly parameters: number;
  readonly metrics: number;
  readonly scenarios: number;
  /** Scenarios whose initial state sets any token. */
  readonly initialStates: number;
}

/** What the net holds that the hint compares the Ledger with. */
export interface NetHoldings {
  readonly layers: NetLayers;
  /** Every number in a parameter, guard, kernel, rate, equation, metric, capacity or initial state. */
  readonly numbers: readonly number[];
  /** Element ids, components' elements included. */
  readonly ids: ReadonlySet<string>;
  /** Element names, and parameters' variable names, as words. */
  readonly names: readonly string[];
}

const commentPattern = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const literalPattern =
  /(?<![\w.$])(?:\d[\d_]*(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?![\w.])/gi;
const productPattern =
  /(?<![\w.$])(\d[\d_]*(?:\.\d+)?)\s*([*/])\s*(\d[\d_]*(?:\.\d+)?)(?![\w.])/g;

/**
 * The numeric literals in code or an expression, comments left out, and the
 * product or quotient of any two written side by side (`30 * 60`).
 */
export const numbersInCode = (code: string): number[] => {
  const bare = code.replace(commentPattern, " ");
  const literals = [...bare.matchAll(literalPattern)].map((match) =>
    Number(match[0].replaceAll("_", "")),
  );
  const combined = [...bare.matchAll(productPattern)].map(
    ([, left = "", operator, right = ""]) => {
      const [a, b] = [left, right].map((side) =>
        Number(side.replaceAll("_", "")),
      ) as [number, number];
      return operator === "*" ? a * b : a / b;
    },
  );
  return [...literals, ...combined].filter(Number.isFinite);
};

/** Numbers anywhere in a JSON value: numbers themselves, and literals in its strings. */
const numbersInValue = (value: unknown): number[] => {
  if (typeof value === "number") return [value];
  if (typeof value === "string") return numbersInCode(value);
  if (Array.isArray(value)) return value.flatMap(numbersInValue);
  if (typeof value === "object" && value !== null)
    return Object.values(value).flatMap(numbersInValue);
  return [];
};

const setsTokens = (value: unknown): boolean =>
  numbersInValue(value).some((number) => number !== 0);

const nets = (net: NetStructure): Net[] => [net, ...(net.components ?? [])];

/** Split a camelCase or snake_case identifier into words. */
const identifierWords = (identifier: string): string =>
  identifier
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();

/** What the net holds, its components included. */
export const readNetHoldings = (net: NetStructure): NetHoldings => {
  const all = nets(net);
  const scenarios = net.scenarios ?? [];
  const metrics = net.metrics ?? [];
  const places = all.flatMap((part) => part.places);
  const transitions = all.flatMap((part) => part.transitions);
  const types = all.flatMap((part) => part.types);
  const equations = all.flatMap((part) => part.differentialEquations);
  const parameters = all.flatMap((part) => part.parameters);
  const instances = all.flatMap((part) => part.componentInstances ?? []);
  const items = [
    ...places,
    ...transitions,
    ...types,
    ...equations,
    ...parameters,
    ...instances,
    ...metrics,
    ...scenarios,
  ];
  const codes = [
    ...parameters.map(({ defaultValue }) => defaultValue),
    ...transitions.flatMap(({ lambdaCode, transitionKernelCode }) => [
      lambdaCode,
      transitionKernelCode,
    ]),
    ...equations.map(({ code }) => code),
    ...metrics.map(({ code }) => code),
  ];
  const numbers = [
    ...codes.flatMap(numbersInCode),
    ...places.flatMap(({ capacity }) =>
      typeof capacity === "number" ? [capacity] : [],
    ),
    ...instances.flatMap(({ parameterValues }) =>
      numbersInValue(parameterValues),
    ),
    ...scenarios.flatMap((scenario) => [
      ...scenario.scenarioParameters.map(({ default: value }) => value),
      ...numbersInValue(scenario.parameterOverrides),
      ...numbersInValue(scenario.initialState.content),
    ]),
  ];
  return {
    layers: {
      places: places.length,
      transitions: transitions.length,
      types: types.length,
      equations: equations.length,
      parameters: parameters.length,
      metrics: metrics.length,
      scenarios: scenarios.length,
      initialStates: scenarios.filter(({ initialState }) =>
        setsTokens(initialState.content),
      ).length,
    },
    numbers,
    ids: new Set(items.map(({ id }) => id)),
    names: [
      ...items.map(({ name }) => name),
      ...parameters.map(({ variableName }) => variableName),
    ].map(identifierWords),
  };
};
/** Within half a percent, so a rounded conversion (0.0167 for 1/60) still matches. */
const near = (left: number, right: number): boolean =>
  left === right ||
  Math.abs(left - right) <= 0.005 * Math.max(Math.abs(left), Math.abs(right));

/** Whether the net holds any of `candidates`. */
export const holdsAny = (
  holdings: NetHoldings,
  candidates: readonly number[],
): boolean =>
  candidates.some((candidate) =>
    holdings.numbers.some((number) => near(number, candidate)),
  );
