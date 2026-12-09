/**
 * Builds the SDK's module declarations from the standard library's manifest.
 *
 * @module
 */
import { Array, Option, Record, Result, String, flow, pipe } from "effect";

import * as Descriptor from "./descriptor.ts";
import * as Prelude from "./prelude.ts";
import * as Syntax from "./syntax.ts";

import type * as Manifest from "./manifest.ts";
import type * as ESTree from "@oxc-project/types";

const pascal: (path: string) => string = flow(
  String.split(/::|_/u),
  Array.map(String.capitalize),
  Array.join(""),
);

const camel: (path: string) => string = flow(pascal, String.uncapitalize);

/** A type or a value of a module's declaration table. */
interface Entry {
  readonly name: string;
  /** The export the declaration binds. */
  readonly type: ESTree.TSType;
  readonly declaration: ESTree.Expression;
  /** The interface `type` names: the signature of a generic function, or the operation of a generic type. */
  readonly named: Option.Option<ESTree.TSInterfaceDeclaration>;
}

const expression = (type: ESTree.TSType): ESTree.TSType =>
  Syntax.reference(
    "Expression.Expression",
    type,
    Syntax.reference("Inputs.Empty"),
  );

/** The value `name` of type `type`. A generic function names its signature `signatureName`. */
const valueOf = (
  name: string,
  signatureName: string,
  type: Manifest.TypeNode,
): Result.Result<Entry, Descriptor.Unsupported> => {
  const declaration = Syntax.call("Module.value");

  if (type.kind === "generic") {
    return Descriptor.signature({ name: signatureName, generic: type }).pipe(
      Result.map((named) => ({
        name,
        type: expression(
          Syntax.reference(
            "Type.GenericFunction",
            Syntax.reference(named.id.name),
          ),
        ),
        declaration,
        named: Option.some(named),
      })),
    );
  }

  return Descriptor.of(type).pipe(
    Result.map((inner) => ({
      name,
      type: expression(inner),
      declaration,
      named: Option.none(),
    })),
  );
};

/** A type and the generic arguments it takes. */
interface Definition {
  readonly arguments: readonly Manifest.Argument[];
  readonly type: Manifest.TypeNode;
}

/** The generic types of the compiler's own, which the manifest names without a definition. */
const intrinsicTypes: Record<string, Definition> = {
  "::kernel::type::List": {
    arguments: [{ id: 0, name: "T" }],
    type: { kind: "list", element: { kind: "param", id: 0, name: "T" } },
  },
  "::kernel::type::Dict": {
    arguments: [
      { id: 0, name: "K" },
      { id: 1, name: "V" },
    ],
    type: {
      kind: "dict",
      key: { kind: "param", id: 0, name: "K" },
      value: { kind: "param", id: 1, name: "V" },
    },
  },
};

/** The type a definition gives `name`. A type that takes arguments names its operation `operationName`. */
const typeOf = (
  name: string,
  operationName: string,
  definition: Definition,
): Result.Result<Entry, Descriptor.Unsupported> => {
  if (Array.isReadonlyArrayNonEmpty(definition.arguments)) {
    return Descriptor.operation({
      name: operationName,
      arguments: definition.arguments,
      type: definition.type,
    }).pipe(
      Result.map((named) => ({
        name,
        type: Syntax.reference(
          "TypeExpression.Constructor",
          Syntax.reference(named.id.name),
        ),
        declaration: Syntax.call(
          "Module.genericType",
          Syntax.number(definition.arguments.length),
        ),
        named: Option.some(named),
      })),
    );
  }

  return Descriptor.of(definition.type).pipe(
    Result.map((inner) => ({
      name,
      type: Syntax.reference("TypeExpression.TypeExpression", inner),
      declaration: Syntax.call("Module.type"),
      named: Option.none(),
    })),
  );
};

/**
 * The function a constructor is.
 *
 * The compiler builds it from the opaque type the constructor creates. It takes the representation of that type, and nothing when the representation is `Null`, so `None` needs no argument.
 */
const constructorOf = (
  type: Manifest.TypeNode,
): Result.Result<Manifest.TypeNode, Descriptor.Unsupported> => {
  const opaque = type.kind === "generic" ? type.base : type;

  if (opaque.kind !== "opaque") {
    return Result.fail(Descriptor.Unsupported.constructorOfNonOpaque());
  }

  const { repr } = opaque;
  const closure: Manifest.Closure = {
    kind: "closure",
    params: repr.kind === "primitive" && repr.name === "Null" ? [] : [repr],
    returns: opaque,
  };

  if (type.kind === "generic") {
    return Result.succeed({ ...type, base: closure });
  }

  return Result.succeed(closure);
};

export interface Skipped {
  /** The item's path, such as `::graph::head::entities`. */
  readonly item: string;
  readonly reason: Descriptor.Unsupported;
}

type TypeItem = Extract<
  Manifest.Item,
  { readonly kind: "type" | "intrinsic-type" }
>;

type ValueItem = Extract<
  Manifest.Item,
  { readonly kind: "constructor" | "intrinsic-value" }
>;

const typeEntry =
  (module: string) =>
  (item: TypeItem): Result.Result<Entry, Descriptor.Unsupported> => {
    if (item.kind === "type") {
      return typeOf(item.name, pascal(`${module}::${item.name}`), item);
    }

    return pipe(
      Record.get(intrinsicTypes, item.path),
      Result.fromOption(() => Descriptor.Unsupported.variadicType()),
      Result.flatMap((definition) =>
        typeOf(item.name, pascal(item.path), definition),
      ),
    );
  };

/**
 * The intrinsics whose signature the SDK writes by hand, by path.
 *
 * The manifest bounds their arguments by `Number`. A descriptor has no subtypes, so that bound would refuse an `Integer`.
 */
const signatures: Record<string, string> = {
  "::core::math::add": "PreludeTypes.Arithmetic",
  "::core::math::sub": "PreludeTypes.Arithmetic",
  "::core::math::mul": "PreludeTypes.Arithmetic",
};

const valueEntry =
  (module: string) =>
  (item: ValueItem): Result.Result<Entry, Descriptor.Unsupported> => {
    if (item.kind === "intrinsic-value") {
      return pipe(
        Record.get(signatures, item.path),
        Option.match({
          onNone: () => valueOf(item.name, pascal(item.path), item.type),
          onSome: (signature) =>
            Result.succeed({
              name: item.name,
              type: expression(
                Syntax.reference(
                  "Type.GenericFunction",
                  Syntax.reference(signature),
                ),
              ),
              declaration: Syntax.call("Module.value"),
              named: Option.none(),
            }),
        }),
      );
    }

    return constructorOf(item.type).pipe(
      Result.flatMap((closure) =>
        valueOf(
          item.name,
          `${pascal(`${module}::${item.name}`)}Constructor`,
          closure,
        ),
      ),
    );
  };

/** The types and values of a module that have a declaration, and the items that have none. */
interface Entries {
  readonly module: Manifest.Module;
  readonly types: readonly Entry[];
  readonly values: readonly Entry[];
  readonly skipped: readonly Skipped[];
}

const entriesOf = (module: Manifest.Module): Entries => {
  const { path, items } = module;
  const skip =
    (item: Manifest.Item) =>
    (reason: Descriptor.Unsupported): Skipped => ({
      item: `${path}::${item.name}`,
      reason,
    });
  const [types, skippedTypes] = pipe(
    items,
    Array.filter(
      (item): item is TypeItem =>
        item.kind === "type" || item.kind === "intrinsic-type",
    ),
    Array.partition((item) =>
      typeEntry(path)(item).pipe(Result.mapError(skip(item))),
    ),
  );
  const [values, skippedValues] = pipe(
    items,
    Array.filter(
      (item): item is ValueItem =>
        item.kind === "constructor" || item.kind === "intrinsic-value",
    ),
    Array.partition((item) =>
      valueEntry(path)(item).pipe(Result.mapError(skip(item))),
    ),
  );

  return {
    module,
    types,
    values,
    skipped: Array.appendAll(skippedTypes, skippedValues),
  };
};

/** A module with a declaration. */
interface Table {
  readonly path: string;
  /** The name of the constant that exports the module. */
  readonly constant: string;
  /** The children that have a declaration, by their name in the module. */
  readonly modules: readonly (readonly [name: string, child: Table])[];
  readonly types: readonly Entry[];
  readonly values: readonly Entry[];
}

/** The modules that declare a type, a value or a child that does, each after its children. */
const tablesOf = (entries: readonly Entries[]): readonly Table[] =>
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
}: Table): ESTree.Statement[] => {
  const declarations = `${constant}Declarations`;
  const declared = Array.map(
    ({ name, type, declaration }: Entry): Syntax.Member => ({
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
    Syntax.constant({ name: declarations, type, init: value }),
    Syntax.exported(
      Syntax.constant({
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
    ),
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
  readonly program: ESTree.Program;
  /** The number of modules with a declaration table. */
  readonly modules: number;
  /** The number of declared types. */
  readonly types: number;
  /** The number of declared values. */
  readonly values: number;
  readonly skipped: readonly Skipped[];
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
    Array.map(entriesOf),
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
    Array.dedupeWith((left, right) => left.id.name === right.id.name),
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
    program: Syntax.program(
      Array.flatten([
        imports,
        Array.map(interfaces, Syntax.exported),
        Array.flatMap(tables, statementsOf),
        prelude.statements,
      ]),
    ),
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
