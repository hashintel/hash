/**
 * The document `hashql-stdlib` writes: the standard library's modules and the type of every item in them.
 *
 * @module
 */
import { Schema } from "effect";

export interface Field {
  readonly name: string;
  readonly type: TypeNode;
}

export interface GenericArgument {
  readonly id: number;
  readonly name: string;
  readonly constraint?: TypeNode;
}

export interface Substitution {
  readonly argument: number;
  readonly value: TypeNode;
}

export interface Closure {
  readonly kind: "closure";
  readonly params: readonly TypeNode[];
  readonly returns: TypeNode;
}

export interface Generic {
  readonly kind: "generic";
  readonly arguments: readonly GenericArgument[];
  readonly base: TypeNode;
}

/** A generic argument, a reference to it and a substitution for it share the argument's `id`, because two generics in one type can both name their argument `T`. */
export type TypeNode =
  | { readonly kind: "primitive"; readonly name: string }
  | { readonly kind: "never" }
  | { readonly kind: "unknown" }
  | { readonly kind: "infer" }
  | { readonly kind: "recursive" }
  | { readonly kind: "param"; readonly id: number; readonly name: string }
  | { readonly kind: "opaque"; readonly name: string; readonly repr: TypeNode }
  | { readonly kind: "list"; readonly element: TypeNode }
  | { readonly kind: "dict"; readonly key: TypeNode; readonly value: TypeNode }
  | { readonly kind: "struct"; readonly fields: readonly Field[] }
  | { readonly kind: "tuple"; readonly fields: readonly TypeNode[] }
  | { readonly kind: "union"; readonly variants: readonly TypeNode[] }
  | { readonly kind: "intersection"; readonly variants: readonly TypeNode[] }
  | Closure
  | Generic
  | {
      readonly kind: "apply";
      readonly substitutions: readonly Substitution[];
      readonly base: TypeNode;
    };

const TypeNodeRef = Schema.suspend((): Schema.Codec<TypeNode> => TypeNode);

export const TypeNode: Schema.Codec<TypeNode> = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("primitive"), name: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("never") }),
  Schema.Struct({ kind: Schema.Literal("unknown") }),
  Schema.Struct({ kind: Schema.Literal("infer") }),
  Schema.Struct({ kind: Schema.Literal("recursive") }),
  Schema.Struct({
    kind: Schema.Literal("param"),
    id: Schema.Int,
    name: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("opaque"),
    name: Schema.String,
    repr: TypeNodeRef,
  }),
  Schema.Struct({ kind: Schema.Literal("list"), element: TypeNodeRef }),
  Schema.Struct({
    kind: Schema.Literal("dict"),
    key: TypeNodeRef,
    value: TypeNodeRef,
  }),
  Schema.Struct({
    kind: Schema.Literal("struct"),
    fields: Schema.Array(
      Schema.Struct({ name: Schema.String, type: TypeNodeRef }),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("tuple"),
    fields: Schema.Array(TypeNodeRef),
  }),
  Schema.Struct({
    kind: Schema.Literal("union"),
    variants: Schema.Array(TypeNodeRef),
  }),
  Schema.Struct({
    kind: Schema.Literal("intersection"),
    variants: Schema.Array(TypeNodeRef),
  }),
  Schema.Struct({
    kind: Schema.Literal("closure"),
    params: Schema.Array(TypeNodeRef),
    returns: TypeNodeRef,
  }),
  Schema.Struct({
    kind: Schema.Literal("generic"),
    arguments: Schema.Array(
      Schema.Struct({
        id: Schema.Int,
        name: Schema.String,
        constraint: Schema.optionalKey(TypeNodeRef),
      }),
    ),
    base: TypeNodeRef,
  }),
  Schema.Struct({
    kind: Schema.Literal("apply"),
    substitutions: Schema.Array(
      Schema.Struct({ argument: Schema.Int, value: TypeNodeRef }),
    ),
    base: TypeNodeRef,
  }),
]);

/** A generic argument a type or a constructor declares. */
export const Argument = Schema.Struct({ id: Schema.Int, name: Schema.String });

export interface Argument extends Schema.Schema.Type<typeof Argument> {}

export const Item = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("module"), name: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("type"),
    name: Schema.String,
    arguments: Schema.Array(Argument),
    type: TypeNode,
  }),
  // `type` is the type a constructor creates. The constructor is a function into that type.
  Schema.Struct({
    kind: Schema.Literal("constructor"),
    name: Schema.String,
    arguments: Schema.Array(Argument),
    type: TypeNode,
  }),
  Schema.Struct({
    kind: Schema.Literal("intrinsic-type"),
    name: Schema.String,
    path: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("intrinsic-value"),
    name: Schema.String,
    path: Schema.String,
    type: TypeNode,
  }),
]);

export type Item = typeof Item.Type;

export const Module = Schema.Struct({
  kind: Schema.Literal("module"),
  path: Schema.String,
  items: Schema.Array(Item),
});

export interface Module extends Schema.Schema.Type<typeof Module> {}

/** A name the prelude binds, and the module, type or value it names. */
export const Import = Schema.Struct({
  kind: Schema.Literal("import"),
  name: Schema.String,
  target: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("module"), path: Schema.String }),
    Schema.Struct({
      kind: Schema.Literals(["type", "value"]),
      module: Schema.String,
      name: Schema.String,
    }),
  ]),
});

export interface Import extends Schema.Schema.Type<typeof Import> {}

export const Line = Schema.Union([Module, Import]);

export type Line = typeof Line.Type;
