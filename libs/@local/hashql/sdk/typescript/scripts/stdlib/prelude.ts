/**
 * Builds the prelude's scope from the imports in the standard library's manifest.
 *
 * @module
 */
import { Array, Option, Result, pipe } from "effect";

import * as Syntax from "./syntax.ts";

import type * as Manifest from "./manifest.ts";
import type * as ESTree from "@oxc-project/types";

interface Entry {
  readonly name: string;
  /** The interface a generic entry names: the operation of a type that takes arguments, or the signature of a generic function. */
  readonly named: Option.Option<{
    readonly node: { readonly id: { readonly name: string } };
  }>;
}

/** A module with a declaration table, and the types and values it declares. */
export interface Declared {
  readonly path: string;
  /** The name of the constant that exports the module. */
  readonly constant: string;
  readonly types: readonly Entry[];
  readonly values: readonly Entry[];
}

/** A name of the prelude and the declared module, type or value it names. */
interface Binding extends Syntax.Member {
  readonly table: "modules" | "types" | "values";
}

export interface Prelude {
  /** The prelude's definition, and the scope merged from it. */
  readonly statements: readonly Syntax.Documented<ESTree.Statement>[];
  /** The number of names bound to a declaration. */
  readonly bound: number;
  /** The names whose module, type or value has no declaration. */
  readonly unbound: readonly Manifest.Import[];
}

/** The binding of an import, and none when its target has no declaration. */
const bindingOf =
  (declared: readonly Declared[]) =>
  ({ name, target }: Manifest.Import): Option.Option<Binding> => {
    if (target.kind === "module") {
      return pipe(
        declared,
        Array.findFirst(({ path }) => path === target.path),
        Option.map(({ constant }) => ({
          name,
          table: "modules",
          type: Syntax.typeOf(constant),
          value: Syntax.identifier(constant),
        })),
      );
    }

    const table = target.kind === "type" ? "types" : "values";
    const member = (constant: string): Binding => ({
      name,
      table,
      type: Syntax.indexed({
        object: Syntax.indexed({
          object: Syntax.typeOf(constant),
          name: table,
        }),
        name: target.name,
      }),
      value: Syntax.element({
        object: Syntax.member(`${constant}.${table}`),
        name: target.name,
      }),
    });
    // A type of the prelude that takes arguments takes each of them as shorthand, so `List(String)` needs no type expression for `String`.
    const shorthand = (binding: Binding, operation: string): Binding => ({
      ...binding,
      type: Syntax.reference(
        "TypeExpression.Structural.Constructor",
        Syntax.reference(operation),
      ),
      value: Syntax.call(
        "TypeExpression.Structural.constructor",
        binding.value,
      ),
    });

    return pipe(
      declared,
      Array.findFirst(({ path }) => path === target.module),
      Option.flatMap(({ constant, [table]: entries }) =>
        pipe(
          entries,
          Array.findFirst((entry) => entry.name === target.name),
          Option.map(({ named }) =>
            pipe(
              named,
              Option.filter(() => table === "types"),
              Option.match({
                onNone: () => member(constant),
                onSome: ({ node }) => shorthand(member(constant), node.id.name),
              }),
            ),
          ),
        ),
      ),
    );
  };

const statementsOf = (
  bindings: readonly Binding[],
): Syntax.Documented<ESTree.Statement>[] => {
  const tableOf = (table: Binding["table"]): Binding[] =>
    Array.filter(bindings, (binding) => binding.table === table);
  const { type, value } = Syntax.definition({
    modules: tableOf("modules"),
    types: tableOf("types"),
    values: tableOf("values"),
  });

  return [
    Syntax.exported({
      summary:
        "The definition of the prelude: each name with the module, type or value it refers to.",
      node: Syntax.constant({ name: "preludeDefinition", type, init: value }),
    }),
    Syntax.exported({
      summary:
        "The scope of the prelude, the names a program uses without an import.",
      node: Syntax.constant({
        name: "prelude",
        type: Syntax.reference(
          "Scope.Scope",
          Syntax.typeOf("preludeDefinition"),
        ),
        init: Syntax.call(
          "Scope.merge",
          Syntax.member("Scope.empty"),
          Syntax.identifier("preludeDefinition"),
        ),
      }),
    }),
  ];
};

/** Binds each import whose module, type or value has a declaration. */
export const fromImports = ({
  imports,
  tables: declared,
}: {
  readonly imports: readonly Manifest.Import[];
  readonly tables: readonly Declared[];
}): Prelude => {
  const [bindings, unbound] = Array.partition(
    imports,
    (entry): Result.Result<Binding, Manifest.Import> =>
      pipe(
        bindingOf(declared)(entry),
        Result.fromOption(() => entry),
      ),
  );

  return {
    statements: statementsOf(bindings),
    bound: bindings.length,
    unbound,
  };
};
