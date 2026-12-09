/**
 * Builds the SDK's module declarations from the standard library's manifest.
 *
 * @module
 */
import { Array, Option, Result, String, flow, pipe } from "effect";

import * as Entries from "./entries.ts";
import * as Prelude from "./prelude.ts";
import * as Syntax from "./syntax.ts";

import type * as Manifest from "./manifest.ts";
import type * as ESTree from "@oxc-project/types";

const camel: (path: string) => string = flow(
  Entries.pascal,
  String.uncapitalize,
);

/** A module with a declaration. */
interface Table {
  readonly path: string;
  /** The name of the constant that exports the module. */
  readonly constant: string;
  /** The children that have a declaration, by their name in the module. */
  readonly modules: readonly (readonly [name: string, child: Table])[];
  readonly types: readonly Entries.Entry[];
  readonly values: readonly Entries.Entry[];
}

/** The modules that declare a type, a value or a child that does, each after its children. */
const tablesOf = (entries: readonly Entries.Entries[]): readonly Table[] =>
  // The manifest lists a module before its children, and a module's table names the constants of its children.
  Array.reduceRight(
    entries,
    Array.empty<Table>(),
    (tables, { module: { path, items }, types, values }) => {
      const modules = pipe(
        items,
        Array.filter(({ kind }) => kind === "module"),
        Array.map(({ name }) =>
          pipe(
            tables,
            Array.findFirst((table) => table.path === `${path}::${name}`),
            Option.map((child) => [name, child] as const),
          ),
        ),
        Array.getSomes,
      );

      if (
        Array.isReadonlyArrayEmpty(modules) &&
        Array.isReadonlyArrayEmpty(types) &&
        Array.isReadonlyArrayEmpty(values)
      ) {
        return tables;
      }

      return Array.append(tables, {
        path,
        constant: camel(path),
        modules,
        types,
        values,
      });
    },
  );

/** The declaration table of a module, and the module defined from it. */
const statementsOf = ({
  path,
  constant,
  modules,
  types,
  values,
}: Table): Syntax.Documented<ESTree.Statement>[] => {
  const declarations = `${constant}Declarations`;
  const declared = Array.map(
    ({ name, type, declaration }: Entries.Entry): Syntax.Member => ({
      name,
      type: Syntax.reference("Module.Declaration", type),
      value: declaration,
    }),
  );
  const { type, value } = Syntax.definition({
    modules: Array.map(modules, ([name, child]) => ({
      name,
      type: Syntax.typeOf(child.constant),
      value: Syntax.identifier(child.constant),
    })),
    types: declared(types),
    values: declared(values),
  });

  return [
    Syntax.exported({
      summary: `The declarations of the module \`${path}\`.`,
      node: Syntax.constant({ name: declarations, type, init: value }),
    }),
    Syntax.exported({
      summary: `The module \`${path}\`.`,
      node: Syntax.constant({
        name: constant,
        type: Syntax.reference("Module.Module", Syntax.typeOf(declarations)),
        init: Syntax.call(
          "Result.getOrThrow",
          Syntax.call(
            "Module.define",
            Syntax.string(path),
            Syntax.identifier(declarations),
          ),
        ),
      }),
    }),
  ];
};

const imports: readonly ESTree.Statement[] = [
  Syntax.namedImport({ name: "Result", source: "effect" }),
  Syntax.namespaceImport({
    name: "Module",
    source: "./Module.js",
    kind: "value",
  }),
  Syntax.namespaceImport({
    name: "Scope",
    source: "./Scope.js",
    kind: "value",
  }),
  Syntax.namespaceImport({ name: "Type", source: "../Type.js", kind: "type" }),
  Syntax.namespaceImport({
    name: "Expression",
    source: "./Expression.js",
    kind: "type",
  }),
  Syntax.namespaceImport({
    name: "Inputs",
    source: "./Inputs.js",
    kind: "type",
  }),
  Syntax.namespaceImport({
    name: "PreludeTypes",
    source: "./PreludeTypes.js",
    kind: "type",
  }),
  Syntax.namespaceImport({
    name: "TypeExpression",
    source: "./TypeExpression.js",
    kind: "value",
  }),
];

// The SDK builds each special form with a constructor of its own.
const specialForms = "::kernel::special_form";

export interface Declarations {
  readonly imports: readonly ESTree.Statement[];
  /** The interfaces, the modules and the prelude, in the order the printed file declares them. */
  readonly statements: readonly Syntax.Documented<ESTree.Statement>[];
  /** The number of modules with a declaration table. */
  readonly modules: number;
  /** The number of declared types. */
  readonly types: number;
  /** The number of declared values. */
  readonly values: number;
  readonly skipped: readonly Entries.Skipped[];
  readonly prelude: Prelude.Prelude;
}

/**
 * One table per module that declares a type, a value or a child module, and the prelude over those tables.
 *
 * A type or a value without a descriptor is in `skipped`. The special forms have no declaration and no name in the prelude.
 */
export const fromManifest = (lines: readonly Manifest.Line[]): Declarations => {
  const [modules, imported] = Array.partition(
    lines,
    (line): Result.Result<Manifest.Module, Manifest.Import> => {
      if (line.kind === "module") {
        return Result.succeed(line);
      }

      return Result.fail(line);
    },
  );
  const entries = pipe(
    modules,
    Array.filter(({ path }) => path !== specialForms),
    Array.map(Entries.fromModule),
  );
  const tables = tablesOf(entries);
  const interfaces = pipe(
    tables,
    Array.flatMap(({ types, values }) =>
      Array.getSomes(
        Array.map(Array.appendAll(types, values), (entry) => entry.named),
      ),
    ),
    // An alias has the path of the intrinsic it names, and an interface takes its name from that path.
    Array.dedupeWith((left, right) => left.node.id.name === right.node.id.name),
  );
  const prelude = Prelude.fromImports({
    imports: Array.filter(
      imported,
      ({ target }) =>
        target.kind === "module" || target.module !== specialForms,
    ),
    tables,
  });

  return {
    imports,
    statements: Array.flatten([
      Array.map(interfaces, Syntax.exported),
      Array.flatMap(tables, statementsOf),
      prelude.statements,
    ]),
    modules: tables.length,
    types: Array.reduce(tables, 0, (count, { types }) => count + types.length),
    values: Array.reduce(
      tables,
      0,
      (count, { values }) => count + values.length,
    ),
    skipped: Array.flatMap(entries, ({ skipped }) => skipped),
    prelude,
  };
};
