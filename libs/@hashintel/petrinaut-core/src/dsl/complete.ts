/**
 * Completion for the net DSL: what can be written at an offset of a text.
 * It reads the same tree and the same tables as the parser, so it offers
 * what the parser reads.
 */
import { analyzeExpression } from "../expression/expression";
import { expressionFunctions, signatureOf } from "../expression/functions";
import { buildNet } from "./build-net";
import { parseDsl } from "./parse";
import {
  dslArcModes,
  dslDeclarationKinds,
  dslDimensionTypes,
  dslParameterTypes,
  dslProperties,
  propertyOf,
  type DslDeclaration,
  type DslDeclarationKind,
  type DslExpressionDeclaration,
} from "./syntax";

import type { ExpressionModel } from "../expression/model";

export type DslCompletionKind =
  | "keyword"
  | "property"
  | "type"
  | "parameter"
  | "place"
  | "equation"
  | "metric"
  | "function"
  | "attribute"
  | "value";

export type DslCompletion = {
  label: string;
  kind: DslCompletionKind;
  /** One line beside the label. */
  detail?: string;
  /**
   * What is written, where it is more than the label, in the snippet syntax
   * of the Language Server Protocol: `${1:Name}` is a part to fill in and
   * `$0` is where the caret ends.
   */
  snippet?: string;
};

export type DslCompletions = {
  /** The word the caret is in, which the chosen item replaces. */
  from: number;
  to: number;
  items: DslCompletion[];
};

/** A part of a snippet to fill in, with what it holds until then. */
const part = (index: number, placeholder: string): string =>
  `\${${index}:${placeholder}}`;

const declarationSnippets: Record<
  DslDeclarationKind,
  { detail: string; snippet: string }
> = {
  net: { detail: "The title of the net", snippet: 'net "$0"' },
  type: {
    detail: "A token type, with what each token carries",
    snippet: `type ${part(1, "Name")} {\n\t${part(2, "dimension")}: ${part(0, "Real")}\n}`,
  },
  parameter: {
    detail: "A value code reads as parameters.<name>",
    snippet: `parameter ${part(1, "name")} = ${part(0, "1")}`,
  },
  dynamics: {
    detail: "A differential equation over the tokens of a type",
    snippet: `dynamics ${part(1, "Name")}: ${part(2, "Type")} {\n\tderivative {\n\t\treturn { $0 };\n\t}\n}`,
  },
  place: { detail: "A place", snippet: `place ${part(0, "Name")}` },
  transition: {
    detail: "A transition, with its arcs and when it fires",
    snippet: `transition ${part(1, "Name")} {\n\t${part(2, "Input")} -> ${part(3, "Output")}\n\trate: ${part(0, "1")}\n}`,
  },
  metric: {
    detail: "A number read at each instant of a run",
    snippet: `metric ${part(1, "Name")} = $0`,
  },
  constraint: {
    detail: "A condition a run should meet",
    snippet: `constraint ${part(1, "Name")} = $0`,
  },
  scenario: {
    detail: "A starting state: tokens and parameter values",
    snippet: `scenario ${part(1, "Name")} {\n\t$0\n}`,
  },
};

/** How each property is written: `key: value`, and a function body after its key. */
const propertySnippets: Record<string, { detail: string; snippet: string }> = {
  description: { detail: "A text for readers", snippet: 'description: "$0"' },
  title: { detail: "What readers call it", snippet: 'title: "$0"' },
  color: {
    detail: "The colour of its tokens, as #rrggbb",
    snippet: "color: #$0",
  },
  capacity: {
    detail: "The most tokens it holds",
    snippet: `capacity: ${part(0, "1")}`,
  },
  dynamics: {
    detail: "The differential equations that move its tokens",
    snippet: "dynamics: $0",
  },
  arity: {
    detail: "How many tokens the equation couples, 1 where it is not written",
    snippet: `arity: ${part(0, "2")}`,
  },
  derivative: {
    detail: "How fast each dimension of a token changes: a function body",
    snippet: "derivative {\n\treturn { $0 };\n}",
  },
  rate: {
    detail: "How often it fires per second: a number or a function body",
    snippet: `rate: ${part(0, "1")}`,
  },
  guard: {
    detail: "Whether it may fire: a function body that returns a condition",
    snippet: "guard { return $0; }",
  },
  kernel: {
    detail: "The tokens it puts in its outputs: a function body",
    snippet: "kernel {\n\treturn { $0 };\n}",
  },
};

const expressionKeywords = ["and", "or", "not", "true", "false"] as const;

const named = (
  labels: readonly string[],
  kind: DslCompletionKind,
  detail: string,
): DslCompletion[] => labels.map((label) => ({ label, kind, detail }));

/** The names the text declares for one kind, whether or not the text is a net yet. */
const namesOf = (
  declarations: readonly DslDeclaration[],
  kind: DslDeclarationKind,
): string[] =>
  declarations.flatMap((declaration) =>
    declaration.kind === kind && declaration.name !== null
      ? [declaration.name.text]
      : [],
  );

const expressionItems = (
  declaration: DslExpressionDeclaration,
  model: ExpressionModel,
  text: string,
  from: number,
): DslCompletion[] => {
  if (text[from - 1] === ".") {
    const written = declaration.expression;
    if (written === null) {
      return [];
    }
    const { memberScopes } = analyzeExpression(
      written.text,
      model,
      declaration.kind === "metric"
        ? { kind: "metric", self: declaration.name?.text }
        : { kind: "constraint" },
    );
    const position = from - written.from;
    const scope = memberScopes.find(
      (candidate) => candidate.from <= position && position <= candidate.to,
    );
    if (scope === undefined) {
      return [];
    }
    const attributes =
      model.places.find((place) => place.name === scope.place)?.attributes ??
      [];
    return [
      ...(scope.of === "tokens"
        ? named(["count"], "attribute", "How many tokens the place holds")
        : []),
      ...attributes.map((attribute): DslCompletion => ({
        label: attribute.name,
        kind: "attribute",
        detail: attribute.type,
      })),
    ];
  }
  return [
    ...named(
      model.places.map((place) => place.name),
      "place",
      "place",
    ),
    ...named(
      model.parameters.map((parameter) => parameter.variableName),
      "parameter",
      "parameter",
    ),
    ...named(
      model.metrics
        .map((metric) => metric.name)
        .filter((name) => name !== declaration.name?.text),
      "metric",
      "metric",
    ),
    ...expressionFunctions
      // A metric is a number at one instant: it reads no stretch of a run.
      .filter(
        (entry) => declaration.kind === "constraint" || entry.group !== "time",
      )
      .map((entry): DslCompletion => ({
        label: entry.name,
        kind: "function",
        detail: `${signatureOf(entry)}: ${entry.description}`,
        snippet: `${entry.name}($0)`,
      })),
    ...named(expressionKeywords, "keyword", "expression"),
  ];
};

/** A name a function body reads, with what it holds after a dot. */
type CodeName = { label: string; detail: string; members: DslCompletion[] };

/** The names a function body of `declaration` reads. */
const codeNames = (
  declaration: DslDeclaration,
  declarations: readonly DslDeclaration[],
): CodeName[] => {
  const parameters: CodeName = {
    label: "parameters",
    detail: "The parameters of the net",
    members: named(
      namesOf(declarations, "parameter"),
      "parameter",
      "parameter",
    ),
  };
  if (declaration.kind === "transition") {
    return [
      parameters,
      {
        label: "input",
        detail: "The tokens of each input place",
        members: named(
          (declaration.arcs?.inputs ?? []).map((term) => term.place.text),
          "place",
          "input place",
        ),
      },
    ];
  }
  if (declaration.kind === "dynamics") {
    const arity = propertyOf(declaration, "arity")?.value;
    if (arity?.kind === "number" && arity.value > 1) {
      return [
        parameters,
        {
          label: "tokens",
          detail: "The tokens the equation couples, in order",
          members: [],
        },
      ];
    }
    const type = declarations.find(
      (candidate) =>
        candidate.kind === "type" &&
        candidate.name !== null &&
        candidate.name.text === declaration.type?.text,
    );
    return [
      parameters,
      {
        label: "token",
        detail: "The token the equation moves",
        members:
          type?.kind === "type"
            ? type.dimensions.map((dimension): DslCompletion => ({
                label: dimension.name.text,
                kind: "attribute",
                ...(dimension.type ? { detail: dimension.type.text } : {}),
              }))
            : [],
      },
    ];
  }
  return [];
};

/** Inside a function body, `before` the caret: its names, or what one holds after a dot. */
const codeItems = (names: CodeName[], before: string): DslCompletion[] => {
  if (!before.endsWith(".")) {
    return names.map(({ label, detail }) => ({
      label,
      kind: "value",
      detail,
    }));
  }
  // The name before the dot, read backwards from it.
  let from = before.length - 1;
  while (from > 0 && /[A-Za-z0-9_$]/u.test(before[from - 1]!)) {
    from -= 1;
  }
  const read = before.slice(from, -1);
  const isMember = before.slice(0, from).trimEnd().endsWith(".");
  return isMember
    ? []
    : (names.find(({ label }) => label === read)?.members ?? []);
};

/** The properties `declaration` does not set yet. */
const propertyItems = (declaration: DslDeclaration): DslCompletion[] =>
  Object.keys(dslProperties[declaration.kind])
    .filter((key) => propertyOf(declaration, key) === undefined)
    .map((key) => ({
      label: key,
      kind: "property",
      ...propertySnippets[key]!,
    }));

/** Where `line`, the start of a line, ends: in a `//` comment, in a text, or in neither. */
const endOf = (line: string): "comment" | "text" | "code" => {
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (character === '"') {
      quoted = !quoted;
    } else if (quoted && character === "\\") {
      index += 1;
    } else if (!quoted && line.startsWith("//", index)) {
      return "comment";
    }
  }
  return quoted ? "text" : "code";
};

const complete = (text: string, offset: number): DslCompletions => {
  const from =
    offset - /[A-Za-z0-9_]*$/u.exec(text.slice(0, offset))![0].length;
  const result = (items: DslCompletion[]): DslCompletions => ({
    from,
    to: offset,
    items,
  });
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  if (endOf(text.slice(lineStart, from)) === "comment") {
    return result([]);
  }

  const { document } = parseDsl(text);
  const { declarations } = document;
  const declaration = declarations.find(
    (candidate) => candidate.from < from && offset <= candidate.to,
  );

  if (declaration === undefined) {
    const before = text.slice(lineStart, from);
    if (before.trim() !== "") {
      return result([]);
    }
    const hasNet = declarations.some((candidate) => candidate.kind === "net");
    return result(
      dslDeclarationKinds
        .filter((kind) => kind !== "net" || !hasNet)
        .map((kind) => ({
          label: kind,
          kind: "keyword",
          ...declarationSnippets[kind],
        })),
    );
  }

  const { block } = declaration;
  const inBlock =
    block !== null && block.from < from && (!block.closed || offset < block.to);

  if (declaration.kind === "type") {
    const { brackets } = declaration;
    if (
      brackets !== null &&
      brackets.from < from &&
      (!brackets.closed || offset < brackets.to)
    ) {
      // Between the brackets: a property where one starts.
      const written = text.slice(brackets.from + 1, from);
      const starts =
        endOf(written) === "code" &&
        written.slice(written.lastIndexOf(",") + 1).trim() === "";
      return result(starts ? propertyItems(declaration) : []);
    }
    // In the block: the type of a dimension, after its colon.
    const typed =
      inBlock &&
      text
        .slice(Math.max(lineStart, block.from + 1), from)
        .trimEnd()
        .endsWith(":");
    return result(
      typed ? named(dslDimensionTypes, "type", "dimension type") : [],
    );
  }

  if (!inBlock) {
    if (
      (declaration.kind === "metric" || declaration.kind === "constraint") &&
      declaration.expressionFrom !== null &&
      from >= declaration.expressionFrom &&
      (block === null || offset <= block.from)
    ) {
      const { braces } = declaration;
      // Past the brace that closes the expression, nothing of it is left.
      return result(
        braces?.closed === true && from >= braces.to
          ? []
          : expressionItems(declaration, buildNet(document).model, text, from),
      );
    }
    // After the colon of the line: the type.
    if (
      (declaration.kind === "place" ||
        declaration.kind === "dynamics" ||
        declaration.kind === "parameter") &&
      declaration.name !== null &&
      /^\s*:\s*$/u.test(text.slice(declaration.name.to, from))
    ) {
      return result(
        declaration.kind === "parameter"
          ? named(dslParameterTypes, "type", "parameter type")
          : named(namesOf(declarations, "type"), "type", "token type"),
      );
    }
    return result([]);
  }

  // Inside the block: a function body first, then the line the caret is on.
  const code = declaration.properties.find(
    ({ value }) =>
      value?.kind === "code" &&
      value.raw.from <= from &&
      offset <= value.raw.to,
  )?.value;
  if (code?.kind === "code") {
    return result(
      codeItems(
        codeNames(declaration, declarations),
        text.slice(code.raw.from, from),
      ),
    );
  }

  const before = text.slice(Math.max(lineStart, block.from + 1), from);
  const atStart = before.trim() === "";
  const places = named(namesOf(declarations, "place"), "place", "place");

  switch (declaration.kind) {
    case "place": {
      // After `dynamics:`: the equations over the tokens of the place.
      const listed = /^\s*dynamics\s*:([^"{}]*)$/u.exec(before)?.[1];
      if (
        listed !== undefined &&
        listed.slice(listed.lastIndexOf(",") + 1).trim() === ""
      ) {
        const taken = new Set(listed.split(",").map((name) => name.trim()));
        const type = declaration.type?.text;
        return result(
          named(
            declarations.flatMap((candidate) =>
              candidate.kind === "dynamics" &&
              candidate.name !== null &&
              !taken.has(candidate.name.text) &&
              (type === undefined || candidate.type?.text === type)
                ? [candidate.name.text]
                : [],
            ),
            "equation",
            "differential equation",
          ),
        );
      }
      break;
    }
    case "transition": {
      const first = /^\s*([A-Za-z_][A-Za-z0-9_]*)/u.exec(before)?.[1];
      if (
        first !== undefined &&
        Object.hasOwn(dslProperties.transition, first)
      ) {
        return result([]);
      }
      const modes = before.includes("->")
        ? []
        : named(dslArcModes, "keyword", "how the transition reads the place");
      return result([
        ...(atStart ? propertyItems(declaration) : []),
        ...places,
        ...modes,
      ]);
    }
    case "scenario":
      if (atStart) {
        const set = new Set(
          declaration.assignments.map((assignment) => assignment.target.text),
        );
        const settable = [
          ...places,
          ...named(
            namesOf(declarations, "parameter"),
            "parameter",
            "parameter",
          ),
        ].filter(({ label }) => !set.has(label));
        return result([
          ...propertyItems(declaration),
          ...settable.map((item) => ({
            ...item,
            snippet: `${item.label} = $0`,
          })),
        ]);
      }
      break;
    default:
      break;
  }
  return result(atStart ? propertyItems(declaration) : []);
};

/**
 * What can be written at `offset` of `text`. It answers for any text: one
 * the parser cannot follow gets nothing offered.
 */
export const completeDsl = (text: string, offset: number): DslCompletions => {
  try {
    return complete(text, offset);
  } catch {
    return { from: offset, to: offset, items: [] };
  }
};
