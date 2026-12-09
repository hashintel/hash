/**
 * Builds the SDK's module declarations from the standard library's manifest.
 *
 * @module
 */
import {
  Array,
  HashMap,
  Match,
  Option,
  Result,
  Schema,
  String,
  flow,
  pipe,
} from "effect";

import * as Prelude from "./prelude.ts";
import * as Syntax from "./syntax.ts";

import type * as Manifest from "./manifest.ts";
import type * as ESTree from "@oxc-project/types";

const Reason = Schema.TaggedUnion({
  /** A generic outside a function's own signature, an inference variable or a recursive reference. */
  NoDescriptor: { kind: Schema.Literals(["generic", "infer", "recursive"]) },
  /** A type application whose base takes no arguments. */
  ApplyOfNonGeneric: {},
  /** A type application without a value for the generic argument `name`. */
  OpenArgument: { name: Schema.String },
  /** A generic value that is no function. */
  GenericNonFunction: {},
});

/** A standard library type the SDK's descriptors cannot spell. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema constructs the tagged error.
export class Unsupported extends Schema.TaggedError<Unsupported>()(
  "Unsupported",
  { reason: Reason },
) {
  static noDescriptor(kind: "generic" | "infer" | "recursive"): Unsupported {
    return Unsupported.make({ reason: { _tag: "NoDescriptor", kind } });
  }

  static applyOfNonGeneric(): Unsupported {
    return Unsupported.make({ reason: { _tag: "ApplyOfNonGeneric" } });
  }

  static openArgument(name: string): Unsupported {
    return Unsupported.make({ reason: { _tag: "OpenArgument", name } });
  }

  static genericNonFunction(): Unsupported {
    return Unsupported.make({ reason: { _tag: "GenericNonFunction" } });
  }

  override get message(): string {
    return Reason.match(this.reason, {
      NoDescriptor: ({ kind }) => kind,
      ApplyOfNonGeneric: () => "apply of a type that is not generic",
      OpenArgument: ({ name }) => `apply that leaves ${name} open`,
      GenericNonFunction: () => "generic that is no function",
    });
  }
}

/** What stands in for each generic argument in scope, by the argument's id. */
type Scope = HashMap.HashMap<number, ESTree.TSType>;

type Descriptor = (
  node: Manifest.TypeNode,
) => Result.Result<ESTree.TSType, Unsupported>;

const empty: Scope = HashMap.empty();

const tupleOf = (
  nodes: readonly Manifest.TypeNode[],
  each: Descriptor,
): Result.Result<ESTree.TSTypeOperator, Unsupported> =>
  pipe(nodes, Array.map(each), Result.all, Result.map(Syntax.tuple));

/** The descriptor of a type. A generic argument outside `scope` is a reference by its name. */
const descriptor = (scope: Scope): Descriptor => {
  const self: Descriptor = Match.type<Manifest.TypeNode>().pipe(
    Match.withReturnType<Result.Result<ESTree.TSType, Unsupported>>(),
    Match.discriminatorsExhaustive("kind")({
      primitive: ({ name }) =>
        Result.succeed(Syntax.reference(`Type.Primitive${name}`)),
      never: () => Result.succeed(Syntax.reference("Type.Never")),
      unknown: () => Result.succeed(Syntax.reference("Type.Unknown")),
      param: ({ id, name }) =>
        pipe(
          HashMap.get(scope, id),
          Option.getOrElse(() => Syntax.reference(name)),
          Result.succeed,
        ),
      opaque: ({ name, repr }) =>
        self(repr).pipe(
          Result.map((inner) =>
            Syntax.reference("Type.Opaque", Syntax.literal(name), inner),
          ),
        ),
      list: ({ element }) =>
        self(element).pipe(
          Result.map((inner) => Syntax.reference("Type.List", inner)),
        ),
      dict: ({ key, value }) =>
        Result.all([self(key), self(value)]).pipe(
          Result.map(([keys, values]) =>
            Syntax.reference("Type.Dict", keys, values),
          ),
        ),
      struct: ({ fields }) =>
        pipe(
          fields,
          Array.map(({ name, type }) =>
            self(type).pipe(
              Result.map((inner) => Syntax.property(name, inner)),
            ),
          ),
          Result.all,
          Result.map((members) =>
            Syntax.reference("Type.Struct", Syntax.object(members)),
          ),
        ),
      tuple: ({ fields }) =>
        tupleOf(fields, self).pipe(
          Result.map((elements) => Syntax.reference("Type.Tuple", elements)),
        ),
      union: ({ variants }) =>
        tupleOf(variants, self).pipe(
          Result.map((members) => Syntax.reference("Type.Union", members)),
        ),
      intersection: ({ variants }) =>
        tupleOf(variants, self).pipe(
          Result.map((members) =>
            Syntax.reference("Type.Intersection", members),
          ),
        ),
      closure: ({ params, returns }) =>
        Result.all([tupleOf(params, self), self(returns)]).pipe(
          Result.map(([parameters, result]) =>
            Syntax.reference("Type.Function", parameters, result),
          ),
        ),
      // `Graph<T>` arrives as the generic `Graph` with a value for each of its arguments.
      apply: ({ base, substitutions }) =>
        Result.gen(function* () {
          if (base.kind !== "generic") {
            return yield* Result.fail(Unsupported.applyOfNonGeneric());
          }

          const entries = yield* pipe(
            substitutions,
            Array.map(({ argument, value }) =>
              self(value).pipe(Result.map((type) => [argument, type] as const)),
            ),
            Result.all,
          );
          const values = HashMap.fromIterable(entries);
          const open = Array.findFirst(
            base.arguments,
            ({ id }) => !HashMap.has(values, id),
          );

          if (Option.isSome(open)) {
            return yield* Result.fail(
              Unsupported.openArgument(open.value.name),
            );
          }

          return yield* descriptor(HashMap.union(scope, values))(base.base);
        }),
      generic: ({ kind }) => Result.fail(Unsupported.noDescriptor(kind)),
      infer: ({ kind }) => Result.fail(Unsupported.noDescriptor(kind)),
      recursive: ({ kind }) => Result.fail(Unsupported.noDescriptor(kind)),
    }),
  );

  return self;
};

const inference = ({
  id,
  name,
  constraint,
}: Manifest.GenericArgument): Result.Result<
  readonly [id: number, type: ESTree.TSType],
  Unsupported
> =>
  pipe(
    Option.fromUndefinedOr(constraint),
    Option.match({
      onNone: (): Result.Result<ESTree.TSType, Unsupported> =>
        Result.succeed(Syntax.reference("Type.Any")),
      onSome: descriptor(empty),
    }),
    Result.map((bound) => [id, Syntax.infer(name, bound)] as const),
  );

/** The signature interface of a generic function. Its `type` infers each generic from the argument descriptors, and is the function with those generics in place. */
const signature = (
  name: string,
  { arguments: generics, base }: Manifest.Generic,
): Result.Result<ESTree.TSInterfaceDeclaration, Unsupported> =>
  Result.gen(function* () {
    if (base.kind !== "closure") {
      return yield* Result.fail(Unsupported.genericNonFunction());
    }

    const inferences = yield* pipe(generics, Array.map(inference), Result.all);
    const pattern = yield* tupleOf(
      base.params,
      descriptor(HashMap.fromIterable(inferences)),
    );
    const applied = yield* descriptor(empty)(base);

    return Syntax.interfaceDeclaration({
      name,
      base: "Type.FunctionSignature",
      members: [
        Syntax.property(
          "type",
          Syntax.conditional({
            check: Syntax.ownMember("Target"),
            pattern,
            matched: applied,
            unmatched: Syntax.reference(
              "Type.Function",
              Syntax.tuple(
                Array.map(base.params, () => Syntax.reference("Type.Never")),
              ),
              Syntax.reference("Type.Never"),
            ),
          }),
        ),
      ],
    });
  });

const pascal: (path: string) => string = flow(
  String.split(/::|_/u),
  Array.map(String.capitalize),
  Array.join(""),
);

const camel: (path: string) => string = flow(pascal, String.uncapitalize);

type IntrinsicValue = Extract<
  Manifest.Item,
  { readonly kind: "intrinsic-value" }
>;

interface Value {
  readonly name: string;
  readonly type: ESTree.TSType;
  /** The signature interface `type` names, when the value is a generic function. */
  readonly signature: Option.Option<ESTree.TSInterfaceDeclaration>;
}

const valueOf = ({
  name,
  path,
  type,
}: IntrinsicValue): Result.Result<Value, Unsupported> => {
  if (type.kind === "generic") {
    return signature(pascal(path), type).pipe(
      Result.map((declaration) => ({
        name,
        type: Syntax.reference(
          "Type.GenericFunction",
          Syntax.reference(declaration.id.name),
        ),
        signature: Option.some(declaration),
      })),
    );
  }

  return descriptor(empty)(type).pipe(
    Result.map((inner) => ({ name, type: inner, signature: Option.none() })),
  );
};

export interface Skipped {
  /** The item's path, such as `::graph::head::entities`. */
  readonly item: string;
  readonly reason: Unsupported;
}

interface Table {
  readonly path: string;
  readonly values: readonly Value[];
  readonly skipped: readonly Skipped[];
}

const tableOf = ({ path, items }: Manifest.Module): Table => {
  const [values, skipped] = pipe(
    items,
    Array.filter(
      (item): item is IntrinsicValue => item.kind === "intrinsic-value",
    ),
    Array.partition((item) =>
      valueOf(item).pipe(
        Result.mapError((reason): Skipped => ({
          item: `${path}::${item.name}`,
          reason,
        })),
      ),
    ),
  );

  return { path, values, skipped };
};

/** The declaration table of a module, and the module defined from it. */
const statementsOf = ({ path, values }: Table): ESTree.Statement[] => {
  const name = camel(path);
  const declarations = `${name}Declarations`;

  return [
    Syntax.constant({
      name: declarations,
      type: Syntax.object([
        Syntax.property(
          "values",
          Syntax.object(
            Array.map(values, (value) =>
              Syntax.property(
                value.name,
                Syntax.reference(
                  "Module.Declaration",
                  Syntax.reference(
                    "Expression.Expression",
                    value.type,
                    Syntax.reference("Inputs.Empty"),
                  ),
                ),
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
              values,
              (value) => [value.name, Syntax.call("Module.value")] as const,
            ),
          ),
        ],
      ]),
    }),
    Syntax.exported(
      Syntax.constant({
        name,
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
];

export interface Declarations {
  readonly program: ESTree.Program;
  /** The number of modules with a declaration table. */
  readonly modules: number;
  /** The number of signature interfaces. */
  readonly signatures: number;
  readonly skipped: readonly Skipped[];
  readonly prelude: Prelude.Prelude;
}

/**
 * One table per module that has a value with a descriptor, and the prelude over those tables.
 *
 * A value without a descriptor is in `skipped`.
 */
export const fromManifest = (lines: readonly Manifest.Line[]): Declarations => {
  const [modules, entries] = Array.partition(
    lines,
    (line): Result.Result<Manifest.Module, Manifest.Import> => {
      if (line.kind === "module") {
        return Result.succeed(line);
      }

      return Result.fail(line);
    },
  );
  const tables = Array.map(modules, tableOf);
  const declared = Array.filter(tables, ({ values }) =>
    Array.isReadonlyArrayNonEmpty(values),
  );
  const signatures = pipe(
    declared,
    Array.flatMap(({ values }) =>
      Array.getSomes(Array.map(values, (value) => value.signature)),
    ),
    // An alias has the path of the function it names, and a signature takes its name from that path.
    Array.dedupeWith((left, right) => left.id.name === right.id.name),
  );
  const prelude = Prelude.fromImports({
    imports: entries,
    constantOf: ({ module, name }) =>
      pipe(
        declared,
        Array.findFirst(
          ({ path, values }) =>
            path === module &&
            Array.some(values, (value) => value.name === name),
        ),
        Option.map(({ path }) => camel(path)),
      ),
  });

  return {
    program: Syntax.program(
      Array.flatten([
        imports,
        Array.map(signatures, Syntax.exported),
        Array.flatMap(declared, statementsOf),
        prelude.statements,
      ]),
    ),
    modules: declared.length,
    signatures: signatures.length,
    skipped: Array.flatMap(tables, ({ skipped }) => skipped),
    prelude,
  };
};
