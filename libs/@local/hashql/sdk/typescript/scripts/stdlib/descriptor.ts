/**
 * Prints the types of the standard library's manifest as the SDK's descriptors.
 *
 * @module
 */
import { Array, HashMap, Match, Option, Result, Schema, pipe } from "effect";

import * as Syntax from "./syntax.ts";

import type * as Manifest from "./manifest.ts";
import type * as ESTree from "@oxc-project/types";

const Reason = Schema.TaggedUnion({
  /** A generic that declares an argument of its own outside a function's signature, an inference variable or a recursive reference. */
  NoDescriptor: { kind: Schema.Literals(["generic", "infer", "recursive"]) },
  /** A type application whose base takes no arguments. */
  ApplyOfNonGeneric: {},
  /** A type application without a value for the generic argument `name`. */
  OpenArgument: { name: Schema.String },
  /** A generic value that is no function. */
  GenericNonFunction: {},
  /** A constructor of a type that is not opaque. */
  ConstructorOfNonOpaque: {},
  /** A type of the compiler's own that takes any number of arguments. */
  VariadicType: {},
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

  static constructorOfNonOpaque(): Unsupported {
    return Unsupported.make({ reason: { _tag: "ConstructorOfNonOpaque" } });
  }

  static variadicType(): Unsupported {
    return Unsupported.make({ reason: { _tag: "VariadicType" } });
  }

  override get message(): string {
    return Reason.match(this.reason, {
      NoDescriptor: ({ kind }) => kind,
      ApplyOfNonGeneric: () => "apply of a type that is not generic",
      OpenArgument: ({ name }) => `apply that leaves ${name} open`,
      GenericNonFunction: () => "generic that is no function",
      ConstructorOfNonOpaque: () => "constructor of a type that is not opaque",
      VariadicType: () => "type that takes any number of arguments",
    });
  }
}

/** What stands in for each generic argument in scope, by the argument's id. */
type Scope = HashMap.HashMap<number, ESTree.TSType>;

type Descriptor = (
  node: Manifest.TypeNode,
) => Result.Result<ESTree.TSType, Unsupported>;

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
      // `Option<T>` is a union that holds the generic `Some`, which declares the `T` of `Option` again.
      generic: ({ kind, arguments: generics, base }) => {
        if (Array.every(generics, ({ id }) => HashMap.has(scope, id))) {
          return self(base);
        }

        return Result.fail(Unsupported.noDescriptor(kind));
      },
      infer: ({ kind }) => Result.fail(Unsupported.noDescriptor(kind)),
      recursive: ({ kind }) => Result.fail(Unsupported.noDescriptor(kind)),
    }),
  );

  return self;
};

/** The descriptor of a type. A generic argument is a reference by its name. */
export const of: Descriptor = descriptor(HashMap.empty());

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
      onSome: of,
    }),
    Result.map((bound) => [id, Syntax.infer(name, bound)] as const),
  );

/** The signature interface of a generic function. Its `type` infers each generic from the argument descriptors, and is the function with those generics in place. */
export const signature = ({
  name,
  generic: { arguments: generics, base },
}: {
  readonly name: string;
  readonly generic: Manifest.Generic;
}): Result.Result<ESTree.TSInterfaceDeclaration, Unsupported> =>
  Result.gen(function* () {
    if (base.kind !== "closure") {
      return yield* Result.fail(Unsupported.genericNonFunction());
    }

    const inferences = yield* pipe(generics, Array.map(inference), Result.all);
    const pattern = yield* tupleOf(
      base.params,
      descriptor(HashMap.fromIterable(inferences)),
    );
    const applied = yield* of(base);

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

/**
 * The operation of a generic type.
 *
 * Its `type` reads each argument from the argument descriptors, and is the type with those arguments in place.
 */
export const operation = ({
  name,
  arguments: generics,
  type,
}: {
  readonly name: string;
  readonly arguments: readonly Manifest.Argument[];
  readonly type: Manifest.TypeNode;
}): Result.Result<ESTree.TSInterfaceDeclaration, Unsupported> =>
  pipe(
    type,
    descriptor(
      HashMap.fromIterable(
        Array.map(
          generics,
          (generic) => [generic.id, Syntax.reference(generic.name)] as const,
        ),
      ),
    ),
    Result.map((applied) =>
      Syntax.interfaceDeclaration({
        name,
        base: "Type.TypeConstructor",
        members: [
          Syntax.property("arity", Syntax.literal(generics.length)),
          Syntax.property(
            "type",
            Syntax.conditional({
              check: Syntax.ownMember("Target"),
              pattern: Syntax.tuple(
                Array.map(generics, (generic) =>
                  Syntax.infer(generic.name, Syntax.reference("Type.Any")),
                ),
              ),
              matched: applied,
              unmatched: Syntax.never,
            }),
          ),
        ],
      }),
    ),
  );
