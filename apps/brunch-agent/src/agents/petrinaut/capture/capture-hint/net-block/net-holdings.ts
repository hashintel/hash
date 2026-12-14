import {
  mayRead,
  namesReadFrom,
  type NamesRead,
  readsState,
  withoutComments,
} from "./net-holdings/code-reads.ts";

import type { NetStructure } from "@hashintel/brunch-agent";

type Net = NetStructure | NonNullable<NetStructure["components"]>[number];
type Scenario = NonNullable<NetStructure["scenarios"]>[number];

/** How many of each kind of element a net holds, components included. */
export interface NetLayers {
  readonly places: number;
  readonly transitions: number;
  readonly types: number;
  readonly equations: number;
  readonly parameters: number;
  /** Parameters that behaviour reads. */
  readonly readParameters: number;
  readonly metrics: number;
  readonly scenarios: number;
  /** Scenarios whose initial state sets any token. */
  readonly initialStates: number;
}

/** A parameter nothing reads, or a metric that reads no state. */
export interface IdleElement {
  readonly kind: "parameter" | "metric";
  /** A parameter's variable name, a scenario parameter's identifier or a metric's name. */
  readonly name: string;
}

/** A number that sits only where nothing reads it. */
export interface IdleNumber {
  readonly number: number;
  readonly in: IdleElement;
}

/** What the net holds that the hint compares the Ledger with. */
export interface NetHoldings {
  readonly layers: NetLayers;
  /**
   * Every number behaviour reads: written in a guard, rate, kernel,
   * equation, capacity, initial state, component instance or a metric that
   * reads state, or the value of a parameter one of those reads. Each once,
   * in ascending order.
   */
  readonly numbers: readonly number[];
  /**
   * Numbers in parameters nothing reads and in metrics that read no state,
   * each number in each element once, in the order they are written.
   */
  readonly idleNumbers: readonly IdleNumber[];
  /** Variable names of parameters nothing reads, components' included. */
  readonly idleParameters: readonly string[];
  /** Names of metrics whose code reads no state. */
  readonly idleMetrics: readonly string[];
  /** Element ids, components' elements included. */
  readonly ids: ReadonlySet<string>;
  /** Element names, and parameters' variable names, as words. */
  readonly names: readonly string[];
}

const literalPattern =
  /(?<![\w.$])(?:\d[\d_]*(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?![\w.])/gi;
const productPattern =
  /(?<![\w.$])(\d[\d_]*(?:\.\d+)?)\s*([*/])\s*(\d[\d_]*(?:\.\d+)?)(?![\w.])/g;

/**
 * The numeric literals in code or an expression, comments left out, and the
 * product or quotient of any two written side by side (`30 * 60`).
 */
export const numbersInCode = (code: string): number[] => {
  const bare = withoutComments(code);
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

/** The strings anywhere in a JSON value, where expressions are written. */
const stringsInValue = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsInValue);
  if (typeof value === "object" && value !== null)
    return Object.values(value).flatMap(stringsInValue);
  return [];
};

/**
 * Whether an initial state may set a token: a number other than zero, a
 * coloured place's row, or an expression that reads a parameter.
 */
const setsTokens = (value: unknown): boolean =>
  numbersInValue(value).some((number) => number !== 0) ||
  (typeof value === "object" &&
    value !== null &&
    Object.values(value).some(
      (entry) => Array.isArray(entry) && entry.length > 0,
    )) ||
  stringsInValue(value).some((code) =>
    (["parameters", "scenario"] as const).some((object) => {
      const read = namesReadFrom({ code, object });
      return read.whole || read.names.size > 0;
    }),
  );

/**
 * The initial state's tokens and expressions. An ad-hoc state's parameter
 * entries and variables are left out: the scenario's overrides and
 * parameters are derived from them.
 */
const initialContent = ({ initialState }: Scenario): unknown =>
  initialState.type === "adhoc"
    ? initialState.content.places
    : initialState.content;

/** Split a camelCase or snake_case identifier into words. */
const identifierWords = (identifier: string): string =>
  identifier
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();

const readFrom = (
  codes: readonly string[],
  object: "parameters" | "scenario",
): NamesRead => {
  const reads = codes.map((code) => namesReadFrom({ code, object }));
  return {
    names: new Set(reads.flatMap(({ names }) => [...names])),
    whole: reads.some(({ whole }) => whole),
  };
};

/** The code of a net or component's transitions and equations. */
const behaviourCode = (part: Net): string[] => [
  ...part.transitions.flatMap(({ lambdaCode, transitionKernelCode }) => [
    lambdaCode,
    transitionKernelCode,
  ]),
  ...part.differentialEquations.map(({ code }) => code),
  ...(part.componentInstances ?? []).flatMap(({ parameterValues }) =>
    Object.values(parameterValues),
  ),
];

/** How large a net is, as the hint's limits count it. */
export interface NetSize {
  /**
   * Places, transitions, types, equations, parameters, component instances,
   * metrics and scenarios, components' included.
   */
  readonly elements: number;
  /**
   * The length of all its strings, with each other value counted as one;
   * counted only until it passes the bound {@link measureNet} is given.
   */
  readonly chars: number;
  readonly scenarios: number;
}

const lengthOf = (items: unknown): number =>
  Array.isArray(items) ? items.length : 0;

/**
 * The net's size. Its text is counted in one pass that keeps its own stack
 * and stops once past `charsUpTo`, so the work stays within that bound
 * however large the net is.
 */
export const measureNet = (
  net: NetStructure,
  { charsUpTo }: { readonly charsUpTo: number },
): NetSize => {
  const parts: unknown[] = [net, ...(net.components ?? [])];
  const elements = parts.reduce<number>((sum, part) => {
    if (typeof part !== "object" || part === null) return sum;
    const fields = part as Record<string, unknown>;
    return (
      sum +
      lengthOf(fields.places) +
      lengthOf(fields.transitions) +
      lengthOf(fields.types) +
      lengthOf(fields.differentialEquations) +
      lengthOf(fields.parameters) +
      lengthOf(fields.componentInstances)
    );
  }, 0);
  let chars = 0;
  const pending: { readonly items: readonly unknown[]; at: number }[] = [
    { items: [net], at: 0 },
  ];
  while (chars <= charsUpTo) {
    const top = pending.at(-1);
    if (top === undefined) break;
    if (top.at >= top.items.length) {
      pending.pop();
      continue;
    }
    const value = top.items[top.at];
    top.at++;
    if (typeof value === "string") chars += value.length;
    else if (typeof value === "object" && value !== null)
      pending.push({
        items: Array.isArray(value) ? value : Object.values(value),
        at: 0,
      });
    else chars += 1;
  }
  return {
    elements: elements + lengthOf(net.metrics) + lengthOf(net.scenarios),
    chars,
    scenarios: lengthOf(net.scenarios),
  };
};

/**
 * What the net holds, its components included. Behaviour is transition,
 * equation and component-instance code, capacities, initial states and the
 * code of metrics that read state; a parameter counts as read when that
 * code names it, or uses the parameters whole. A parameter override sets a value but reads nothing.
 */
export const readNetHoldings = (net: NetStructure): NetHoldings => {
  const parts: Net[] = [net, ...(net.components ?? [])];
  const scenarios = net.scenarios ?? [];
  const metrics = net.metrics ?? [];
  const stateMetrics = metrics.filter(({ code }) => readsState(code));
  const idleMetrics = metrics.filter(({ code }) => !readsState(code));
  const places = parts.flatMap((part) => part.places);
  const transitions = parts.flatMap((part) => part.transitions);
  const types = parts.flatMap((part) => part.types);
  const equations = parts.flatMap((part) => part.differentialEquations);
  const parameters = parts.flatMap((part) => part.parameters);
  const instances = parts.flatMap((part) => part.componentInstances ?? []);

  // The root's parameters are read also by initial states and metrics;
  // a component's only by its own code.
  const rootCode = [
    ...behaviourCode(net),
    ...scenarios.flatMap((scenario) =>
      stringsInValue(initialContent(scenario)),
    ),
    ...stateMetrics.map(({ code }) => code),
  ];
  const readParameters = new Set(
    parts.flatMap((part) => {
      const read = readFrom(
        part === net ? rootCode : behaviourCode(part),
        "parameters",
      );
      return part.parameters.filter(({ variableName }) =>
        mayRead(read, variableName),
      );
    }),
  );
  const readIds = new Set([...readParameters].map(({ id }) => id));

  const parameterNumbers = parameters.flatMap((parameter) =>
    numbersInCode(parameter.defaultValue).map((number) => ({
      number,
      read: readParameters.has(parameter),
      name: parameter.variableName,
    })),
  );
  // Root code is read once; each scenario adds only its own.
  const rootScenarioRead = readFrom(rootCode, "scenario");
  const parameterNames = new Map<string, string>();
  for (const { id, variableName } of parameters)
    if (!parameterNames.has(id)) parameterNames.set(id, variableName);
  const parameterName = (id: string): string => parameterNames.get(id) ?? id;
  const scenarioNumbers = scenarios.flatMap((scenario) => {
    const overrides = Object.entries(scenario.parameterOverrides);
    const readOverrides = overrides
      .filter(([id]) => readIds.has(id))
      .map(([, value]) => value);
    const ownRead = readFrom(
      [...stringsInValue(initialContent(scenario)), ...readOverrides],
      "scenario",
    );
    const readScenario: NamesRead = {
      names: new Set([...rootScenarioRead.names, ...ownRead.names]),
      whole: rootScenarioRead.whole || ownRead.whole,
    };
    return [
      ...overrides.flatMap(([id, value]) =>
        numbersInCode(value).map((number) => ({
          number,
          read: readIds.has(id),
          name: parameterName(id),
        })),
      ),
      ...scenario.scenarioParameters.map(({ identifier, default: number }) => ({
        number,
        read: mayRead(readScenario, identifier),
        name: identifier,
      })),
    ];
  });
  const valueNumbers = [...parameterNumbers, ...scenarioNumbers];

  const numbers = distinctAscending([
    ...[
      ...parts.flatMap(behaviourCode),
      ...stateMetrics.map(({ code }) => code),
    ].flatMap(numbersInCode),
    ...places.flatMap(({ capacity }) =>
      typeof capacity === "number" ? [capacity] : [],
    ),
    ...scenarios.flatMap((scenario) =>
      numbersInValue(initialContent(scenario)),
    ),
    ...valueNumbers.flatMap(({ number, read }) => (read ? [number] : [])),
  ]);
  const idleNumbers = distinctIdleNumbers([
    ...valueNumbers.flatMap(({ number, read, name }) =>
      read ? [] : [{ number, in: { kind: "parameter" as const, name } }],
    ),
    ...idleMetrics.flatMap(({ code, name }) =>
      numbersInCode(code).map((number) => ({
        number,
        in: { kind: "metric" as const, name },
      })),
    ),
  ]);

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
  return {
    layers: {
      places: places.length,
      transitions: transitions.length,
      types: types.length,
      equations: equations.length,
      parameters: parameters.length,
      readParameters: readParameters.size,
      metrics: metrics.length,
      scenarios: scenarios.length,
      initialStates: scenarios.filter((scenario) =>
        setsTokens(initialContent(scenario)),
      ).length,
    },
    numbers,
    idleNumbers,
    idleParameters: parameters
      .filter((parameter) => !readParameters.has(parameter))
      .map(({ variableName }) => variableName),
    idleMetrics: idleMetrics.map(({ name }) => name),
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

const distinctAscending = (numbers: readonly number[]): number[] =>
  [...new Set(numbers)].toSorted((left, right) => left - right);

const distinctIdleNumbers = (numbers: readonly IdleNumber[]): IdleNumber[] => {
  const seen = new Set<string>();
  return numbers.filter(({ number, in: element }) => {
    const key = JSON.stringify([number, element.kind, element.name]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** The first index in ascending `numbers` whose number is at least `bound`. */
const firstAtLeast = (numbers: readonly number[], bound: number): number => {
  let low = 0;
  let high = numbers.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((numbers[middle] ?? Infinity) < bound) low = middle + 1;
    else high = middle;
  }
  return low;
};

/**
 * The indexes in ascending `numbers` of those {@link near} `candidate`. Near
 * numbers have its sign and lie within half a percent of it, so they are found by
 * binary search; a bound a little wider than that absorbs rounding, and
 * `near` decides. A candidate that is not finite is compared with every
 * number.
 */
const nearIndexes = (
  numbers: readonly number[],
  candidate: number,
): number[] => {
  if (!Number.isFinite(candidate))
    return numbers.flatMap((number, index) =>
      near(number, candidate) ? [index] : [],
    );
  const size = Math.abs(candidate);
  const low = candidate - size * 0.0051;
  const high = candidate + size * 0.0051;
  const indexes: number[] = [];
  for (
    let index = firstAtLeast(numbers, low);
    index < numbers.length && (numbers[index] ?? Infinity) <= high;
    index++
  )
    if (near(numbers[index] ?? NaN, candidate)) indexes.push(index);
  return indexes;
};

/** Whether behaviour reads any of `candidates`. */
export const holdsAny = (
  holdings: NetHoldings,
  candidates: readonly number[],
): boolean =>
  candidates.some(
    (candidate) => nearIndexes(holdings.numbers, candidate).length > 0,
  );

/** Idle numbers in ascending order, with where each sits; built once per holdings. */
const idleIndexes = new WeakMap<
  NetHoldings,
  { readonly numbers: number[]; readonly positions: number[] }
>();

const idleIndexOf = (holdings: NetHoldings) => {
  let index = idleIndexes.get(holdings);
  if (index === undefined) {
    const order = holdings.idleNumbers
      .map(({ number }, position) => ({ number, position }))
      .toSorted((left, right) => left.number - right.number);
    index = {
      numbers: order.map(({ number }) => number),
      positions: order.map(({ position }) => position),
    };
    idleIndexes.set(holdings, index);
  }
  return index;
};

/** Every element where any of `candidates` sits unread, each named once, in the order written. */
export const idleHoldersOf = (
  holdings: NetHoldings,
  candidates: readonly number[],
): IdleElement[] => {
  const { numbers, positions } = idleIndexOf(holdings);
  const found = new Set<number>();
  for (const candidate of candidates)
    for (const index of nearIndexes(numbers, candidate))
      found.add(positions[index] ?? -1);
  const holders = new Map<string, IdleElement>();
  for (const position of [...found].toSorted((left, right) => left - right)) {
    const element = holdings.idleNumbers[position]?.in;
    if (element !== undefined)
      holders.set(`${element.kind}:${element.name}`, element);
  }
  return [...holders.values()];
};
