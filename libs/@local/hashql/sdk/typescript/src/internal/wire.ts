/**
 * Decodes the value of an answer from the encoding the endpoint uses without `Json-Compat`.
 *
 * Every value names its HashQL kind. The unit value is the string `"Unit"`, and any other value is an object with the kind as its one key, as in `{ "Tuple": [{ "String": "a" }, "Unit"] }`. The kinds tell a list from a tuple and an opaque value from the value it wraps, so {@link decode} reads a value without the type of its program.
 *
 * @internal
 */
import { Array, Option, Predicate, Record, Result } from "effect";

import * as Value from "../Value.js";
import { fold } from "./fold.js";

import type { Schema } from "effect";

/**
 * Why a value did not decode.
 *
 * `Inexact` is an integer past 2^53 that `JSON.parse` has rounded, which {@link exact} reads again from the text. `Malformed` is a value outside the encoding.
 */
export type Issue =
  | { readonly _tag: "Inexact" }
  | { readonly _tag: "Malformed"; readonly message: string };

type Decoded<A> = Result.Result<A, Issue>;

// A value waiting for the values inside it, which `build` then assembles.
interface Pending {
  readonly children: readonly Schema.Json[];
  readonly build: (children: readonly Value.Value.Any[]) => Value.Value.Any;
}

const malformed = (message: string): Decoded<never> =>
  Result.fail({ _tag: "Malformed", message });

const leaf = (value: Value.Value.Any): Decoded<Pending> =>
  Result.succeed({ children: [], build: () => value });

// `Array.isArray` narrows a JSON value to an array of unknown members.
const isArray = (value: Schema.Json): value is readonly Schema.Json[] =>
  Array.isArray(value);

const isRecord = (
  value: Schema.Json,
): value is Record.ReadonlyRecord<string, Schema.Json> =>
  Predicate.isObject(value);

const isPair = (
  value: Schema.Json,
): value is readonly [Schema.Json, Schema.Json] =>
  isArray(value) && value.length === 2;

const digits = /^-?\d+$/u;

// The widths of an integer on the wire, in bits: a boolean is an integer of width 1.
const booleanWidth = 1;
const integerWidth = 128;

const integer = (payload: Schema.Json): Decoded<Pending> => {
  if (!isRecord(payload)) {
    return malformed("Expected an integer with a value and a width");
  }

  const { value, width } = payload;

  if (width === booleanWidth && (value === 0 || value === 1)) {
    return leaf(value === 1);
  }

  if (width !== integerWidth) {
    return malformed("Expected an integer of width 1 or 128");
  }

  if (typeof value === "string" && digits.test(value)) {
    return leaf(BigInt(value));
  }

  if (typeof value !== "number" || !Number.isInteger(value)) {
    return malformed("Expected the value of an integer to be an integer");
  }

  if (!Number.isSafeInteger(value)) {
    return Result.fail({ _tag: "Inexact" });
  }

  return leaf(BigInt(value));
};

const number = (payload: Schema.Json): Decoded<Pending> => {
  if (typeof payload === "number") {
    return leaf(payload);
  }

  if (payload === "inf") {
    return leaf(Number.POSITIVE_INFINITY);
  }

  if (payload === "-inf") {
    return leaf(Number.NEGATIVE_INFINITY);
  }

  if (payload === "nan") {
    return leaf(Number.NaN);
  }

  return malformed('Expected a number, "inf", "-inf" or "nan"');
};

const string = (payload: Schema.Json): Decoded<Pending> => {
  if (typeof payload !== "string") {
    return malformed("Expected a string");
  }

  return leaf(payload);
};

const opaque = (payload: Schema.Json): Decoded<Pending> => {
  if (!isPair(payload) || typeof payload[0] !== "string") {
    return malformed("Expected an opaque value as a name and a value");
  }

  const [name, value] = payload;

  return Result.succeed({
    children: [value],
    build: (children) => {
      // SAFETY: `fold` passes one value for each of `children`, which is the wrapped value alone.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `fold` collects the values into a plain array, so TypeScript cannot verify its length
      const [wrapped] = children as readonly [Value.Value.Any];

      return new Value.Opaque(name, wrapped);
    },
  });
};

const pointer = (payload: Schema.Json): Decoded<Pending> => {
  if (
    typeof payload !== "number" ||
    !Number.isInteger(payload) ||
    payload < 0
  ) {
    return malformed("Expected a pointer as the number of a definition");
  }

  return leaf(new Value.Pointer(payload));
};

const struct = (payload: Schema.Json): Decoded<Pending> => {
  if (!isArray(payload) || !Array.every(payload, isPair)) {
    return malformed("Expected a struct as pairs of a name and a value");
  }

  const names = Array.map(payload, ([name]) => name);

  if (!Array.every(names, Predicate.isString)) {
    return malformed("Expected the name of a struct field to be a string");
  }

  return Result.succeed({
    children: Array.map(payload, ([, value]) => value),
    build: (values) => Object.fromEntries(Array.zip(names, values)),
  });
};

const sequence =
  (build: (members: readonly Value.Value.Any[]) => Value.Value.Any) =>
  (payload: Schema.Json): Decoded<Pending> => {
    if (!isArray(payload)) {
      return malformed("Expected an array of values");
    }

    return Result.succeed({ children: payload, build });
  };

// Every key, then every value, so `build` pairs them back up by position.
const dict = (payload: Schema.Json): Decoded<Pending> => {
  if (!isArray(payload) || !Array.every(payload, isPair)) {
    return malformed("Expected a dictionary as pairs of a key and a value");
  }

  return Result.succeed({
    children: [
      ...Array.map(payload, ([key]) => key),
      ...Array.map(payload, ([, value]) => value),
    ],
    build: (children) => {
      const [keys, values] = Array.splitAt(children, payload.length);

      return new Value.Dict(Array.zip(keys, values));
    },
  });
};

const kinds: Record.ReadonlyRecord<
  string,
  (payload: Schema.Json) => Decoded<Pending>
> = {
  Integer: integer,
  Number: number,
  String: string,
  Pointer: pointer,
  Opaque: opaque,
  Struct: struct,
  Tuple: sequence((members) => members),
  List: sequence((members) => new Value.List(members)),
  Dict: dict,
};

const pending = (wire: Schema.Json): Decoded<Pending> => {
  // The unit value, which HashQL evaluates both `null` and the empty tuple to.
  if (wire === "Unit") {
    return leaf(null);
  }

  if (!isRecord(wire)) {
    return malformed("Expected a value that names its kind");
  }

  const entries = Record.toEntries(wire);
  const [entry] = entries;

  if (entry === undefined || entries.length !== 1) {
    return malformed("Expected a value with one kind");
  }

  const [kind, payload] = entry;

  return Option.match(Record.get(kinds, kind), {
    onNone: () =>
      malformed(`Expected a value of a kind with a host value, not ${kind}`),
    onSome: (read) => read(payload),
  });
};

/**
 * Decodes one value of an answer into its host value.
 *
 * It fails with `Inexact` for an integer `JSON.parse` has rounded and with `Malformed` for a value outside the encoding, a function among them. Memory limits how deep a value nests, and the call stack does not.
 */
export const decode = (wire: Schema.Json): Decoded<Value.Value.Any> =>
  fold(pending(wire), {
    children: (node) =>
      Result.match(node, {
        onFailure: Array.empty,
        onSuccess: ({ children }) => Array.map(children, pending),
      }),
    combine: (node, children: readonly Decoded<Value.Value.Any>[]) =>
      Result.flatMap(node, ({ build }) =>
        Result.map(Result.all(children), build),
      ),
  });

interface Context {
  readonly source?: string;
}

// Answers the digits of an integer `JSON.parse` has rounded in place of the rounded number.
const digitsOfRounded = (
  key: string,
  // oxlint-disable-next-line typescript/no-restricted-types -- a reviver receives any parsed value
  value: unknown,
  context?: Context,
  // oxlint-disable-next-line typescript/no-restricted-types -- a reviver answers any value
): unknown =>
  key === "value" &&
  typeof value === "number" &&
  !Number.isSafeInteger(value) &&
  context?.source !== undefined &&
  digits.test(context.source)
    ? context.source
    : value;

const valueOf = (answer: Schema.Json): Decoded<Schema.Json> => {
  if (!isRecord(answer) || answer["value"] === undefined) {
    return malformed("Expected an answer with a value");
  }

  return Result.succeed(answer["value"]);
};

/**
 * Parses the text of an answer and returns its value with every integer past 2^53 as its digits, which {@link decode} reads as an integer.
 *
 * A reviver receives the source text of a number only in an engine with JSON.parse source text access, which Node.js has from version 21. In any other engine the integers stay as `JSON.parse` rounds them.
 */
export const exact = (text: string): Decoded<Schema.Json> =>
  Result.try({
    // oxlint-disable-next-line typescript/no-unsafe-return -- `JSON.parse` returns JSON
    try: (): Schema.Json => JSON.parse(text, digitsOfRounded),
    catch: (): Issue => ({
      _tag: "Malformed",
      message: "Expected the text of an answer to be JSON",
    }),
  }).pipe(Result.flatMap(valueOf));
