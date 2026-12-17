/**
 * The values a HashQL program evaluates to, as JavaScript values.
 *
 * A HashQL primitive is a JavaScript primitive (`bigint` for an Integer, `number` or `bigint` for a Number), a struct is a plain record and a tuple is a plain array. A list, a dictionary and a value of a nominal type are instances of {@link List}, {@link Dict} and {@link Opaque}, because an array already is a tuple and a record already is a struct. A function is a pair of a {@link Pointer} and the environment the function captured. {@link Value} is the JavaScript type of a value of one HashQL type, and {@link @local/hashql#Client.run | `Client.run`} succeeds with it.
 *
 * A {@link List} and a {@link Dict} also go back into a program: {@link @local/hashql#Program.Value.Structural | `Program.Value.Structural`}, {@link @local/hashql#Program.Value.inputs | `Program.Value.inputs`} and {@link @local/hashql#Program.Expression.Structural | `Program.Expression.Structural`} take either where they take a record or an array. HashQL constructs a value of a nominal type only by calling its constructor, so an {@link Opaque} is the result of a program and never an input. Neither is a {@link Pointer}, which names a function of the run that answered it.
 *
 * @example <caption>Read a list out of a result and pass it to the next program.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { Program, Value } from "@local/hashql";
 * import { Result } from "effect";
 *
 * const { Expression, Prelude } = Program;
 * const { List } = Prelude.builtin.types;
 *
 * const tags = new Value.List(["a", "b"]);
 * assert.deepEqual([...tags], ["a", "b"]);
 *
 * const next = Program.program(Expression.input("tags", List(String)));
 * assert.deepEqual(Result.getOrThrow(Program.Value.inputs(next, { tags })), {
 *   tags: { "#list": [{ "#literal": "a" }, { "#literal": "b" }] },
 * });
 * ```
 *
 * @stability experimental
 * @since 0.1.0
 * @module
 */
// oxlint-disable max-classes-per-file -- the module is the four classes of host values
import { Predicate, identity } from "effect";

import type * as Structural from "./Program/Structural.js";
import type * as Type from "./Type.js";
import type { Types } from "effect";

const ListTypeId: unique symbol = Symbol("~hashql/Value/List");

const DictTypeId: unique symbol = Symbol("~hashql/Value/Dict");

const OpaqueTypeId: unique symbol = Symbol("~hashql/Value/Opaque");

const PointerTypeId: unique symbol = Symbol("~hashql/Value/Pointer");

/**
 * A HashQL list: any number of members of one type, in order.
 *
 * @category Models
 * @since 0.1.0
 */
export class List<out V> implements Iterable<V> {
  readonly [ListTypeId]: typeof ListTypeId = ListTypeId;

  /** The members, in the order of the list. The list keeps this array and does not copy it. */
  readonly members: readonly V[];

  constructor(members: readonly V[]) {
    this.members = members;
  }

  /** The number of members. */
  get length(): number {
    return this.members.length;
  }

  [Symbol.iterator](): IterableIterator<V> {
    return this.members[Symbol.iterator]();
  }
}

/**
 * A HashQL dictionary: entries of one key type and one value type.
 *
 * A key is any HashQL value, such as a struct, so the entries are pairs and the class has no lookup by key. A dictionary that a program evaluates to has its entries in the order HashQL sorts the keys in.
 *
 * @category Models
 * @since 0.1.0
 */
export class Dict<out K, out V> implements Iterable<readonly [K, V]> {
  readonly [DictTypeId]: typeof DictTypeId = DictTypeId;

  /** The entries, each a key with its value. The dictionary keeps this array and does not copy it. */
  readonly entries: readonly (readonly [key: K, value: V])[];

  constructor(entries: readonly (readonly [key: K, value: V])[]) {
    this.entries = entries;
  }

  /** The number of entries. */
  get size(): number {
    return this.entries.length;
  }

  [Symbol.iterator](): IterableIterator<readonly [K, V]> {
    return this.entries[Symbol.iterator]();
  }
}

/**
 * A value of a nominal HashQL type, such as `::core::uuid::Uuid`, around the value it wraps.
 *
 * `Name` is the name of the {@link Type.Opaque} descriptor, which exists in TypeScript alone and keeps two nominal types over one representation apart. {@link Opaque.name | `name`} is the name the Graph API answered.
 *
 * @category Models
 * @since 0.1.0
 */
export class Opaque<out Name extends string | symbol, out V> {
  readonly [OpaqueTypeId]: { readonly _Name: Types.Covariant<Name> } = {
    _Name: identity,
  };

  /** The name of the nominal type in HashQL. */
  readonly name: string;

  /** The wrapped value. */
  readonly value: V;

  constructor(name: string, value: V) {
    this.name = name;
    this.value = value;
  }
}

/**
 * The pointer to a HashQL function.
 *
 * HashQL holds a function as a pair of its pointer and the environment it captured, and a program that evaluates to a function answers that pair.
 *
 * @category Models
 * @since 0.1.0
 */
export class Pointer {
  readonly [PointerTypeId]: typeof PointerTypeId = PointerTypeId;

  /** The number of the function's definition in the program that ran. It names nothing outside that run. */
  readonly definition: number;

  constructor(definition: number) {
    this.definition = definition;
  }
}

/**
 * Recognizes a {@link List} by its marker, without checking its members.
 *
 * @category Guards
 * @since 0.1.0
 */
// oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
export const isList = (value: unknown): value is List<unknown> =>
  Predicate.hasProperty(value, ListTypeId);

/**
 * Recognizes a {@link Dict} by its marker, without checking its entries.
 *
 * @category Guards
 * @since 0.1.0
 */
// oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
export const isDict = (value: unknown): value is Dict<unknown, unknown> =>
  Predicate.hasProperty(value, DictTypeId);

/**
 * Recognizes an {@link Opaque} by its marker, without checking the value it wraps.
 *
 * @category Guards
 * @since 0.1.0
 */
export const isOpaque = (
  // oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
  value: unknown,
  // oxlint-disable-next-line typescript/no-restricted-types -- the guard checks the marker alone
): value is Opaque<string | symbol, unknown> =>
  Predicate.hasProperty(value, OpaqueTypeId);

/**
 * Recognizes a {@link Pointer} by its marker.
 *
 * @category Guards
 * @since 0.1.0
 */
// oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
export const isPointer = (value: unknown): value is Pointer =>
  Predicate.hasProperty(value, PointerTypeId);

// The interpreter has one unit value for `null` and for the empty tuple, and the Graph API answers it as `null`.
type Leaf<T> = [Type.Any] extends [T]
  ? Structural.Value.Any<Grammar>
  : T extends Type.PrimitiveNumber
    ? number | bigint
    : T extends Type.Primitive
      ? T["value"]
      : T extends Type.Opaque<infer Name, infer U>
        ? Opaque<Name, Structural.Value<Grammar, U>>
        : T extends Type.Tuple.Any
          ? [] extends T["fields"]
            ? null
            : never
          : T extends Type.Function.Any
            ? readonly [
                pointer: Pointer,
                environment: Structural.Value.Any<Grammar>,
              ]
            : never;

type AnyLeaf =
  | Type.Primitive["value"]
  | Opaque<string | symbol, Structural.Value.Any<Grammar>>
  | Pointer;

/**
 * The grammar of the values a program evaluates to, for {@link @local/hashql#Program.Structural.Value | `Structural.Value`}.
 *
 * Its leaves are the JavaScript primitives, {@link Opaque} and {@link Pointer}. It describes values and constructs none, so `Handle`, `Inputs` and `Type` are `never`.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Grammar extends Structural.Grammar {
  readonly Leaf: Leaf<this["Target"]>;
  readonly Any: AnyLeaf;
  readonly Type: never;
  readonly Inputs: never;
  readonly Handle: never;
  readonly Annotation: readonly [];
  readonly Match: "Subsumption";
  readonly Collections: true;
}

/**
 * The JavaScript type of a value of the HashQL type `T`.
 *
 * A primitive is its JavaScript primitive, a {@link Type.Struct} a record of its fields, a {@link Type.Tuple} an array of its positions, a {@link Type.List} a {@link List}, a {@link Type.Dict} a {@link Dict} and a {@link Type.Opaque} an {@link Opaque}. A {@link Type.Union} is the value of any member and {@link Type.Unknown} is {@link Value.Any}. A {@link Type.Function} is a pair of a {@link Pointer} and the environment the function captured, whose type the function type does not record.
 *
 * A {@link Type.PrimitiveNumber} is a `number` or a `bigint`. HashQL takes an Integer where it expects a Number and keeps it an Integer, so a value of the type Number is either.
 *
 * A record has the names of the struct's fields as HashQL holds them, in Unicode Normalization Form C. TypeScript cannot normalize a key, so for a name in another form the type has the key as the descriptor spells it and the record has the normalized one.
 *
 * The empty tuple is `null` or an empty array. HashQL evaluates it to the same value as `null`, which is what a program answers. {@link Type.Tuple.Any} admits the empty tuple, so its value includes `null`. The erased {@link Type.Any} is {@link Value.Any} at any depth, because a value of a type TypeScript does not know is any value.
 *
 * @category Models
 * @since 0.1.0
 */
export type Value<T extends Type.Any> = Structural.Value<Grammar, T>;

// The nominal type of an entity in HashQL's standard library.
type EntityName = "::graph::types::knowledge::entity::Entity";

// A primitive never stands for a struct, not even for one whose fields are all absent.
// oxlint-disable-next-line typescript/no-restricted-types -- excludes the primitives, which have no fields
type Fields = object;

// A value the Graph API answers whole or not at all, whatever it holds.
type Whole =
  | Type.Primitive["value"]
  | Pointer
  | List<Structural.Value.Any<Grammar>>
  | Dict<Structural.Value.Any<Grammar>, Structural.Value.Any<Grammar>>
  | readonly Structural.Value.Any<Grammar>[];

// The Graph API fetches the fields of an entity one by one, through the structs and the nominal types an entity nests. A record of this type has each of those fields or lacks it.
type Fetched<V> = [Structural.Value.Any<Grammar>] extends [V]
  ? V
  : V extends Opaque<infer Name, infer U>
    ? Opaque<Name, Fetched<U>>
    : V extends Whole
      ? V
      : { readonly [K in keyof V]?: Fetched<V[K]> } & Fields;

type $PartialEntities<V> = [Structural.Value.Any<Grammar>] extends [V]
  ? V
  : V extends Opaque<infer Name, infer U>
    ? [Name] extends [EntityName]
      ? Opaque<Name, Fetched<U>>
      : Opaque<Name, $PartialEntities<U>>
    : V extends List<infer M>
      ? List<$PartialEntities<M>>
      : V extends Dict<infer K, infer M>
        ? Dict<$PartialEntities<K>, $PartialEntities<M>>
        : V extends Type.Primitive["value"] | Pointer
          ? V
          : V extends readonly Structural.Value.Any<Grammar>[]
            ? { readonly [K in keyof V]: $PartialEntities<V[K]> }
            : { readonly [K in keyof V]: $PartialEntities<V[K]> } & Fields;

export declare namespace Value {
  /** Any value a program evaluates to: a primitive, an {@link Opaque} or a {@link Pointer}, alone or nested in records, arrays, {@link List | lists} and {@link Dict | dictionaries}. */
  export type Any = Structural.Value.Any<Grammar>;

  /**
   * The JavaScript type of a value of the HashQL type `T` from a run that asks for partial entities.
   *
   * Such a run answers an entity with the fields its evaluation fetched and without the others, at any depth of the entity. An entity that a filter decided in the database has none. `PartialEntities` is {@link Value} with every field of an entity optional: a field of the entity, and a field of each struct the entity nests, alone or inside a nominal type. A list, a dictionary and a tuple inside an entity keep the type of their members, because the Graph API fetches each of them whole. A value outside an entity has the type {@link Value} gives it.
   *
   * The type does not record which fields a program reads, so it is the same for every program of the type `T`.
   *
   * @see {@link @local/hashql#Client.RunOptions.unsafePartialEntities | `RunOptions.unsafePartialEntities`} asks for partial entities.
   */
  export type PartialEntities<T extends Type.Any> = $PartialEntities<Value<T>>;
}
