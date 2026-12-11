/**
 * Input values for HashQL programs, built in the value grammar.
 *
 * A {@link Value} holds value syntax or a construction failure alongside its HashQL type descriptor. {@link Structural} constructs values from host primitives, records, arrays, {@link Structural.list | `list`} and {@link Structural.dict | `dict`}. Because the value grammar permits no expressions and no `#type`, values require no inputs. Definitions supplied to collections or annotations exist for TypeScript checking and syntax validation alone. {@link inputs} encodes a program's input record into the {@link JExpr.Inputs.Inputs} document HashQL reads, and {@link toJExpr} extracts one value's syntax.
 *
 * Host values determine the emitted syntax rather than the target type. A `number` emits a Float literal even when integral (`1` becomes `1.0`), a `bigint` emits an Integer literal, and an array emits a tuple. A {@link @local/hashql#Value.List | `Value.List`} emits a list and a {@link @local/hashql#Value.Dict | `Value.Dict`} a dictionary, so the lists and dictionaries a program evaluates to are values for the next one. TypeScript checks each host value against its descriptor, while runtime validation covers syntax, identifiers and duplicate fields, leaving semantic type checks to the HashQL compiler. Nominal ({@link Type.Opaque}) types such as `::core::uuid::Uuid` accept no host shorthand, and a {@link @local/hashql#Value.Opaque | `Value.Opaque`} fails to lower with `InvalidExpression`.
 *
 * @example <caption>Encode a program's inputs.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { Program } from "@local/hashql";
 * import { Result } from "effect";
 *
 * const { Expression, Prelude, Value } = Program;
 * const { List } = Prelude.builtin.types;
 * const query = Program.program(
 *   Expression.Structural.tuple([
 *     Expression.input("limit", BigInt),
 *     Expression.input("tags", List(String)),
 *   ]),
 * );
 * const inputs = Result.getOrThrow(
 *   Value.inputs(query, {
 *     limit: 10n,
 *     tags: Value.Structural.list(String, ["a", "b"]),
 *   }),
 * );
 * assert.deepEqual(inputs, {
 *   limit: { "#literal": { _tag: "Integer", value: "10" } },
 *   tags: { "#list": [{ "#literal": "a" }, { "#literal": "b" }] },
 * });
 * ```
 *
 * @stability experimental
 * @since 0.1.0
 * @module
 */
// oxlint-disable import/max-dependencies -- the value grammar lowers shorthand to `VAST` nodes through the shared walk, and checks its definitions as types
import {
  Array,
  Pipeable,
  Predicate,
  Record,
  Result,
  Schema,
  SchemaIssue,
  SchemaParser,
  Struct,
  identity,
  pipe,
} from "effect";

import * as Walk from "../internal/structural.js";
import * as JExpr from "../JExpr/index.js";
import { decodeInputName } from "./AST/Input.js";
import * as ProgramError from "./ProgramError.js";
import * as TAST from "./TAST/index.js";
import * as TypeExpression from "./TypeExpression.js";
import * as VAST from "./VAST/index.js";

import type * as Type from "../Type.js";
import type { Program } from "./index.js";
import type * as Requirements from "./Inputs.js";
import type * as $Structural from "./Structural.js";
import type { Types } from "effect";

const TypeId: unique symbol = Symbol("~hashql/Value");

const Binding: unique symbol = Symbol("~hashql/Value/Binding");

/**
 * A typed HashQL value handle holding either a lowered value node or a construction failure.
 *
 * Built by {@link Structural} and extracted with {@link toJExpr}. A `Value<T>` works anywhere shorthand of type `T` fits.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Value<T extends Type.Any> extends Value.Any {
  readonly [TypeId]: { readonly _T: Types.Invariant<T> };
}

export declare namespace Value {
  /** A value with its type erased, for syntax-only operations. */
  export interface Any extends Pipeable.Pipeable {
    readonly [Binding]: Result.Result<VAST.Node.Any, ProgramError.Construction>;
  }
}

class Handle<T extends Type.Any> extends Pipeable.Class implements Value<T> {
  readonly [TypeId]: Value<T>[typeof TypeId] = { _T: identity };
  readonly [Binding]: Result.Result<VAST.Node.Any, ProgramError.Construction>;

  constructor(node: Result.Result<VAST.Node.Any, ProgramError.Construction>) {
    super();

    this[Binding] = node;
  }
}

type Primitive<T> = T extends Type.Primitive ? T["value"] : never;

type LeafType<H> =
  H extends Value<infer T>
    ? T
    : H extends bigint
      ? Type.PrimitiveInteger
      : H extends number
        ? Type.PrimitiveNumber
        : H extends string
          ? Type.PrimitiveString
          : H extends boolean
            ? Type.PrimitiveBoolean
            : H extends null
              ? Type.PrimitiveNull
              : never;

/**
 * Value grammar for {@link @local/hashql#Program.Structural.Grammar | structural shorthand}.
 *
 * Leaves are {@link Value} handles and host primitives (`bigint` for Integer, `number` for Number, `string`, `boolean` and `null`). A {@link @local/hashql#Value.List | `Value.List`} stands for a list and a {@link @local/hashql#Value.Dict | `Value.Dict`} for a dictionary. Values require no inputs. A trailing annotation on `struct` or `tuple` overrides the descriptor TypeScript sees without checking the fields against it, validates as type syntax and emits no `#type`.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Grammar extends $Structural.Grammar {
  readonly Leaf:
    | Value<Extract<this["Target"], Type.Any>>
    | Primitive<this["Target"]>;
  readonly Any: Value.Any | Type.Primitive["value"];
  readonly Type: LeafType<this["Host"]>;
  readonly Inputs: Requirements.Empty;
  readonly Handle: Value<Extract<this["Target"], Type.Any>>;
  readonly Annotation: readonly [] | readonly [type: $Structural.Definition];
  readonly Match: "Subsumption";
  readonly Collections: true;
}

const literalParser = SchemaParser.decodeResult(
  Schema.toType(JExpr.Literal.Schema("value")),
);

const literal = (
  payload: JExpr.Literal.Literal<never>["#literal"],
): Result.Result<VAST.Node.Any, ProgramError.Construction> =>
  Result.mapBoth(literalParser({ "#literal": payload }), {
    onSuccess: (syntax) => new VAST.Literal(syntax["#literal"]),
    onFailure: (cause) => ProgramError.Construction.invalidExpression(cause),
  });

// oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
const isHandle = (value: unknown): value is Value.Any =>
  Predicate.hasProperty(value, Binding);

const instance: Walk.Collection<VAST.Node.Any> = {
  isLeaf: isHandle,
  accepts: (value) =>
    isHandle(value) ||
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "boolean",
  leaf: (value) => {
    if (isHandle(value)) {
      return value[Binding];
    }

    if (typeof value === "bigint") {
      return literal(JExpr.integer(value)["#literal"]);
    }

    if (typeof value === "number") {
      return literal(JExpr.float(value)["#literal"]);
    }

    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "boolean"
    ) {
      return literal(value);
    }

    return Result.fail(
      ProgramError.Construction.invalidExpression(
        new SchemaIssue.InvalidValue(
          { message: "Expected a host value with a HashQL value shape" },
          value,
        ),
      ),
    );
  },
  name: (key) =>
    pipe(
      key,
      JExpr.Ident.decodeResult,
      Result.mapError((cause) =>
        ProgramError.Construction.invalidExpression(cause),
      ),
    ),
  struct: (fields) => new VAST.Struct(fields),
  tuple: (members) => new VAST.Tuple(members),
  list: (members) => new VAST.List(members),
  dict: (entries) => new VAST.Dict(entries),
  host: {
    list: (members) => new VAST.List(members),
    dict: (entries) => new VAST.Dict(entries),
  },
  definition: (definition) =>
    pipe(
      TypeExpression.Structural.type(definition),
      Result.flatMap(Struct.get(TAST.Node)),
    ),
  handle: (node) => new Handle(node),
};

const lower = Walk.lower(instance);

/**
 * Structural shorthand bound to the value {@link Grammar}.
 *
 * Implements {@link @local/hashql#Program.Structural.Collections | `Structural.Collections`} over values and host primitives. Construction failures stay stored in the returned {@link Value} until {@link toJExpr} or {@link inputs} reads them. Collection definitions and trailing annotations emit no `#type`, though an invalid definition still fails the returned value.
 *
 * @example <caption>Build a value once and place it in another.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { Program } from "@local/hashql";
 * import type { Type } from "@local/hashql";
 * import { Result } from "effect";
 *
 * const { Value } = Program;
 * const tags = Value.Structural.list(String, ["a"]);
 * const row = Value.Structural.value<
 *   Type.Struct<{
 *     readonly id: Type.PrimitiveInteger;
 *     readonly tags: Type.List<Type.PrimitiveString>;
 *   }>
 * >()({ id: 1n, tags });
 * assert.deepEqual(Result.getOrThrow(Value.toJExpr(row)), {
 *   "#struct": {
 *     id: { "#literal": { _tag: "Integer", value: "1" } },
 *     tags: { "#list": [{ "#literal": "a" }] },
 *   },
 * });
 * ```
 *
 * @category Constructors
 * @since 0.1.0
 */
export const Structural: $Structural.Collections<Grammar> = Walk.bind<
  Grammar,
  VAST.Node.Any
>(instance);

export declare namespace Structural {
  /** Value shorthand accepted for descriptor `T`. See {@link @local/hashql#Program.Structural.Value | `Structural.Value`}. */
  export type Value<T extends Type.Any> = $Structural.Value<Grammar, T>;

  export namespace Value {
    /** Values and host primitives, nested recursively in tuples and field records. */
    export type Any = $Structural.Value.Any<Grammar>;

    /** HashQL descriptor inferred from value shorthand `V`. See {@link @local/hashql#Program.Structural.Value.Type | `Structural.Value.Type`}. */
    export type Type<V> = $Structural.Value.Type<Grammar, V>;

    /** Constrains value shorthand `V` to match `T` without dropping fields. See {@link @local/hashql#Program.Structural.Value.Exact | `Structural.Value.Exact`}. */
    export type Exact<T extends Type.Any, V> = $Structural.Value.Exact<
      Grammar,
      T,
      V
    >;
  }
}

/**
 * The host values for a program's inputs, one for each name in the requirement record `R`, optional where `R` has a default.
 *
 * @category Models
 * @since 0.1.0
 */
export type Inputs<R> = {
  readonly [K in keyof R]: Structural.Value<Extract<R[K], Type.Any>>;
};

// An optional key's indexed type carries `undefined` for its absence, which is no host value.
type ExactInput<R, V, K extends keyof V> = K extends keyof R
  ? Structural.Value.Exact<Extract<R[K], Type.Any>, Exclude<V[K], undefined>>
  : never;

type ExactEntries<R, V> = {
  readonly [K in keyof V]: ExactInput<R, V, K>;
};

type InputsMatch<R, V> = [
  {
    readonly [K in keyof V]-?: [ExactInput<R, V, K>] extends [never]
      ? false
      : true;
  }[keyof V],
] extends [true]
  ? true
  : false;

// A mapped check distributes over a union of records, and an alternative whose value carries an extra field is assignable to the checked alternative without it. Deciding every alternative first and returning only the failing ones' mapped checks rejects the union, with the error at the key.
type FailingInputs<R, V> =
  // oxlint-disable-next-line typescript/no-restricted-types -- `unknown` matches every alternative, so the conditional only distributes
  V extends unknown
    ? InputsMatch<R, V> extends true
      ? never
      : ExactEntries<R, V>
    : never;

// A name typed `string` or a template literal makes an index signature. An empty record satisfies one, so a required input could be missing without an error.
type Widened<R> = {
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- the empty record satisfies an index signature and no named key
  readonly [K in keyof R]-?: Record.ReadonlyRecord<
    never,
    never
  > extends Required<Pick<R, K>>
    ? true
    : false;
}[keyof R];

type ExactInputs<R, V> =
  true extends Widened<R>
    ? never
    : [FailingInputs<R, V>] extends [never]
      ? V
      : FailingInputs<R, V>;

export declare namespace Inputs {
  /** `V` when each of its entries is a value for the input of `R` it names, and otherwise a record that rejects the entries that are not. */
  export type Exact<R, V> = ExactInputs<R, V>;
}

const isPlainRecord = (
  // oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
  value: unknown,
  // oxlint-disable-next-line typescript/no-restricted-types -- lowering reads each value as host input
): value is Record.ReadonlyRecord<string, unknown> =>
  Walk.isTupleOrRecord(value) && !Array.isArray(value);

/**
 * Extracts a value's J-Expr syntax or its stored construction failure.
 *
 * @category Conversions
 * @since 0.1.0
 */
export const toJExpr = (
  value: Value.Any,
): Result.Result<JExpr.Value.Value, ProgramError.Construction> =>
  Result.map(value[Binding], VAST.compile);

/**
 * Encodes a program's input record into a {@link JExpr.Inputs.Inputs} document.
 *
 * TypeScript checks each entry against the input type inferred from `_program` with {@link Structural.Value.Exact}, allowing omitted keys for inputs with defaults and rejecting keys the program does not require. A union of programs requires the inputs of every member. TypeScript rejects a program whose input name is typed `string`, because it cannot require an input it cannot name. `_program` supplies only its static type and stays unread at runtime. Failures stored in a {@link Value} or raised while lowering fail the returned `Result`, and invalid input names fail with `InvalidExpression`.
 *
 * `values` is a plain record whose prototype is `Object.prototype` or `null`. Any other object fails with `InvalidExpression`. Its entries are its enumerable own string keys, so a non-enumerable property or a getter on a prototype is not an input. An omitted input with a default is an absent key: under `exactOptionalPropertyTypes` TypeScript rejects a key present with the value `undefined`, and without it such a key fails at runtime with `InvalidExpression`.
 *
 * The document keys each value by the name HashQL interns for its input ({@link JExpr.Ident.name}), so the input <code>\`+\`</code> has the key `+` and canonically equivalent Unicode spellings have one key. Keys of `values` that share one name fail with `DuplicateInputName`.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- encodes the values for one program
export const inputs = <
  P extends Program.Any,
  const V extends Inputs<Program.Inputs<P>>,
>(
  _program: P,
  values: V & ExactInputs<Program.Inputs<P>, V>,
): Result.Result<JExpr.Inputs.Inputs, ProgramError.Construction> =>
  pipe(
    values,
    Result.liftPredicate(isPlainRecord, (values) =>
      ProgramError.Construction.invalidExpression(
        new SchemaIssue.InvalidValue(
          { message: "Expected a plain record of input values" },
          values,
        ),
      ),
    ),
    Result.flatMap((values) =>
      pipe(
        Record.toEntries(values),
        Array.map(([key, value]) =>
          Result.map(decodeInputName(key), (name) => ({ key, name, value })),
        ),
        Result.all,
      ),
    ),
    Result.flatMap(
      Walk.distinct((key) => ProgramError.Construction.duplicateInputName(key)),
    ),
    Result.flatMap((entries) =>
      Result.all(
        Array.map(entries, ({ name, value }) =>
          Result.all([
            Result.succeed(JExpr.Ident.name(name)),
            Result.map(lower(value), VAST.compile),
          ]),
        ),
      ),
    ),
    Result.map(Record.fromEntries),
  );
