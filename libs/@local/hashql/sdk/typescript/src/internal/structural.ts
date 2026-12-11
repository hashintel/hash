/**
 * Shared runtime walk and vocabulary builder for structural shorthand grammars.
 *
 * Each grammar provides an {@link Instance} (or {@link Collection} when it supports lists and dictionaries), and {@link bind} turns it into a {@link Structural.Vocabulary}. This module imports no grammar implementation so each grammar can bind its vocabulary at load time without circular imports.
 *
 * @internal
 */
import {
  Array,
  MutableHashSet,
  Option,
  Predicate,
  Record,
  Result,
  SchemaIssue,
  pipe,
} from "effect";
import { dual } from "effect/Function";

import * as JExpr from "../JExpr/index.js";
import * as ProgramError from "../Program/ProgramError.js";
import * as Value from "../Value.js";
import { fold } from "./fold.js";

import type * as Structural from "../Program/Structural.js";
import type * as TAST from "../Program/TAST/index.js";

type Lowered<Node> = Result.Result<Node, ProgramError.Construction>;

/**
 * Grammar-specific hooks used by {@link lower} and {@link bind}.
 *
 * `isLeaf` runs before plain-object checks so handles represented as plain objects are not mistaken for struct records. Any value that is neither an array nor a plain record is also a leaf.
 */
export interface Instance<Node> {
  /** Recognizes the grammar's own handles before checking for records or tuples. */
  // oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
  readonly isLeaf: (value: unknown) => boolean;

  /** Leaf predicate used by `isValue`. */
  // oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
  readonly accepts: (value: unknown) => boolean;

  /** Lowers a leaf value to a node, or returns an existing handle failure. */
  // oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
  readonly leaf: (value: unknown) => Lowered<Node>;

  /** Decodes a record key into a struct field identifier. */
  readonly name: (key: string) => Lowered<JExpr.Ident.Ident>;

  readonly struct: (
    fields: readonly (readonly [JExpr.Ident.Ident, Node])[],
    type: TAST.TypeNode.Any | undefined,
  ) => Node;

  readonly tuple: (
    members: readonly Node[],
    type: TAST.TypeNode.Any | undefined,
  ) => Node;

  /** Lowers a type definition for trailing annotations. Omit for grammars without annotations. */
  readonly definition?: (
    definition: Structural.Definition,
  ) => Lowered<TAST.TypeNode.Any>;

  /** Builds the node of a {@link Value.List} and of a {@link Value.Dict}, neither of which carries a type definition. Omit for grammars in which neither is a value. */
  readonly host?: {
    readonly list: (members: readonly Node[]) => Node;
    readonly dict: (entries: readonly (readonly [Node, Node])[]) => Node;
  };

  /** Wraps a lowered node or failure in the grammar's handle type. */
  // oxlint-disable-next-line typescript/no-restricted-types -- each grammar returns its own handle type; `bind` restores the typed signature
  readonly handle: (node: Lowered<Node>) => unknown;
}

/** An {@link Instance} for grammars that support lists, dictionaries and type definitions. */
export interface Collection<Node> extends Instance<Node> {
  readonly definition: (
    definition: Structural.Definition,
  ) => Lowered<TAST.TypeNode.Any>;

  readonly list: (members: readonly Node[], element: TAST.TypeNode.Any) => Node;

  readonly dict: (
    entries: readonly (readonly [Node, Node])[],
    key: TAST.TypeNode.Any,
    value: TAST.TypeNode.Any,
  ) => Node;
}

/**
 * Accepts arrays and objects whose prototype is `Object.prototype` or `null`.
 *
 * Records compile from their enumerable own string keys. A `Map` or `Date` keeps its contents outside those keys and would compile to an empty struct.
 */
// oxlint-disable-next-line typescript/no-restricted-types -- the dispatch checks pass arbitrary host values, and `Object.values` reads any object
export const isTupleOrRecord = (value: unknown): value is object => {
  if (Array.isArray(value)) {
    return true;
  }

  if (!Predicate.isObject(value)) {
    return false;
  }

  return (
    Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null
  );
};

interface Named {
  readonly key: string;
  readonly name: JExpr.Ident.Ident;
}

/**
 * Checks that no two fields share a name.
 *
 * Fields compare by {@link JExpr.Ident.name}, so `+` and <code>\`+\`</code>, or the precomposed `"\u00E9"` and the combining `"e\u0301"`, are one field. Comparing names reports the later spelling through `onDuplicate` before the fields reach syntax.
 */
export const distinct: {
  (
    onDuplicate: (key: string) => ProgramError.Construction,
  ): <F extends Named>(
    fields: readonly F[],
  ) => Result.Result<readonly F[], ProgramError.Construction>;
  <F extends Named>(
    fields: readonly F[],
    onDuplicate: (key: string) => ProgramError.Construction,
  ): Result.Result<readonly F[], ProgramError.Construction>;
} = dual(
  2,
  <F extends Named>(
    fields: readonly F[],
    onDuplicate: (key: string) => ProgramError.Construction,
  ): Result.Result<readonly F[], ProgramError.Construction> => {
    const seen = MutableHashSet.empty<JExpr.Ident.Name>();
    for (const { key, name } of fields) {
      const interned = JExpr.Ident.name(name);
      if (MutableHashSet.has(seen, interned)) {
        return Result.fail(onDuplicate(key));
      }

      MutableHashSet.add(seen, interned);
    }

    return Result.succeed(fields);
  },
);

// Every key, then every value, so `dict` pairs them back up by position.
const keysThenValues = <K, V>({ entries }: Value.Dict<K, V>): (K | V)[] => [
  ...Array.map(entries, ([key]) => key),
  ...Array.map(entries, ([, value]) => value),
];

// Plain objects can also be SDK handles, so check `isLeaf` before reading own values. An array's members are its positions up to `length`, so a named property attached to it is not one of them.
const members = <Node>(
  instance: Instance<Node>,
  // oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
  value: unknown,
  // oxlint-disable-next-line typescript/no-restricted-types -- child values stay untyped until lowered
): Option.Option<readonly unknown[]> => {
  if (instance.isLeaf(value)) {
    return Option.none();
  }

  if (instance.host !== undefined && Value.isList(value)) {
    return Option.some(value.members);
  }

  if (instance.host !== undefined && Value.isDict(value)) {
    return Option.some(keysThenValues(value));
  }

  if (!isTupleOrRecord(value)) {
    return Option.none();
  }

  if (Array.isArray(value)) {
    return Option.some(value);
  }

  return Option.some(Object.values(value));
};

const struct = <Node>(
  instance: Instance<Node>,
  entries: readonly (readonly [key: string, node: Lowered<Node>])[],
  type?: TAST.TypeNode.Any,
): Lowered<Node> =>
  pipe(
    entries,
    Array.map(([key, node]) =>
      Result.all({ key: Result.succeed(key), name: instance.name(key), node }),
    ),
    Result.all,
    Result.flatMap(
      distinct((key) => ProgramError.Construction.duplicateStructField(key)),
    ),
    Result.map((fields) =>
      instance.struct(
        Array.map(fields, ({ name, node }) => [name, node]),
        type,
      ),
    ),
  );

const tuple = <Node>(
  instance: Instance<Node>,
  nodes: readonly Lowered<Node>[],
  type?: TAST.TypeNode.Any,
): Lowered<Node> =>
  Result.map(Result.all(nodes), (members) => instance.tuple(members, type));

// oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
const cyclic = (value: unknown): Lowered<never> =>
  Result.fail(
    ProgramError.Construction.invalidExpression(
      new SchemaIssue.InvalidValue(
        { message: "Expected a host value that does not contain itself" },
        value,
      ),
    ),
  );

/**
 * Returns an iterative lowering function for a grammar's host shorthand.
 *
 * Uses an explicit stack so nested values do not overflow the call stack. A tuple or record that contains itself fails to lower.
 */
export const lower =
  <Node>(instance: Instance<Node>) =>
  // oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
  (value: unknown): Lowered<Node> =>
    fold(value, {
      children: (value) =>
        Option.getOrElse(members(instance, value), Array.empty),
      // oxlint-disable-next-line typescript/no-restricted-types -- handles arbitrary host input
      combine: (value: unknown, nodes: readonly Lowered<Node>[]) => {
        if (instance.isLeaf(value)) {
          return instance.leaf(value);
        }

        if (instance.host !== undefined && Value.isList(value)) {
          return Result.map(Result.all(nodes), instance.host.list);
        }

        if (instance.host !== undefined && Value.isDict(value)) {
          return pipe(
            Result.all(nodes),
            Result.map(Array.splitAt(value.size)),
            Result.map(([keys, values]) => Array.zip(keys, values)),
            Result.map(instance.host.dict),
          );
        }

        if (!isTupleOrRecord(value)) {
          return instance.leaf(value);
        }

        if (Array.isArray(value)) {
          return tuple(instance, nodes);
        }

        return struct(instance, Array.zip(Object.keys(value), nodes));
      },
      cyclic,
    });

const guard =
  <Node>(
    instance: Instance<Node>,
    // oxlint-disable-next-line typescript/no-restricted-types -- type guard accepts unknown
  ): ((value: unknown) => boolean) =>
  // oxlint-disable-next-line typescript/no-restricted-types -- type guard accepts unknown
  (value: unknown): boolean =>
    fold(value, {
      children: (value) =>
        Option.getOrElse(members(instance, value), Array.empty),
      // oxlint-disable-next-line typescript/no-restricted-types -- type guard accepts unknown
      combine: (value: unknown, results: readonly boolean[]) =>
        Option.match(members(instance, value), {
          onNone: () => instance.accepts(value),
          onSome: () => results.every(Boolean),
        }),
      cyclic: () => false,
    });

const annotation = <Node>(
  { definition }: Instance<Node>,
  [type]: readonly (Structural.Definition | undefined)[],
): Lowered<TAST.TypeNode.Any | undefined> =>
  pipe(
    Option.all([
      Option.fromUndefinedOr(definition),
      Option.fromUndefinedOr(type),
    ]),
    Result.transposeMapOption(([lowerDefinition, definition]) =>
      lowerDefinition(definition),
    ),
    Result.map(Option.getOrUndefined),
  );

type Entries =
  // oxlint-disable-next-line typescript/no-restricted-types -- erased dictionary pairs
  | readonly (readonly [unknown, unknown])[]
  // oxlint-disable-next-line typescript/no-restricted-types -- erased dictionary record
  | Record.ReadonlyRecord<string, unknown>;

// Record keys become string literals when lowered.
// oxlint-disable-next-line typescript/no-restricted-types -- erased dictionary pairs
const pairs = (entries: Entries): readonly (readonly [unknown, unknown])[] => {
  if (Array.isArray<Entries>(entries)) {
    return entries;
  }

  return Record.toEntries(entries);
};

interface Erased {
  // oxlint-disable-next-line typescript/no-restricted-types -- erased host input
  readonly isValue: (value: unknown) => boolean;
  // oxlint-disable-next-line typescript/no-restricted-types -- erased host input and handle
  readonly value: () => (input: unknown) => unknown;
  readonly struct: (
    // oxlint-disable-next-line typescript/no-restricted-types -- erased host input
    fields: Record.ReadonlyRecord<string, unknown>,
    ...type: readonly (Structural.Definition | undefined)[]
    // oxlint-disable-next-line typescript/no-restricted-types -- erased handle
  ) => unknown;
  readonly tuple: (
    // oxlint-disable-next-line typescript/no-restricted-types -- erased host input
    members: readonly unknown[],
    ...type: readonly (Structural.Definition | undefined)[]
    // oxlint-disable-next-line typescript/no-restricted-types -- erased handle
  ) => unknown;
  readonly list?: (
    definition: Structural.Definition,
    // oxlint-disable-next-line typescript/no-restricted-types -- erased host input
    members: readonly unknown[],
    // oxlint-disable-next-line typescript/no-restricted-types -- erased handle
  ) => unknown;
  readonly dict?: (
    key: Structural.Definition,
    definition: Structural.Definition,
    entries: Entries,
    // oxlint-disable-next-line typescript/no-restricted-types -- erased handle
  ) => unknown;
}

const erased = <Node>(instance: Instance<Node> | Collection<Node>): Erased => {
  const lowered = lower(instance);

  const vocabulary: Erased = {
    isValue: guard(instance),
    value: () => (input) => instance.handle(lowered(input)),
    struct: (fields, ...type) =>
      pipe(
        annotation(instance, type),
        Result.flatMap((type) =>
          struct(
            instance,
            Array.map(Record.toEntries(fields), ([key, value]) => [
              key,
              lowered(value),
            ]),
            type,
          ),
        ),
        instance.handle,
      ),
    tuple: (members, ...type) =>
      pipe(
        annotation(instance, type),
        Result.flatMap((type) =>
          tuple(instance, Array.map(members, lowered), type),
        ),
        instance.handle,
      ),
  };

  if (!("list" in instance)) {
    return vocabulary;
  }

  return {
    ...vocabulary,
    list: (definition, members) =>
      pipe(
        {
          element: instance.definition(definition),
          members: Result.all(Array.map(members, lowered)),
        },
        Result.all,
        Result.map(({ element, members }) => instance.list(members, element)),
        instance.handle,
      ),
    dict: (key, definition, entries) =>
      pipe(
        {
          key: instance.definition(key),
          value: instance.definition(definition),
          entries: pipe(
            pairs(entries),
            Array.map(([key, value]) =>
              Result.all([lowered(key), lowered(value)]),
            ),
            Result.all,
          ),
        },
        Result.all,
        Result.map(({ key, value, entries }) =>
          instance.dict(entries, key, value),
        ),
        instance.handle,
      ),
  };
};

/** Binds a grammar instance to its {@link Structural.Vocabulary} (or {@link Structural.Collections}). */
export function bind<G extends Structural.Grammar, Node>(
  instance: Collection<Node>,
): Structural.Collections<G>;
export function bind<G extends Structural.Grammar, Node>(
  instance: Instance<Node>,
): Structural.Vocabulary<G>;
export function bind<G extends Structural.Grammar, Node>(
  instance: Instance<Node> | Collection<Node>,
): Structural.Vocabulary<G> | Structural.Collections<G> {
  // SAFETY: `erased` constructs every operation using `instance` and includes `list` and `dict` whenever `instance` is a `Collection`.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript cannot check erased runtime operations against the generic HKT signatures
  return erased(instance) as Structural.Collections<G>;
}
