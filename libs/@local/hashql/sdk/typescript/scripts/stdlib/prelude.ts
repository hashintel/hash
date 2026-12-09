/**
 * Builds the prelude's scope from the imports in the standard library's manifest.
 *
 * @module
 */
import { Array, Option, Result, pipe } from "effect";

import * as Syntax from "./syntax.ts";

import type * as Manifest from "./manifest.ts";
import type * as ESTree from "@oxc-project/types";

/** A name of the prelude and the declared value it names. */
interface Binding {
  readonly name: string;
  /** The constant of the module that declares the value. */
  readonly module: string;
  readonly value: string;
}

export interface Prelude {
  /** The prelude's definition, and the scope merged from it. */
  readonly statements: readonly ESTree.Statement[];
  /** The number of names bound to a declaration. */
  readonly bound: number;
  /** The names whose module, type or value has no declaration. */
  readonly unbound: readonly Manifest.Import[];
}

const statementsOf = (bindings: readonly Binding[]): ESTree.Statement[] => [
  Syntax.constant({
    name: "preludeDefinition",
    type: Syntax.object([
      Syntax.property(
        "values",
        Syntax.object(
          Array.map(bindings, ({ name, module, value }) =>
            Syntax.property(
              name,
              Syntax.indexed({
                object: Syntax.indexed({
                  object: Syntax.typeOf(module),
                  name: "values",
                }),
                name: value,
              }),
            ),
          ),
        ),
      ),
    ]),
    init: Syntax.record([
      [
        "values",
        Syntax.record(
          Array.map(
            bindings,
            ({ name, module, value }) =>
              [
                name,
                Syntax.element({
                  object: Syntax.member(`${module}.values`),
                  name: value,
                }),
              ] as const,
          ),
        ),
      ],
    ]),
  }),
  Syntax.exported(
    Syntax.constant({
      name: "prelude",
      type: Syntax.reference("Scope.Scope", Syntax.typeOf("preludeDefinition")),
      init: Syntax.call(
        "Scope.merge",
        Syntax.member("Scope.empty"),
        Syntax.identifier("preludeDefinition"),
      ),
    }),
  ),
];

/** Binds each import whose value has a declaration. */
export const fromImports = ({
  imports,
  constantOf,
}: {
  readonly imports: readonly Manifest.Import[];
  /** The constant of the module that declares a value, and none for a value without a declaration. */
  readonly constantOf: (value: {
    readonly module: string;
    readonly name: string;
  }) => Option.Option<string>;
}): Prelude => {
  const [bindings, unbound] = Array.partition(
    imports,
    (entry): Result.Result<Binding, Manifest.Import> => {
      const { name, target } = entry;

      if (target.kind !== "value") {
        return Result.fail(entry);
      }

      return pipe(
        constantOf(target),
        Option.map((module) => ({ name, module, value: target.name })),
        Result.fromOption(() => entry),
      );
    },
  );

  return {
    statements: statementsOf(bindings),
    bound: bindings.length,
    unbound,
  };
};
