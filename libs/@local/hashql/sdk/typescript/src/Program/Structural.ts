import type * as Type from "../Type.js";
/**
 * Structural shorthand for HashQL values and types.
 *
 * Plain host records denote structs, using their enumerable own string keys in JavaScript property order. Plain host arrays denote fixed-length tuples, never lists. Lists and dictionaries require an explicit `list` or `dict` call in value-bearing grammars, or a generic type constructor in the type grammar. The value-bearing grammars also take a {@link @local/hashql#Value.List | `Value.List`} as a list and a {@link @local/hashql#Value.Dict | `Value.Dict`} as a dictionary, which is what a program evaluates the two to. Neither carries a definition, so neither emits `#type`.
 *
 * This module exports only the shared contract types ({@link Grammar}, {@link Vocabulary}, {@link Collections}, {@link Value} and {@link Definition}). Call the constructors through the bound vocabulary for the grammar you are building:
 *
 * - {@link @local/hashql#Program.Expression.Structural | `Expression.Structural`} builds expressions from expressions and host primitives (`string`, `number`, `bigint`, `boolean`, `null`). It implements {@link Collections}. Input requirements combine across every nested expression, and collection types and trailing annotations emit as `#type`.
 * - {@link @local/hashql#Program.Value.Structural | `Value.Structural`} builds input values from values and host primitives. It implements {@link Collections} and requires no inputs. Because the value grammar has no `#type`, definitions emit nothing. TypeScript checks the members of `list` and `dict` against their definitions, while a trailing annotation overrides the descriptor without checking the fields. Each definition still validates as type syntax.
 * - {@link @local/hashql#Program.TypeExpression.Structural | `TypeExpression.Structural`} builds type expressions from type expressions and the constructors `BigInt`, `Number`, `String` and `Boolean`. It implements {@link Vocabulary} alongside `type` and `constructor`, with no trailing annotation parameter and no `list` or `dict` methods.
 *
 * @example <caption>Use the same record shape across types, expressions and input values.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { JExpr, Program } from "@local/hashql";
 * import { Result } from "effect";
 *
 * const { Expression, Prelude, TypeExpression, Value } = Program;
 * const { List } = Prelude.builtin.types;
 *
 * const rowType = Result.getOrThrow(
 *   TypeExpression.Structural.type({ name: String, tags: List(String) }),
 * );
 * const expression = Expression.Structural.struct({
 *   name: "Ada",
 *   tags: Expression.Structural.list(String, ["a"]),
 * });
 * const value = Value.Structural.struct({
 *   name: "Ada",
 *   tags: Value.Structural.list(String, ["a"]),
 * });
 *
 * assert.equal(
 *   JExpr.Type.compile(Result.getOrThrow(TypeExpression.toType(rowType))),
 *   "(`name`: ::`kernel`::`type`::`String`, `tags`: ::`kernel`::`type`::`List`<::`kernel`::`type`::`String`>)",
 * );
 * assert.deepEqual(Result.getOrThrow(Expression.toJExpr(expression)), {
 *   "#struct": {
 *     "`name`": { "#literal": "Ada" },
 *     "`tags`": {
 *       "#list": [{ "#literal": "a" }],
 *       "#type": "::`kernel`::`type`::`List`<::`kernel`::`type`::`String`>",
 *     },
 *   },
 * });
 * assert.deepEqual(Result.getOrThrow(Value.toJExpr(value)), {
 *   "#struct": {
 *     "`name`": { "#literal": "Ada" },
 *     "`tags`": { "#list": [{ "#literal": "a" }] },
 *   },
 * });
 * ```
 *
 * @since 0.1.0
 * @module
 */
// oxlint-disable max-lines -- shared shorthand types, vocabulary contracts and examples live together as the reference home for all three bound vocabularies
import type * as $Value from "../Value.js";
import type * as Inputs from "./Inputs.js";
import type * as TypeExpression from "./TypeExpression.js";
import type { ReadonlyRecord } from "effect/Record";

/**
 * Maps a grammar's leaves to HashQL descriptors, input requirements and returned handles.
 *
 * Each bound vocabulary fixes `G` to one grammar: {@link @local/hashql#Program.Expression.Grammar | `Expression.Grammar`}, {@link @local/hashql#Program.Value.Grammar | `Value.Grammar`} or {@link TypeExpression.Grammar | `TypeExpression.Grammar`}. Signatures on {@link Vocabulary} and {@link Collections} read that grammar through {@link Kind}, substituting `Target` with the HashQL type descriptor and `Host` with the caller's argument type before projecting one of the members below.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Grammar {
  /** Parameter slot that {@link Kind} fills with the HashQL type descriptor. */
  // `unknown` rather than `Type.Any` so intersecting `G` with `{ readonly Target: T }` reduces cleanly to `T`.
  // oxlint-disable-next-line typescript/no-restricted-types -- `Kind` intersects it with the descriptor
  readonly Target: unknown;

  /** Parameter slot that {@link Kind} fills with the caller's shorthand argument type. */
  // oxlint-disable-next-line typescript/no-restricted-types -- a grammar reads any host value
  readonly Host: unknown;

  /** Non-structural leaves accepted for `Target`. */
  // oxlint-disable-next-line typescript/no-restricted-types -- each grammar narrows its leaves
  readonly Leaf: unknown;

  /** Erased union of every leaf the grammar accepts. */
  // oxlint-disable-next-line typescript/no-restricted-types -- each grammar narrows its leaves
  readonly Any: unknown;

  /** HashQL type descriptor inferred from a leaf in `Host`. */
  readonly Type: Type.Any;

  /** Input requirements contributed by a leaf in `Host`. */
  // oxlint-disable-next-line typescript/no-restricted-types -- only the expression grammar has input requirements
  readonly Inputs: unknown;

  /** Handle returned when constructing `Target` from `Host`. */
  // oxlint-disable-next-line typescript/no-restricted-types -- each grammar returns its own handle
  readonly Handle: unknown;

  /** Trailing annotation parameter tuple accepted by `struct` and `tuple`, empty when the grammar takes no annotations. */
  // oxlint-disable-next-line typescript/no-restricted-types -- each grammar decides its annotation tuple
  readonly Annotation: readonly unknown[];

  /** How {@link Value.Exact} matches shorthand against a requested descriptor. A value of one union member is a value of the union, so `"Subsumption"` accepts shorthand for a member of a {@link Type.Union} and any shorthand for {@link Type.Unknown}. A definition of one member defines only that member, so `"Identity"` requires the shorthand to denote the descriptor itself. */
  readonly Match: "Subsumption" | "Identity";

  /** Whether a {@link @local/hashql#Value.List | `Value.List`} stands for a list and a {@link @local/hashql#Value.Dict | `Value.Dict`} for a dictionary, as a record does for a struct. */
  readonly Collections: boolean;
}

/**
 * Evaluates member `K` of grammar `G` for descriptor `T` and host argument `H`.
 *
 * Signatures on {@link Vocabulary} and {@link Collections} use `Kind` to compute the concrete leaf, annotation or handle type for one bound grammar.
 *
 * @category Utility Types
 * @since 0.1.0
 */
export type Kind<G extends Grammar, K extends keyof Grammar, T, H> = (G & {
  readonly Target: T;
  readonly Host: H;
})[K];

// oxlint-disable-next-line typescript/no-restricted-types -- the host slot plays no part here
type Leaf<G extends Grammar> = Kind<G, "Any", Type.Any, unknown>;

/**
 * Type shorthand accepted wherever the SDK expects a HashQL type.
 *
 * Accepts a type expression, a supported primitive constructor (`BigInt`, `Number`, `String`, `Boolean`), a tuple of definitions or a record of field definitions. Arrays denote tuples, not lists. Each array needs a statically known length, and {@link Definition.Checked} rejects one without it. Use a specialized generic type constructor such as {@link @local/hashql#Program.Prelude.builtin | `Prelude.builtin.types.List`} for lists and dictionaries. Annotations, {@link @local/hashql#Program.Expression.input | `Expression.input`}, {@link @local/hashql#Program.Expression.as | `Expression.as`}, {@link Collections.list | `list`}, {@link Collections.dict | `dict`} and {@link TypeExpression.Structural."type" | `TypeExpression.Structural.type`} all accept this shorthand.
 *
 * @category Models
 * @since 0.1.0
 */
export type Definition = Value.Any<TypeExpression.Grammar>;

export declare namespace Definition {
  /**
   * Resolves type shorthand `D` to its HashQL type descriptor without widening fields or tuple positions.
   *
   * Distributes over unions of shorthand alternatives, retaining every possible descriptor. Inputs outside {@link Definition} resolve to `never`.
   */
  export type Type<D> = Value.Type<TypeExpression.Grammar, D>;

  /**
   * Type shorthand `D`, checked so every array in it has a statically known length.
   *
   * An array of definitions denotes a tuple with one type per position, so an open-ended array such as `StringConstructor[]` names no tuple type. Evaluates to `D` when every array at any depth is a fixed-length tuple, as {@link Value.FixedLength} decides, and to `never` otherwise. Every parameter that takes a definition has this type. A generic function that forwards a definition of its own type parameter gives its parameter this type too.
   */
  export type Checked<D> = D & Value.FixedLength<TypeExpression.Grammar, D>;
}

/** Any host object. The checks read a record's own keys, because a TypeScript interface has no string index signature. */
// oxlint-disable-next-line typescript/no-restricted-types -- the checks read each field on its own
type HostObject = object;

interface Fields<G extends Grammar> extends ReadonlyRecord<
  string,
  Value.Any<G>
> {}

// A type the walk is currently inside of. `Path` is a union of these, and the walk skips a type that is already on it, which is what ends it on a recursive type. `V` is both parameter and return to make it invariant, otherwise the walk would also skip a subtype of a type on the path.
interface Entered<V> {
  readonly type: (value: V) => V;
}

interface AnyList<G extends Grammar> extends $Value.List<Value.Any<G>> {}

interface AnyDict<G extends Grammar> extends $Value.Dict<
  Value.Any<G>,
  Value.Any<G>
> {}

type Collection<G extends Grammar, C> = [G["Collections"]] extends [true]
  ? C
  : never;

type Positions<G extends Grammar, Ts extends readonly Type.Any[], Path> = {
  readonly [K in keyof Ts]: ValueWithin<G, Ts[K], Path>;
};

// TypeScript resolves the fields of a struct when something reads them and the positions of a tuple at once, so only a tuple descriptor that contains itself needs the path. The members of a list or a dictionary start a new path, which keeps the positions of a tuple that holds a list of itself.
type ValueWithin<G extends Grammar, T extends Type.Any, Path> =
  // oxlint-disable-next-line typescript/no-restricted-types -- the host slot plays no part here
  | Kind<G, "Leaf", T, unknown>
  | (T extends Type.Struct<infer F>
      ? // A primitive never stands for a struct, not even one with no fields.
        { readonly [K in keyof F]: Value<G, F[K]> } & HostObject
      : T extends Type.Tuple.Any
        ? [Entered<T>] extends [Path]
          ? readonly Value.Any<G>[]
          : Positions<G, T["fields"], Path | Entered<T>>
        : T extends Type.List<infer U>
          ? Collection<G, $Value.List<Value<G, U>>>
          : T extends Type.Dict<infer K, infer V>
            ? Collection<G, $Value.Dict<Value<G, K>, Value<G, V>>>
            : [G["Match"]] extends ["Subsumption"]
              ? T extends Type.Union<infer Ts extends readonly Type.Any[]>
                ? ValueWithin<G, Ts[number], Path>
                : T extends Type.Unknown
                  ? Value.Any<G>
                  : never
              : never);

/**
 * Shorthand accepted by grammar `G` for the HashQL descriptor `T`.
 *
 * Accepts any leaf of `G` matching `T`, a record of matching field shorthand for a {@link Type.Struct}, and a positional array for a {@link Type.Tuple}. Where the grammar's {@link Grammar.Match | `Match`} is `"Subsumption"`, a {@link Type.Union} also accepts shorthand for any member type, and {@link Type.Unknown} accepts any shorthand of `G`. Lists, dictionaries and nominal ({@link Type.Opaque}) types have no plain-record or plain-array shorthand and require a matching handle leaf. Where the grammar's {@link Grammar.Collections | `Collections`} is `true`, a {@link Type.List} also accepts a {@link @local/hashql#Value.List | `Value.List`} and a {@link Type.Dict} a {@link @local/hashql#Value.Dict | `Value.Dict`}, whose members are shorthand for the element types.
 *
 * For a tuple descriptor that contains itself, this type accepts any array at the position where the descriptor repeats. {@link Value.Exact} still checks that position.
 *
 * @category Models
 * @since 0.1.0
 */
export type Value<G extends Grammar, T extends Type.Any> = ValueWithin<
  G,
  T,
  never
>;

type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// One boolean per host alternative of `V`, so a union of results holds `false` when any alternative fails. Assignability between the alternatives cannot decide this, because a struct with an extra field is assignable to the struct without it.
// oxlint-disable-next-line typescript/no-restricted-types -- `unknown` matches every alternative, so the conditional only distributes
type Matches<G extends Grammar, T extends Type.Any, V, Path> = V extends unknown
  ? MatchesAlternative<G, T, V, Path>
  : never;

// Matching a recursive descriptor against a recursive host type arrives at the same pair of them again. We answer `true` there, because the pair only fails if something else inside it fails.
type MatchesAll<G extends Grammar, T extends Type.Any, V, Path> = [
  Entered<readonly [T, V]>,
] extends [Path]
  ? true
  : [Matches<G, T, V, Path | Entered<readonly [T, V]>>] extends [true]
    ? true
    : false;

type MatchesEach<G extends Grammar, M, V, Path> = M extends Type.Any
  ? MatchesAll<G, M, V, Path>
  : never;

type MatchesMember<G extends Grammar, T extends Type.Any, V, Path> = [
  T,
] extends [Type.Union<infer Ts extends readonly Type.Any[]>]
  ? true extends MatchesEach<G, Ts[number], V, Path>
    ? true
    : false
  : false;

// A descriptor whose positions have no static length names no arity, so no shorthand matches it.
type MatchesPositions<G extends Grammar, Ts, V, Path> = Ts extends readonly [
  infer Head extends Type.Any,
  ...infer Tail,
]
  ? V extends readonly [infer First, ...infer Rest]
    ? [MatchesAll<G, Head, First, Path>] extends [true]
      ? MatchesPositions<G, Tail, Rest, Path>
      : false
    : false
  : Ts extends readonly []
    ? V extends readonly []
      ? true
      : false
    : false;

type MatchesFields<G extends Grammar, F, V, Path> = [
  Exclude<keyof V, keyof F>,
] extends [never]
  ? [Exclude<keyof F, keyof V>] extends [never]
    ? [
        {
          readonly [K in keyof F]: K extends keyof V
            ? F[K] extends Type.Any
              ? MatchesAll<G, F[K], V[K], Path>
              : false
            : false;
        }[keyof F],
      ] extends [true]
      ? true
      : false
    : false
  : false;

// `Type.Unknown` accepts any shorthand, which a `Date` or a `Map` is not.
type Subsumes<G extends Grammar, T extends Type.Any, V, Path> = [
  G["Match"],
] extends ["Subsumption"]
  ? [T] extends [Type.Unknown]
    ? [V] extends [Value.Any<G>]
      ? true
      : false
    : MatchesMember<G, T, V, Path>
  : false;

// Only a leaf compares descriptors. A struct or tuple descriptor inferred from a host union would compare as mutual with the target while one alternative carries an extra field.
type MatchesAlternative<G extends Grammar, T extends Type.Any, V, Path> =
  V extends Leaf<G>
    ? [Mutual<T, Value.Type<G, V>>] extends [true]
      ? true
      : Subsumes<G, T, V, Path>
    : [T] extends [Type.Union.Any | Type.Unknown]
      ? Subsumes<G, T, V, Path>
      : V extends $Value.List<infer M>
        ? [T] extends [Type.List<infer U>]
          ? MatchesAll<G, U, M, Path>
          : false
        : V extends $Value.Dict<infer HK, infer HV>
          ? [T] extends [Type.Dict<infer K, infer U>]
            ? [MatchesAll<G, K, HK, Path>, MatchesAll<G, U, HV, Path>] extends [
                true,
                true,
              ]
              ? true
              : false
            : false
          : // oxlint-disable-next-line typescript/no-restricted-types -- an array of any elements, each matched on its own
            V extends readonly unknown[]
            ? [T] extends [Type.Tuple.Any]
              ? MatchesPositions<G, T["fields"], V, Path>
              : false
            : V extends HostObject
              ? [T] extends [Type.Struct<infer F>]
                ? MatchesFields<G, F, V, Path>
                : false
              : false;

type OpenArray<G extends Grammar, V, Path> = [Value.Any<G>] extends [V]
  ? false
  : V extends Leaf<G>
    ? false
    : [Entered<V>] extends [Path]
      ? false
      : V extends $Value.List<infer M>
        ? OpenArray<G, M, Path | Entered<V>>
        : V extends $Value.Dict<infer HK, infer HV>
          ? OpenArray<G, HK | HV, Path | Entered<V>>
          : // oxlint-disable-next-line typescript/no-restricted-types -- an array of any elements, each checked on its own
            V extends readonly unknown[]
            ? number extends V["length"]
              ? true
              : OpenArrays<G, V, Path | Entered<V>>[number]
            : V extends HostObject
              ? {
                  readonly [K in keyof V]: OpenArray<
                    G,
                    V[K],
                    Path | Entered<V>
                  >;
                }[keyof V]
              : false;

// oxlint-disable-next-line typescript/no-restricted-types -- an array of any elements, each checked on its own
type OpenArrays<G extends Grammar, V extends readonly unknown[], Path> = {
  readonly [K in keyof V]: OpenArray<G, V[K], Path>;
};

// Mapped tuple types preserve tuple structure only when mapping over a type parameter.
// oxlint-disable-next-line typescript/no-restricted-types -- an array of any elements, each typed on its own
type PositionTypes<G extends Grammar, V extends readonly unknown[]> = {
  readonly [K in keyof V]: Value.Type<G, V[K]>;
};

// Narrows a field to a leaf or an object, which every shorthand is. We need to do this via a generic, as otherwise typescript will not terminate type checking.
type Bounded<G extends Grammar, V> = Extract<V, Leaf<G> | HostObject>;

type RequirementsWithin<G extends Grammar, V, Path> = [Value.Any<G>] extends [V]
  ? Inputs.Erased
  : Inputs.Conservative<RequirementAlternatives<G, V, Path>>;

type MemberRequirements<G extends Grammar, M, Path> = [M] extends [never]
  ? Inputs.Empty
  : Inputs.Conservative<RequirementsWithin<G, M, Path>>;

type RequirementAlternatives<G extends Grammar, V, Path> =
  V extends Leaf<G>
    ? Kind<G, "Inputs", Type.Any, V>
    : [Entered<V>] extends [Path]
      ? Inputs.Empty
      : V extends $Value.List<infer M>
        ? MemberRequirements<G, M, Path | Entered<V>>
        : V extends $Value.Dict<infer HK, infer HV>
          ? MemberRequirements<G, HK | HV, Path | Entered<V>>
          : V extends readonly [infer Head, ...infer Tail]
            ? Inputs.Conservative<
                Inputs.Merge<
                  RequirementsWithin<G, Head, Path | Entered<V>>,
                  RequirementsWithin<G, Tail, Path | Entered<V>>
                >
              >
            : V extends readonly (infer M)[]
              ? MemberRequirements<G, M, Path | Entered<V>>
              : V extends HostObject
                ? [keyof V] extends [never]
                  ? Inputs.Empty
                  : Inputs.Conservative<
                      {
                        [K in keyof V]: RequirementsWithin<
                          G,
                          Bounded<G, V[K]>,
                          Path | Entered<V>
                        >;
                      }[keyof V]
                    >
                : Inputs.Empty;

export declare namespace Value {
  /** Any shorthand accepted by grammar `G`: a leaf, or leaves nested recursively in arrays and field records. */
  export type Any<G extends Grammar> =
    | Leaf<G>
    | readonly Any<G>[]
    | Fields<G>
    | Collection<G, AnyList<G> | AnyDict<G>>;

  /**
   * Infers the HashQL type descriptor of shorthand `V` in grammar `G` without widening.
   *
   * Arrays infer positional {@link Type.Tuple} descriptors and records infer {@link Type.Struct} descriptors. A {@link @local/hashql#Value.List | `Value.List`} infers a {@link Type.List} and a {@link @local/hashql#Value.Dict | `Value.Dict`} a {@link Type.Dict}, each from the type of its members. Distributes over TypeScript unions, keeping every host-side alternative's descriptor.
   */
  export type Type<G extends Grammar, V> =
    V extends Leaf<G>
      ? Kind<G, "Type", Type.Any, V>
      : V extends $Value.List<infer M>
        ? Type.List<Type<G, M>>
        : V extends $Value.Dict<infer HK, infer HV>
          ? Type.Dict<Type<G, HK>, Type<G, HV>>
          : // oxlint-disable-next-line typescript/no-restricted-types -- an array of any elements, each typed on its own
            V extends readonly unknown[]
            ? { readonly _tag: "Tuple"; readonly fields: PositionTypes<G, V> }
            : V extends HostObject
              ? Type.Struct<{ readonly [K in keyof V]: Type<G, V[K]> }>
              : never;

  /**
   * Constrains `V` to match `T` without dropping extra struct fields or widening tuple positions.
   *
   * Plain TypeScript assignability would let `{ count: 1n, extra: true }` satisfy `{ count: bigint }` while omitting `extra` from the resulting HashQL descriptor. `Exact` evaluates to `V` when every host-side alternative of `V` matches `T`, and to `never` otherwise. A leaf matches when its descriptor and `T` are mutually assignable, and a record or array matches a struct or tuple field by field and position by position, applying the same rules at every depth. Where the grammar's {@link Grammar.Match | `Match`} is `"Subsumption"`, any shorthand also matches {@link Type.Unknown}, and shorthand matches a {@link Type.Union} when it matches one of its members.
   */
  export type Exact<G extends Grammar, T extends Type.Any, V> = [
    Matches<G, T, V, never>,
  ] extends [true]
    ? V
    : never;

  /**
   * Constrains `V` so every array in it has a statically known length.
   *
   * Tuple descriptors record one type per position, so an open-ended array such as `readonly string[]` has no positional descriptor. A {@link @local/hashql#Value.List | `Value.List`} or a {@link @local/hashql#Value.Dict | `Value.Dict`} holds any number of members, each of which has to pass. Evaluates to `unknown` (leaving an intersection `V & FixedLength<G, V>` unchanged) when every array at any depth and in every union arm is a fixed-length tuple, and to `never` otherwise. Passes for the erased {@link Any}, whose array shapes are statically unknown.
   */
  export type FixedLength<G extends Grammar, V> = [
    OpenArray<G, V, never>,
  ] extends [false]
    ? // oxlint-disable-next-line typescript/no-restricted-types -- unknown is the identity of an accepted intersection constraint
      unknown
    : never;

  /**
   * Combines the input requirements contributed by every leaf in `V`.
   *
   * When `V` is a TypeScript union of host-side alternatives, the arms may require different inputs even when they share one HashQL type. The result conservatively requires the inputs of every alternative, including inputs inside nested records and tuples. Passing the erased {@link Any} yields {@link Inputs.Erased}, because an erased value cannot expose which inputs it needs.
   */
  export type Requirements<G extends Grammar, V> = RequirementsWithin<
    G,
    V,
    never
  >;
}

type Annotated<G extends Grammar, V, A> = A extends readonly [infer D]
  ? Definition.Type<D>
  : Value.Type<G, V>;

type ExactMembers<G extends Grammar, T extends Type.Any, V> = {
  readonly [K in keyof V]: Value.Exact<G, T, V[K]>;
};

// A mapped check distributes over a union of arrays, and an alternative whose members carry an extra field is assignable to the checked alternative without it. Deciding every alternative first and returning only the failing ones' mapped checks rejects the union, with the error at the member.
type FailingValues<
  G extends Grammar,
  T extends Type.Any,
  V,
> = V extends readonly (infer M)[]
  ? MatchesAll<G, T, M, never> extends true
    ? never
    : ExactMembers<G, T, V>
  : never;

type ExactValues<G extends Grammar, T extends Type.Any, V> = [
  FailingValues<G, T, V>,
] extends [never]
  ? V
  : FailingValues<G, T, V>;

type Entries<G extends Grammar> =
  | readonly (readonly [Value.Any<G>, Value.Any<G>])[]
  | ReadonlyRecord<string, Value.Any<G>>;

// A union of pairs checks as one pair, so a failing alternative fails the entry. The positions are read by index because inference reduces a union of members to their common supertype.
type ExactEntry<
  G extends Grammar,
  K extends Type.Any,
  V extends Type.Any,
  // oxlint-disable-next-line typescript/no-restricted-types -- a pair of shorthand of any kind
  E extends readonly [unknown, unknown],
> = readonly [Value.Exact<G, K, E[0]>, Value.Exact<G, V, E[1]>];

// A record's keys become string literals, so record entries require `K` to accept `string`.
type CheckedEntries<
  G extends Grammar,
  K extends Type.Any,
  V extends Type.Any,
  E,
> = E extends readonly (readonly [Value.Any<G>, Value.Any<G>])[]
  ? {
      readonly [P in keyof E]: ExactEntry<
        G,
        K,
        V,
        // oxlint-disable-next-line typescript/no-restricted-types -- narrows the mapped element back to a pair
        Extract<E[P], readonly [unknown, unknown]>
      >;
    }
  : E extends ReadonlyRecord<string, Value.Any<G>>
    ? [Value.Exact<G, K, string>] extends [never]
      ? never
      : { readonly [P in keyof E]: Value.Exact<G, V, E[P]> }
    : never;

type EntriesMatch<
  G extends Grammar,
  K extends Type.Any,
  V extends Type.Any,
  E,
> = E extends readonly (readonly [Value.Any<G>, Value.Any<G>])[]
  ? [
      MatchesAll<G, K, E[number][0], never>,
      MatchesAll<G, V, E[number][1], never>,
    ] extends [true, true]
    ? true
    : false
  : [
        MatchesAll<G, K, string, never>,
        MatchesAll<G, V, E[keyof E], never>,
      ] extends [true, true]
    ? true
    : false;

// Decided per alternative of `E` and over every entry at once, as `FailingValues` does for list members. A failing record's check can itself be `never`, so it travels in a one-element tuple to stay apart from a passing alternative.
type FailingEntries<
  G extends Grammar,
  K extends Type.Any,
  V extends Type.Any,
  E,
  // oxlint-disable-next-line typescript/no-restricted-types -- `unknown` matches every alternative, so the conditional only distributes
> = E extends unknown
  ? EntriesMatch<G, K, V, E> extends true
    ? never
    : readonly [CheckedEntries<G, K, V, E>]
  : never;

type ExactEntries<
  G extends Grammar,
  K extends Type.Any,
  V extends Type.Any,
  E,
> = [FailingEntries<G, K, V, E>] extends [never]
  ? E
  : FailingEntries<G, K, V, E>[0];

// oxlint-disable-next-line typescript/no-restricted-types -- the host slot plays no part here
type Annotation<G extends Grammar> = Kind<G, "Annotation", Type.Any, unknown>;

/**
 * Shared structural constructors for one grammar: recognition, exact-type lowering, structs and tuples.
 *
 * {@link @local/hashql#Program.Expression.Structural | `Expression.Structural`}, {@link @local/hashql#Program.Value.Structural | `Value.Structural`} and {@link TypeExpression.Structural | `TypeExpression.Structural`} implement this contract. Every constructor returns a handle of grammar `G` and stores construction failures inside that handle instead of throwing. Read the syntax or stored failure through the grammar's extractor ({@link @local/hashql#Program.Expression.toJExpr | `Expression.toJExpr`}, {@link @local/hashql#Program.Value.toJExpr | `Value.toJExpr`} or {@link TypeExpression.toType | `TypeExpression.toType`}).
 *
 * {@link Value.Exact}, {@link Value.FixedLength} and {@link Definition.Checked} are compile-time TypeScript checks. Runtime validation checks syntax, field identifiers, duplicate field names and nested handle failures, and rejects an array or record that contains itself, while the HashQL compiler checks the emitted program's types. Records contribute enumerable own string keys in JavaScript property order (skipping inherited, non-enumerable and symbol properties).
 *
 * @category Models
 * @since 0.1.0
 */
export interface Vocabulary<G extends Grammar> {
  /**
   * Recognizes host values that match the recursive shape of grammar `G`'s shorthand.
   *
   * Traverses enumerable own string-keyed properties of arrays and plain records (`Object.prototype` or `null` prototype), testing each leaf against grammar `G`'s leaf predicate. Where the grammar's {@link Grammar.Collections | `Collections`} is `true`, it also traverses the members of a {@link @local/hashql#Value.List | `Value.List`} and the keys and values of a {@link @local/hashql#Value.Dict | `Value.Dict`}. Rejects other host instances such as `Map`, `Set` or `Date`, and an array or record that contains itself. Does not validate struct field names, stored handle syntax or non-finite numbers. Those failures appear when lowering.
   */
  // oxlint-disable-next-line typescript/no-restricted-types -- the guard accepts unchecked host values
  readonly isValue: (value: unknown) => value is Value.Any<G>;

  /**
   * Constructs a handle for the explicitly requested HashQL descriptor `T` from matching shorthand.
   *
   * Curried as `value<T>()(input)` so the caller names `T` explicitly while TypeScript infers `input` and checks it with {@link Value.Exact}. Rejects extra struct fields and mismatched tuple positions at compile time without validating `input` against `T` at runtime. In the expression grammar, retains input requirements from every nested expression and host-side union arm. Invalid field names, duplicate field names, non-finite numbers and failed nested handles stay stored in the returned handle.
   *
   * @example <caption>Construct a typed record from host values.</caption>
   * ```ts
   * import assert from "node:assert/strict";
   * import { Program } from "@local/hashql";
   * import type { Type } from "@local/hashql";
   * import { Result } from "effect";
   *
   * const { Expression } = Program;
   * type Account = Type.Struct<{
   *   readonly name: Type.PrimitiveString;
   *   readonly active: Type.PrimitiveBoolean;
   * }>;
   * const account = Expression.Structural.value<Account>()({
   *   name: "Ada",
   *   active: true,
   * });
   * assert.deepEqual(Result.getOrThrow(Expression.toJExpr(account)), {
   *   "#struct": {
   *     "`name`": { "#literal": "Ada" },
   *     "`active`": { "#literal": true },
   *   },
   * });
   * ```
   */
  readonly value: <T extends Type.Any>() => <const V extends Value<G, T>>(
    input: V & Value.Exact<G, T, V>,
  ) => Kind<G, "Handle", T, V>;

  /**
   * Constructs a struct handle from a record of field shorthand.
   *
   * Each field's descriptor comes from its member shorthand, and every array at any depth must satisfy {@link Value.FixedLength}. A key is the name of its field. Keys that are not names, two keys HashQL reads as one name (canonically equivalent Unicode spellings) and nested handle failures stay stored in the returned handle.
   *
   * In grammars whose `Annotation` accepts a trailing {@link Definition} (`Expression` and `Value`), passing a type overrides the returned handle's descriptor without checking the fields against it. `Expression.Structural.struct` emits `#type` for the HashQL compiler to check. `Value.Structural.struct` keeps the annotation for TypeScript alone and emits no `#type`, though an invalid definition still fails the handle. `TypeExpression.Structural.struct` accepts no annotation.
   *
   * @example <caption>Infer a record's fields, project one, and widen a struct with an annotation.</caption>
   * ```ts
   * import assert from "node:assert/strict";
   * import { JExpr, Program } from "@local/hashql";
   * import { Result } from "effect";
   *
   * const { Expression } = Program;
   * const account = Expression.Structural.struct({ name: "Ada", active: true });
   * assert.equal(
   *   JExpr.compile(Result.getOrThrow(Expression.toJExpr(account.active))),
   *   '["::kernel::special_form::access",{"#struct":{"`name`":{"#literal":"Ada"},"`active`":{"#literal":true}}},"`active`"]',
   * );
   *
   * const widened = Expression.Structural.struct(
   *   { count: 1n },
   *   { count: Number },
   * );
   * assert.equal(
   *   JExpr.compile(Result.getOrThrow(Expression.toJExpr(widened))),
   *   '{"#struct":{"`count`":{"#literal":1}},"#type":"(`count`: ::`kernel`::`type`::`Number`)"}',
   * );
   * ```
   */
  readonly struct: <const V extends Fields<G>, const A extends Annotation<G>>(
    fields: V & Value.FixedLength<G, V>,
    ...annotation: Definition.Checked<A>
  ) => Kind<G, "Handle", Annotated<G, V, A>, V>;

  /**
   * Constructs a fixed-length tuple handle from an array of positional shorthand.
   *
   * Preserves each position's descriptor without collapsing positions into an element union. The outer array and every nested array must have a statically known length with required positions. Use {@link Collections.list | `list`} for variable-length collections. Failure storage and trailing type annotations follow {@link Vocabulary.struct | `struct`}.
   *
   * @example <caption>Build a tuple with positional types.</caption>
   * ```ts
   * import assert from "node:assert/strict";
   * import { JExpr, Program } from "@local/hashql";
   * import { Result } from "effect";
   *
   * const { Expression } = Program;
   * const pair = Expression.Structural.tuple([1n, "x"]);
   * assert.equal(
   *   JExpr.compile(Result.getOrThrow(Expression.toJExpr(pair))),
   *   '{"#tuple":[{"#literal":1},{"#literal":"x"}]}',
   * );
   * ```
   */
  readonly tuple: <
    const V extends readonly Value.Any<G>[],
    const A extends Annotation<G>,
  >(
    members: V & Value.FixedLength<G, V>,
    ...annotation: Definition.Checked<A>
  ) => Kind<G, "Handle", Annotated<G, V, A>, V>;
}

/**
 * Extends {@link Vocabulary} with `list` and `dict`, whose element types a {@link Definition} states explicitly.
 *
 * {@link @local/hashql#Program.Expression.Structural | `Expression.Structural`} and {@link @local/hashql#Program.Value.Structural | `Value.Structural`} implement this contract. Explicit definitions check every element without widening from the supplied values and type empty collections too. `Expression.Structural` emits `#type` for the collection; `Value.Structural` emits no `#type`, while still validating each definition as type syntax so an invalid definition fails the returned handle.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Collections<G extends Grammar> extends Vocabulary<G> {
  /**
   * Constructs a list handle with an explicit element {@link Definition}.
   *
   * Checks every member against `definition` with {@link Value.Exact}, rejecting extra struct fields and mismatched types without widening. A nested host array still denotes a tuple, so a list of lists requires nested `list` calls. Failures from `definition` or any member stay stored in the returned handle. `Expression.Structural.list` emits `#type`, including for empty lists. `Value.Structural.list` emits `#list` alone.
   *
   * @example <caption>Build non-empty and empty lists in both collection grammars.</caption>
   * ```ts
   * import assert from "node:assert/strict";
   * import { JExpr, Program } from "@local/hashql";
   * import { Result } from "effect";
   *
   * const { Expression, Value } = Program;
   * const emitExpr = (list: Program.Expression.Expression.Any) =>
   *   JExpr.compile(Result.getOrThrow(Expression.toJExpr(list)));
   *
   * assert.equal(
   *   emitExpr(Expression.Structural.list(BigInt, [1n, 2n])),
   *   '{"#list":[{"#literal":1},{"#literal":2}],"#type":"::`kernel`::`type`::`List`<::`kernel`::`type`::`Integer`>"}',
   * );
   * assert.equal(
   *   emitExpr(Expression.Structural.list(BigInt, [])),
   *   '{"#list":[],"#type":"::`kernel`::`type`::`List`<::`kernel`::`type`::`Integer`>"}',
   * );
   * assert.equal(
   *   JExpr.compile(
   *     Result.getOrThrow(Value.toJExpr(Value.Structural.list(BigInt, [1n, 2n]))),
   *   ),
   *   '{"#list":[{"#literal":1},{"#literal":2}]}',
   * );
   * ```
   */
  readonly list: <
    const D extends Definition,
    const V extends readonly Value.Any<G>[],
  >(
    definition: Definition.Checked<D>,
    members: V & ExactValues<G, NoInfer<Definition.Type<D>>, V>,
  ) => Kind<G, "Handle", Type.List<Definition.Type<D>>, V>;

  /**
   * Constructs a dictionary handle with explicit key and value {@link Definition}s.
   *
   * Accepts either an array of `[key, value]` pairs or, when `key` accepts strings, a plain record whose enumerable own string keys become string literals in JavaScript property order (integer-like keys first). Record keys need not be HashQL identifiers and may hold arbitrary text. Checks keys and values independently with {@link Value.Exact}, retains input requirements from both in the expression grammar, and stores failures from either definition or any entry in the returned handle. `Expression.Structural.dict` emits `#type`, including for empty dictionaries. `Value.Structural.dict` emits `#dict` alone.
   *
   * @example <caption>Build a dictionary from a record or from entry pairs.</caption>
   * ```ts
   * import assert from "node:assert/strict";
   * import { JExpr, Program } from "@local/hashql";
   * import { Result } from "effect";
   *
   * const { Expression } = Program;
   * const emit = (dict: Program.Expression.Expression.Any) =>
   *   JExpr.compile(Result.getOrThrow(Expression.toJExpr(dict)));
   *
   * assert.equal(
   *   emit(Expression.Structural.dict(String, BigInt, { "first item": 1n })),
   *   '{"#dict":[[{"#literal":"first item"},{"#literal":1}]],"#type":"::`kernel`::`type`::`Dict`<::`kernel`::`type`::`String`, ::`kernel`::`type`::`Integer`>"}',
   * );
   * assert.equal(
   *   emit(Expression.Structural.dict(BigInt, String, [[1n, "first"]])),
   *   '{"#dict":[[{"#literal":1},{"#literal":"first"}]],"#type":"::`kernel`::`type`::`Dict`<::`kernel`::`type`::`Integer`, ::`kernel`::`type`::`String`>"}',
   * );
   * ```
   */
  readonly dict: <
    const K extends Definition,
    const D extends Definition,
    const E extends Entries<G>,
  >(
    key: Definition.Checked<K>,
    definition: Definition.Checked<D>,
    entries: E &
      ExactEntries<
        G,
        NoInfer<Definition.Type<K>>,
        NoInfer<Definition.Type<D>>,
        E
      >,
  ) => Kind<G, "Handle", Type.Dict<Definition.Type<K>, Definition.Type<D>>, E>;
}
