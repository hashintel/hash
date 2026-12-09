/**
 * Constructors for the TS-ESTree nodes of the generated declarations.
 *
 * @module
 */
import { Array, String, pipe } from "effect";

import type * as ESTree from "@oxc-project/types";

// A node built here has no source text, so its span is empty.
const span = { start: 0, end: 0 } as const;

export const identifier = (name: string): ESTree.IdentifierReference => ({
  type: "Identifier",
  name,
  ...span,
});

export const string = (value: string): ESTree.StringLiteral => ({
  type: "Literal",
  value,
  raw: null,
  ...span,
});

export const number = (value: number): ESTree.NumericLiteral => ({
  type: "Literal",
  value,
  raw: null,
  ...span,
});

const key = (name: string): ESTree.PropertyKey => {
  if (/^[A-Za-z_$][\w$]*$/u.test(name)) {
    return identifier(name);
  }

  return string(name);
};

/** The expression `Name` or `Namespace.Name`. */
export const member = (path: string): ESTree.Expression => {
  const [head, ...rest] = String.split(path, ".");

  return Array.reduce<string, ESTree.Expression>(
    rest,
    identifier(head),
    (object, name) => ({
      type: "MemberExpression",
      object,
      property: identifier(name),
      optional: false,
      computed: false,
      ...span,
    }),
  );
};

/** The expression `object[name]`. */
export const element = (parts: {
  readonly object: ESTree.Expression;
  readonly name: string;
}): ESTree.ComputedMemberExpression => ({
  type: "MemberExpression",
  object: parts.object,
  property: string(parts.name),
  optional: false,
  computed: true,
  ...span,
});

const typeName = (path: string): ESTree.TSTypeName => {
  const [head, ...rest] = String.split(path, ".");

  return Array.reduce<string, ESTree.TSTypeName>(
    rest,
    identifier(head),
    (left, name) => ({
      type: "TSQualifiedName",
      left,
      right: identifier(name),
      ...span,
    }),
  );
};

/** The type `Name` or `Namespace.Name`, with type arguments when there are any. */
export const reference = (
  path: string,
  ...typeArguments: readonly ESTree.TSType[]
): ESTree.TSTypeReference => ({
  type: "TSTypeReference",
  typeName: typeName(path),
  typeArguments: Array.match(typeArguments, {
    onEmpty: () => null,
    onNonEmpty: (params) => ({
      type: "TSTypeParameterInstantiation",
      params: Array.copy(params),
      ...span,
    }),
  }),
  ...span,
});

export const literal = (value: string | number): ESTree.TSLiteralType => {
  if (typeof value === "string") {
    return { type: "TSLiteralType", literal: string(value), ...span };
  }

  return { type: "TSLiteralType", literal: number(value), ...span };
};

export const never: ESTree.TSNeverKeyword = { type: "TSNeverKeyword", ...span };

export const tuple = (
  elements: readonly ESTree.TSType[],
): ESTree.TSTypeOperator => ({
  type: "TSTypeOperator",
  operator: "readonly",
  typeAnnotation: {
    type: "TSTupleType",
    elementTypes: Array.copy(elements),
    ...span,
  },
  ...span,
});

const annotation = (type: ESTree.TSType): ESTree.TSTypeAnnotation => ({
  type: "TSTypeAnnotation",
  typeAnnotation: type,
  ...span,
});

// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- constructs a property from its name and type
export const property = (
  name: string,
  type: ESTree.TSType,
): ESTree.TSPropertySignature => ({
  type: "TSPropertySignature",
  computed: false,
  optional: false,
  readonly: true,
  key: key(name),
  typeAnnotation: annotation(type),
  accessibility: null,
  static: false,
  ...span,
});

export const object = (
  members: readonly ESTree.TSPropertySignature[],
): ESTree.TSTypeLiteral => ({
  type: "TSTypeLiteral",
  members: Array.copy(members),
  ...span,
});

// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- constructs an inference from its name and bound
export const infer = (
  name: string,
  constraint: ESTree.TSType,
): ESTree.TSInferType => ({
  type: "TSInferType",
  typeParameter: {
    type: "TSTypeParameter",
    name: identifier(name),
    constraint,
    default: null,
    in: false,
    out: false,
    const: false,
    ...span,
  },
  ...span,
});

export const typeOf = (name: string): ESTree.TSTypeQuery => ({
  type: "TSTypeQuery",
  exprName: identifier(name),
  typeArguments: null,
  ...span,
});

/** The type `object[name]`. */
export const indexed = (parts: {
  readonly object: ESTree.TSType;
  readonly name: string;
}): ESTree.TSIndexedAccessType => ({
  type: "TSIndexedAccessType",
  objectType: parts.object,
  indexType: literal(parts.name),
  ...span,
});

/** The type `this[name]`. */
export const ownMember = (name: string): ESTree.TSIndexedAccessType =>
  indexed({ object: { type: "TSThisType", ...span }, name });

export const conditional = (parts: {
  readonly check: ESTree.TSType;
  readonly pattern: ESTree.TSType;
  readonly matched: ESTree.TSType;
  readonly unmatched: ESTree.TSType;
}): ESTree.TSConditionalType => ({
  type: "TSConditionalType",
  checkType: parts.check,
  extendsType: parts.pattern,
  trueType: parts.matched,
  falseType: parts.unmatched,
  ...span,
});

export const interfaceDeclaration = (parts: {
  readonly name: string;
  readonly base: string;
  readonly members: readonly ESTree.TSPropertySignature[];
}): ESTree.TSInterfaceDeclaration => ({
  type: "TSInterfaceDeclaration",
  id: identifier(parts.name),
  typeParameters: null,
  extends: [
    {
      type: "TSInterfaceHeritage",
      expression: member(parts.base),
      typeArguments: null,
      ...span,
    },
  ],
  body: { type: "TSInterfaceBody", body: Array.copy(parts.members), ...span },
  declare: false,
  ...span,
});

export const call = (
  callee: string,
  ...parameters: readonly ESTree.Expression[]
): ESTree.CallExpression => ({
  type: "CallExpression",
  callee: member(callee),
  arguments: Array.copy(parameters),
  optional: false,
  ...span,
});

export const record = (
  entries: readonly (readonly [name: string, value: ESTree.Expression])[],
): ESTree.ObjectExpression => ({
  type: "ObjectExpression",
  properties: Array.map(entries, ([name, value]) => ({
    type: "Property",
    kind: "init",
    key: key(name),
    value,
    method: false,
    shorthand: false,
    computed: false,
    ...span,
  })),
  ...span,
});

/** A member of an object literal, with the type the literal's annotation gives it. */
export interface Member {
  readonly name: string;
  readonly type: ESTree.TSType;
  readonly value: ESTree.Expression;
}

/** The object literal of `members`, and its type. */
export const members = (entries: readonly Member[]): Omit<Member, "name"> => ({
  type: object(Array.map(entries, ({ name, type }) => property(name, type))),
  value: record(
    Array.map(entries, ({ name, value }) => [name, value] as const),
  ),
});

/** The definition of a module or of a scope, and its type. It holds each table that has a member. */
export const definition = (tables: {
  readonly modules: readonly Member[];
  readonly types: readonly Member[];
  readonly values: readonly Member[];
}): Omit<Member, "name"> =>
  pipe(
    ["modules", "types", "values"] as const,
    Array.filter((name) => Array.isReadonlyArrayNonEmpty(tables[name])),
    Array.map((name) => ({ name, ...members(tables[name]) })),
    members,
  );

export const constant = (parts: {
  readonly name: string;
  readonly type: ESTree.TSType;
  readonly init: ESTree.Expression;
}): ESTree.VariableDeclaration => ({
  type: "VariableDeclaration",
  kind: "const",
  declarations: [
    {
      type: "VariableDeclarator",
      id: { ...identifier(parts.name), typeAnnotation: annotation(parts.type) },
      init: parts.init,
      ...span,
    },
  ],
  ...span,
});

/** A node of the printed file, and the summary its comment states. */
export interface Documented<N> {
  readonly summary: string;
  readonly node: N;
}

/** `export declaration`, under the comment of `declaration`. */
export const exported = ({
  summary,
  node: declaration,
}: Documented<ESTree.Declaration>): Documented<ESTree.ExportNamedDeclaration> => ({
  summary,
  node: {
    type: "ExportNamedDeclaration",
    declaration,
    specifiers: [],
    source: null,
    exportKind: "value",
    attributes: [],
    ...span,
  },
});

const importDeclaration = (parts: {
  readonly specifier: ESTree.ImportDeclarationSpecifier;
  readonly source: string;
  readonly kind: ESTree.ImportOrExportKind;
}): ESTree.ImportDeclaration => ({
  type: "ImportDeclaration",
  specifiers: [parts.specifier],
  source: string(parts.source),
  phase: null,
  attributes: [],
  importKind: parts.kind,
  ...span,
});

/** `import { name } from source`. */
export const namedImport = (parts: {
  readonly name: string;
  readonly source: string;
}): ESTree.ImportDeclaration =>
  importDeclaration({
    specifier: {
      type: "ImportSpecifier",
      imported: identifier(parts.name),
      local: identifier(parts.name),
      importKind: "value",
      ...span,
    },
    source: parts.source,
    kind: "value",
  });

/** `import * as name from source`, or `import type * as name from source`. */
export const namespaceImport = (parts: {
  readonly name: string;
  readonly source: string;
  readonly kind: ESTree.ImportOrExportKind;
}): ESTree.ImportDeclaration =>
  importDeclaration({
    specifier: {
      type: "ImportNamespaceSpecifier",
      local: identifier(parts.name),
      ...span,
    },
    source: parts.source,
    kind: parts.kind,
  });

export const program = (body: readonly ESTree.Statement[]): ESTree.Program => ({
  type: "Program",
  body: Array.copy(body),
  sourceType: "module",
  hashbang: null,
  ...span,
});
