import { identifierWords } from "../identifier-words.ts";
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
  /** The element's name, as code reads a parameter or a scenario parameter by it. */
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
   * equation, capacity, arc weight other than one, initial state, component
   * instance or a metric that reads state, or the value of a parameter one of
   * those reads. Each once, in ascending order.
   */
  readonly numbers: readonly number[];
  /**
   * Numbers in parameters nothing reads and in metrics that read no state,
   * each number in each element once, in the order they are written.
   */
  readonly idleNumbers: readonly IdleNumber[];
  /** Names of parameters nothing reads, components' included. */
  readonly idleParameters: readonly string[];
  /** Names of metrics whose code reads no state. */
  readonly idleMetrics: readonly string[];
  /** Element names as words, in each form a person may write them. */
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

/**
 * The size of a JSON value: one for every value, array and object in it,
 * one for every key, and the length of every string and every key. Counted
 * in one walk with its own stack that stops once past `upTo`, returning
 * what it has counted by then, so its work stays within that bound however
 * large the value is.
 */
export const measureValue = (
  value: unknown,
  { upTo }: { readonly upTo: number },
): number => {
  let size = 0;
  /** Arrays and objects still to walk, each with its keys and how far along. */
  const pending: {
    readonly container: unknown;
    readonly keys: readonly string[] | null;
    readonly length: number;
    at: number;
  }[] = [];
  let next: unknown = value;
  for (;;) {
    size += 1;
    if (typeof next === "string") size += next.length;
    else if (Array.isArray(next))
      pending.push({ container: next, keys: null, length: next.length, at: 0 });
    else if (typeof next === "object" && next !== null) {
      const keys = Object.keys(next);
      pending.push({ container: next, keys, length: keys.length, at: 0 });
    }
    if (size > upTo) return size;
    let top = pending.at(-1);
    while (top !== undefined && top.at >= top.length) {
      pending.pop();
      top = pending.at(-1);
    }
    if (top === undefined) return size;
    const index = top.at;
    top.at++;
    if (top.keys === null) next = (top.container as readonly unknown[])[index];
    else {
      const key = top.keys[index] ?? "";
      size += 1 + key.length;
      next = (top.container as Record<string, unknown>)[key];
    }
  }
};

/** How many elements and scenarios a net holds, as the hint's limits count them. */
export interface NetCounts {
  /**
   * Places, transitions, types, equations, parameters, component instances,
   * metrics and scenarios, components' included.
   */
  readonly elements: number;
  readonly scenarios: number;
}

const lengthOf = (items: unknown): number =>
  Array.isArray(items) ? items.length : 0;

/**
 * The net's elements and scenarios. Its work grows with the number of
 * components, so it is for a net already measured within a bound.
 */
export const countNet = (net: NetStructure): NetCounts => {
  const parts: unknown[] = [
    net,
    ...(Array.isArray(net.components) ? net.components : []),
  ];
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
  return {
    elements: elements + lengthOf(net.metrics) + lengthOf(net.scenarios),
    scenarios: lengthOf(net.scenarios),
  };
};

/**
 * What the net holds, its components included. Behaviour is transition,
 * equation and component-instance code, capacities, arc weights other than
 * one, initial states and the code of metrics that read state; a parameter counts as read when that
 * code names it, or uses the parameters whole, or when a scenario's override of a parameter that
 * is read does. An override of a parameter nothing reads is read by nothing, and reads nothing.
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
      return part.parameters.filter(({ name }) => mayRead(read, name));
    }),
  );
  // A scenario's override of a root parameter is evaluated with the
  // parameters bound, so what an override of a read parameter reads is read
  // too, in whichever scenario it is written.
  const overrideReads = new Map<string, NamesRead[]>();
  for (const scenario of scenarios)
    for (const [id, code] of Object.entries(scenario.parameterOverrides))
      overrideReads.set(id, [
        ...(overrideReads.get(id) ?? []),
        namesReadFrom({ code, object: "parameters" }),
      ]);
  const pending = net.parameters.filter((parameter) =>
    readParameters.has(parameter),
  );
  for (let next = pending.pop(); next !== undefined; next = pending.pop())
    for (const read of overrideReads.get(next.id) ?? [])
      for (const parameter of net.parameters)
        if (!readParameters.has(parameter) && mayRead(read, parameter.name)) {
          readParameters.add(parameter);
          pending.push(parameter);
        }
  const readIds = new Set([...readParameters].map(({ id }) => id));

  const parameterNumbers = parameters.flatMap((parameter) =>
    numbersInCode(parameter.defaultValue).map((number) => ({
      number,
      read: readParameters.has(parameter),
      name: parameter.name,
    })),
  );
  // Root code is read once; each scenario adds only its own.
  const rootScenarioRead = readFrom(rootCode, "scenario");
  const parameterNames = new Map<string, string>();
  for (const { id, name } of parameters)
    if (!parameterNames.has(id)) parameterNames.set(id, name);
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
      ...scenario.scenarioParameters.map(({ name, default: number }) => ({
        number,
        read: mayRead(readScenario, name),
        name,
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
    // A weight of one is what an arc has unless one was stated.
    ...transitions.flatMap(({ inputArcs, outputArcs }) =>
      [...inputArcs, ...outputArcs].flatMap(({ weight }) =>
        weight === 1 ? [] : [weight],
      ),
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
      .map(({ name }) => name),
    idleMetrics: idleMetrics.map(({ name }) => name),
    names: items.flatMap(({ name }) => identifierWords(name)),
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
