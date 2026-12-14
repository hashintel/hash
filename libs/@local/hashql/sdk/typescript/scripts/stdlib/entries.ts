/**
 * Builds the types and values a module declares from the standard library's manifest.
 *
 * @module
 */
import { Array, Option, Record, Result, String, flow, pipe } from "effect";

import * as Descriptor from "./descriptor.ts";
import * as Syntax from "./syntax.ts";

import type * as Manifest from "./manifest.ts";
import type * as ESTree from "@oxc-project/types";

/** The name of a path in Pascal case, such as `CoreMath` for `::core::math`. */
export const pascal: (path: string) => string = flow(
  String.split(/::|_/u),
  Array.map(String.capitalize),
  Array.join(""),
);

/** A type or a value of a module's declaration table. */
export interface Entry {
  readonly name: string;
  /** The export the declaration binds. */
  readonly type: ESTree.TSType;
  readonly declaration: ESTree.Expression;
  /** The interface `type` names: the signature of a generic function, or the operation of a generic type. */
  readonly named: Option.Option<
    Syntax.Documented<ESTree.TSInterfaceDeclaration>
  >;
}

/** The name of an interface of the printed file, and the summary its comment states. */
interface Named {
  readonly name: string;
  readonly summary: string;
}

const expression = (type: ESTree.TSType): ESTree.TSType =>
  Syntax.reference(
    "Expression.Expression",
    type,
    Syntax.reference("Inputs.Empty"),
  );

/** The value `name` of type `type`. A generic function names its signature as `signature` says. */
const valueOf = (
  name: string,
  signature: Named,
  type: Manifest.TypeNode,
): Result.Result<Entry, Descriptor.Unsupported> => {
  const declaration = Syntax.call("Module.value");

  if (type.kind === "generic") {
    return Descriptor.signature({ name: signature.name, generic: type }).pipe(
      Result.map((node) => ({
        name,
        type: expression(
          Syntax.reference(
            "Type.GenericFunction",
            Syntax.reference(node.id.name),
          ),
        ),
        declaration,
        named: Option.some({ summary: signature.summary, node }),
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

/** The type a definition gives `name`. A type that takes arguments names its operation as `operation` says. */
const typeOf = (
  name: string,
  operation: Named,
  definition: Definition,
): Result.Result<Entry, Descriptor.Unsupported> => {
  if (Array.isReadonlyArrayNonEmpty(definition.arguments)) {
    return Descriptor.operation({
      name: operation.name,
      arguments: definition.arguments,
      type: definition.type,
    }).pipe(
      Result.map((node) => ({
        name,
        type: Syntax.reference(
          "TypeExpression.Constructor",
          Syntax.reference(node.id.name),
        ),
        declaration: Syntax.call(
          "Module.genericType",
          Syntax.number(definition.arguments.length),
        ),
        named: Option.some({ summary: operation.summary, node }),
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

/** The interface of the generic type at `path`. */
const operationOf = (path: string): Named => ({
  name: pascal(path),
  summary: `The generic type \`${path}\`.`,
});

const typeEntry =
  (module: string) =>
  (item: TypeItem): Result.Result<Entry, Descriptor.Unsupported> => {
    if (item.kind === "type") {
      return typeOf(item.name, operationOf(`${module}::${item.name}`), item);
    }

    return pipe(
      Record.get(intrinsicTypes, item.path),
      Result.fromOption(() => Descriptor.Unsupported.variadicType()),
      Result.flatMap((definition) =>
        typeOf(item.name, operationOf(item.path), definition),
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
          onNone: () =>
            valueOf(
              item.name,
              {
                name: pascal(item.path),
                summary: `The signature of the generic function \`${item.path}\`.`,
              },
              item.type,
            ),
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
          {
            name: `${pascal(`${module}::${item.name}`)}Constructor`,
            summary: `The signature of the constructor of \`${module}::${item.name}\`.`,
          },
          closure,
        ),
      ),
    );
  };

/** The types and values of a module that have a declaration, and the items that have none. */
export interface Entries {
  readonly module: Manifest.Module;
  readonly types: readonly Entry[];
  readonly values: readonly Entry[];
  readonly skipped: readonly Skipped[];
}

export const fromModule = (module: Manifest.Module): Entries => {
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
