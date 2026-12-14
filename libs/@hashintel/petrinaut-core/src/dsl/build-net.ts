/**
 * The net a parsed text describes, with what in the text does not hold
 * together: a name that is not one, a name nothing declares, a value of the
 * wrong kind, an expression that does not check.
 *
 * The text names its objects and gives no id. The net is built the way a
 * file that names its objects is read (`readNamedReferences`): each object
 * takes the id its kind and its name give, so a text builds the same ids
 * each time, and an object keeps its id while its name stands.
 */
import {
  isSupportedArity,
  MAX_DIFFERENTIAL_EQUATION_ARITY,
} from "../document/equation-arity";
import { analyzeExpression, expressionModelOfNet } from "../expression";
import { readNamedReferences } from "../file-format/named-references";
import { validateEntityName } from "../validation/entity-name";
import { createUserKeyedRecord, defineOwn } from "../validation/record-keys";
import {
  diagnosticAt,
  dslDimensionTypes,
  dslEntityKinds,
  dslParameterTypes,
  isDeclarationKind,
  labelOf,
  listSomeWords,
  listWords,
  outdent,
  propertyOf,
  type DslAssignment,
  type DslBoolean,
  type DslDeclaration,
  type DslDiagnostic,
  type DslDimensionType,
  type DslDocument,
  type DslExpressionDeclaration,
  type DslNumber,
  type DslRows,
  type DslText,
  type DslValue,
  type DslWord,
  type Span,
} from "./syntax";

import type { ExpressionModel, ExpressionTarget } from "../expression";
import type {
  Color,
  ColorElementType,
  DifferentialEquation,
  InputArc,
  Metric,
  ModelConstraint,
  OutputArc,
  Parameter,
  Place,
  PlaceDynamicsTerm,
  Scenario,
  SDCPN,
  Transition,
} from "../types/sdcpn";

type NamedKind = keyof typeof dslEntityKinds;

/** The colours token types take in turn, where the text gives none. */
const typeColors = [
  "#3b82f6",
  "#f59e0b",
  "#10b981",
  "#ef4444",
  "#8b5cf6",
  "#14b8a6",
] as const;

const arcTypes: Record<string, InputArc["type"]> = {
  read: "read",
  inhibit: "inhibitor",
};

/** The type of the model each type name of the DSL stands for. */
const modelTypes = {
  Real: "real",
  Integer: "integer",
  Boolean: "boolean",
  Uuid: "uuid",
  String: "string",
} as const satisfies Record<DslDimensionType, ColorElementType>;

/** The name the DSL writes each type of the model with. */
const typeNames = Object.fromEntries(
  Object.entries(modelTypes).map(([name, type]) => [type, name]),
) as Record<ColorElementType, DslDimensionType>;

/** A value a dimension of each type takes, for a message that shows one. */
const exampleValues: Record<ColorElementType, string> = {
  real: "0",
  integer: "0",
  boolean: "false",
  uuid: '"…"',
  string: '"…"',
  enum: '"…"',
};

type TokenRow = (number | boolean | string)[];

/**
 * An object as the text gives it: by its name, with no id yet. What it
 * refers to, it holds by name where the net holds an id.
 */
type Written<Entity> = Omit<Entity, "id">;
type WrittenType = Omit<Written<Color>, "elements"> & {
  elements: Written<Color["elements"][number]>[];
};

export type DslBuild = {
  /** Built whatever the text holds: read it only where `structure` is empty. */
  net: SDCPN;
  /** The names an expression of the net reads. */
  model: ExpressionModel;
  /** What keeps the text from being a net. */
  structure: DslDiagnostic[];
  /** What does not check in an expression or is missing for a run. The net is a net all the same. */
  content: DslDiagnostic[];
};

/** The value of the property `key` of a declaration, where it is set and is of `kind`. */
const valueOf = <Kind extends DslValue["kind"]>(
  declaration: DslDeclaration,
  key: string,
  kind: Kind,
): Extract<DslValue, { kind: Kind }> | undefined => {
  const value = propertyOf(declaration, key)?.value;
  return value?.kind === kind
    ? (value as Extract<DslValue, { kind: Kind }>)
    : undefined;
};

/** The texts a declaration gives for readers: its title, where it is not blank, and its description. */
const describe = (
  declaration: DslDeclaration,
): { title?: string; description?: string } => {
  const title = valueOf(declaration, "title", "text")?.value.trim();
  const description = valueOf(declaration, "description", "text");
  return {
    ...(title === undefined || title === "" ? {} : { title }),
    ...(description === undefined ? {} : { description: description.value }),
  };
};

/**
 * An expression as the net keeps it: its lines without the indentation they
 * share in the text, and without the spaces a comment was read as.
 */
const storedExpression = (written: string): string => {
  const [first = "", ...rest] = written.split("\n");
  return [first.trimEnd(), ...outdent(rest)].join("\n");
};

/** The most dimensions a message about a token names, before it counts or leaves out the rest. */
const maxDimensionsNamed = 3;

/** `compute` of a key, kept for the next call with the same key. */
const kept = <Key extends object, Value>(
  compute: (key: Key) => Value,
): ((key: Key) => Value) => {
  const cache = new WeakMap<Key, Value>();
  return (key) => {
    if (!cache.has(key)) {
      cache.set(key, compute(key));
    }
    return cache.get(key)!;
  };
};

// A type's dimensions are one list for all its places, so what is asked of
// the list is computed once, however many token lists are written for it.
const dimensionsByName = kept(
  (dimensions: WrittenType["elements"]) =>
    new Map(dimensions.map((dimension) => [dimension.name, dimension])),
);
const dimensionsListed = kept((dimensions: WrittenType["elements"]) =>
  listSomeWords(
    dimensions.map((dimension) => dimension.name),
    "dimensions",
  ),
);

/** The net of `document`, and every diagnostic that is not one of syntax. */
export const buildNet = (document: DslDocument): DslBuild => {
  const structure: DslDiagnostic[] = [];
  const content: DslDiagnostic[] = [];
  const error = (span: Span, message: string): void => {
    structure.push(diagnosticAt(span, message));
  };

  /** A number too large to be one. The reader has reported it, so no check reports it again. */
  const isOutside = (value: DslBoolean | DslNumber | DslText | DslRows) =>
    value.kind === "number" && !Number.isFinite(value.value);

  /** Whether `value` is one a parameter or a dimension of `type` takes. Where it is not, it is reported by `name`. */
  const fits = (
    name: string,
    value: DslBoolean | DslNumber | DslText | DslRows,
    type: ColorElementType,
  ): value is DslBoolean | DslNumber | DslText => {
    const isOfType =
      type === "boolean"
        ? value.kind === "boolean"
        : type === "real" || type === "integer"
          ? value.kind === "number" &&
            (type === "real" || Number.isInteger(value.value))
          : value.kind === "text";
    if (!isOfType && !isOutside(value)) {
      error(
        value,
        `\`${name}\` is of type ${typeNames[type]}: it takes a value such as ${exampleValues[type]}.`,
      );
    }
    return isOfType;
  };

  /** The whole number `value` writes, `least` or more. Where it writes none, `message` is reported. */
  const wholeFrom = (
    value: DslNumber | DslBoolean | DslRows,
    least: number,
    message: string,
  ): number | undefined => {
    if (
      value.kind === "number" &&
      Number.isInteger(value.value) &&
      value.value >= least
    ) {
      return value.value;
    }
    if (!isOutside(value)) {
      error(value, message);
    }
    return undefined;
  };

  // The names: each one of its kind, and no two alike.
  const sharing = new Map<string, DslDeclaration[]>();
  for (const declaration of document.declarations) {
    if (declaration.kind === "net" || declaration.name === null) {
      continue;
    }
    const name = declaration.name.text;
    const validation = validateEntityName(
      dslEntityKinds[declaration.kind],
      name,
    );
    if (isDeclarationKind(name)) {
      error(
        declaration.name,
        `\`${name}\` is a keyword that opens a declaration, so no ${labelOf(declaration.kind)} can take it as its name.`,
      );
    } else if (!validation.valid) {
      error(declaration.name, validation.error);
    }
    const sharers = sharing.get(name) ?? [];
    sharers.push(declaration);
    sharing.set(name, sharers);
  }
  for (const [name, declarations] of sharing) {
    if (declarations.length > 1) {
      for (const declaration of declarations) {
        error(
          declaration.name!,
          `\`${name}\` is declared ${declarations.length} times. Every name of a net is unique, whatever it names.`,
        );
      }
    }
  }

  /** The declarations of one kind that have a name, the first of each name. */
  const declared = <Kind extends NamedKind>(kind: Kind) =>
    document.declarations.flatMap((declaration) =>
      declaration.kind === kind &&
      declaration.name !== null &&
      sharing.get(declaration.name.text)?.[0] === declaration
        ? [
            {
              declaration: declaration as Extract<
                DslDeclaration,
                { kind: Kind }
              >,
              name: declaration.name.text,
            },
          ]
        : [],
    );

  const types = declared("type").map(
    ({ declaration, name: typeName }, index): WrittenType => {
      const seen = new Set<string>();
      const elements: WrittenType["elements"] = [];
      for (const dimension of declaration.dimensions) {
        const name = dimension.name.text;
        const validation = validateEntityName("typeElement", name);
        if (!validation.valid) {
          error(dimension.name, validation.error);
        }
        if (seen.has(name)) {
          error(
            dimension.name,
            `\`${name}\` is already a dimension of \`${typeName}\`.`,
          );
        }
        seen.add(name);
        if (dimension.type === null) {
          continue;
        }
        const written = dimension.type.text;
        const type = dslDimensionTypes.find(
          (candidate) => candidate === written,
        );
        if (type === undefined) {
          error(
            dimension.type,
            `\`${written}\` is not a type of dimension. A dimension is ${listWords(dslDimensionTypes)}.`,
          );
          continue;
        }
        elements.push({ name, type: modelTypes[type] });
      }
      return {
        name: typeName,
        ...describe(declaration),
        iconSlug: "circle",
        displayColor:
          valueOf(declaration, "color", "color")?.text ??
          typeColors[index % typeColors.length] ??
          "#3b82f6",
        elements,
      };
    },
  );
  const typeByName = new Map(types.map((type) => [type.name, type]));

  /** The token type `word` names. Null where it names none, which is reported. */
  const typeIdOf = (word: DslWord | null): string | null => {
    if (word === null || typeByName.has(word.text)) {
      return word?.text ?? null;
    }
    error(word, `No token type is called \`${word.text}\`.`);
    return null;
  };

  const parameters = declared("parameter").flatMap(
    ({ declaration, name }): Written<Parameter>[] => {
      const { value } = declaration;
      if (value === null) {
        return [];
      }
      const written = declaration.type;
      const named = dslParameterTypes.find(
        (candidate) => candidate === written?.text,
      );
      if (written !== null && named === undefined) {
        error(
          written,
          `\`${written.text}\` is not a type of parameter. A parameter is ${listWords(dslParameterTypes)}.`,
        );
      }
      const type =
        named === undefined
          ? value.kind === "boolean"
            ? "boolean"
            : "real"
          : modelTypes[named];
      fits(name, value, type);
      return [
        {
          name,
          ...describe(declaration),
          type,
          defaultValue:
            value.kind === "boolean" ? String(value.value) : value.text,
        },
      ];
    },
  );
  const parameterByName = new Map(
    parameters.map((parameter) => [parameter.name, parameter]),
  );

  const equations = declared("dynamics").map(
    ({ declaration, name }): Written<DifferentialEquation> => {
      const colorId = typeIdOf(declaration.type);
      const written = valueOf(declaration, "arity", "number");
      const isArity = written !== undefined && isSupportedArity(written.value);
      if (written !== undefined && !isArity) {
        error(
          written,
          `An arity is a whole number of tokens, from 1 to ${MAX_DIFFERENTIAL_EQUATION_ARITY}.`,
        );
      }
      const arity = isArity ? written.value : 1;
      const derivative = valueOf(declaration, "derivative", "code");
      if (derivative === undefined) {
        const dimension =
          typeByName.get(colorId ?? "")?.elements[0]?.name ?? "x";
        content.push(
          diagnosticAt(
            declaration.name!,
            `\`${name}\` has no \`derivative\`: the function body that returns how fast each dimension of a token changes, as in \`derivative { return { ${dimension}: 1 }; }\`.`,
          ),
        );
      }
      return {
        name,
        ...describe(declaration),
        colorId,
        // An equation with no body yet changes nothing.
        code:
          derivative?.code ??
          (arity === 1
            ? "return {};"
            : `return [${Array.from({ length: arity }, () => "{}").join(", ")}];`),
        arity,
      };
    },
  );
  const equationByName = new Map(
    equations.map((equation) => [equation.name, equation]),
  );

  const places = declared("place").map(
    ({ declaration, name }): Written<Place> => {
      const colorId = typeIdOf(declaration.type);

      const dynamics: PlaceDynamicsTerm[] = [];
      const listed = propertyOf(declaration, "dynamics");
      if (listed !== undefined && declaration.type === null) {
        error(
          listed.key,
          `\`${name}\` has no token type, and dynamics change what a token carries. Name one on its line, as in \`place ${name}: Body\`.`,
        );
      }
      if (listed?.value?.kind === "words") {
        for (const word of listed.value.words) {
          const equation = equationByName.get(word.text);
          if (equation === undefined) {
            error(word, `No differential equation is called \`${word.text}\`.`);
          } else if (
            dynamics.some((term) => term.differentialEquationId === word.text)
          ) {
            error(word, `\`${word.text}\` is already in this list.`);
          } else if (
            colorId !== null &&
            equation.colorId !== null &&
            equation.colorId !== colorId
          ) {
            error(
              word,
              `\`${word.text}\` is over \`${equation.colorId}\`, and the tokens of \`${name}\` are \`${colorId}\`.`,
            );
          } else {
            dynamics.push({ differentialEquationId: word.text });
          }
        }
      }
      const written = valueOf(declaration, "capacity", "number");
      const capacity =
        written &&
        wholeFrom(
          written,
          0,
          "A capacity is a whole number of tokens, 0 or more.",
        );
      return {
        name,
        ...describe(declaration),
        colorId,
        dynamicsEnabled: dynamics.length > 0,
        ...(dynamics.length > 0 ? { dynamics } : {}),
        ...(capacity === undefined ? {} : { capacity }),
        x: 0,
        y: 0,
      };
    },
  );
  const placeByName = new Map(places.map((place) => [place.name, place]));

  /** The dimensions the tokens of a place carry. None for a place with no token type. */
  const dimensionsOf = (placeName: string): WrittenType["elements"] => {
    const typeName = placeByName.get(placeName)?.colorId;
    return typeName == null ? [] : (typeByName.get(typeName)?.elements ?? []);
  };

  const transitions = declared("transition").map(
    ({ declaration, name }): Written<Transition> => {
      const arcsOf = <IsInput extends boolean>(
        isInput: IsInput,
      ): (IsInput extends true ? InputArc : OutputArc)[] => {
        const seen = new Set<string>();
        const terms = isInput
          ? declaration.arcs?.inputs
          : declaration.arcs?.outputs;
        return (terms ?? []).flatMap((term) => {
          const placeId = term.place.text;
          const problemsBefore = structure.length;
          if (!placeByName.has(placeId)) {
            error(term.place, `No place is called \`${placeId}\`.`);
          }
          if (seen.has(placeId)) {
            error(
              term.place,
              `\`${placeId}\` is already on this side of the arrow. A weight says how many tokens, as in \`2 ${placeId}\`.`,
            );
          }
          seen.add(placeId);
          const weight =
            term.weight === null
              ? 1
              : wholeFrom(
                  term.weight,
                  1,
                  "A weight is a whole number of tokens, 1 or more.",
                );
          if (term.mode !== null && !isInput) {
            error(
              term.mode,
              `Only an input of the transition is written with \`${term.mode.text}\`.`,
            );
          }
          if (weight === undefined || structure.length > problemsBefore) {
            return [];
          }
          const arc = { placeId, weight };
          return [
            (isInput
              ? { ...arc, type: arcTypes[term.mode?.text ?? ""] ?? "standard" }
              : arc) as IsInput extends true ? InputArc : OutputArc,
          ];
        });
      };
      const inputArcs = arcsOf(true);
      const outputArcs = arcsOf(false);

      const rate = propertyOf(declaration, "rate");
      const guard = propertyOf(declaration, "guard");
      if (rate !== undefined && guard !== undefined) {
        error(
          guard.key,
          "A transition has a `rate` or a `guard`, and this one has both.",
        );
      }
      if (rate?.value?.kind === "number" && rate.value.value < 0) {
        error(rate.value, "A rate is a number, 0 or more.");
      }
      const logic = rate?.value ?? guard?.value;
      let lambdaCode = "return true;";
      if (logic?.kind === "code") {
        lambdaCode = logic.code;
      } else if (logic?.kind === "number") {
        lambdaCode = `return ${logic.value};`;
      }

      const kernel = valueOf(declaration, "kernel", "code");
      const typedOutputs = (declaration.arcs?.outputs ?? [])
        .map((term) => term.place.text)
        .filter((placeId) => dimensionsOf(placeId).length > 0);
      if (kernel === undefined && typedOutputs.length > 0) {
        content.push(
          diagnosticAt(
            declaration.name!,
            `\`${name}\` puts tokens in ${listWords(typedOutputs)}, and a token there carries values: a \`kernel\` says what each new token holds.`,
          ),
        );
      }

      return {
        name,
        ...describe(declaration),
        inputArcs,
        outputArcs,
        lambdaType: rate === undefined ? "predicate" : "stochastic",
        lambdaCode,
        transitionKernelCode: kernel?.code ?? "",
        x: 0,
        y: 0,
      };
    },
  );

  // Expressions read the places, the parameters and the metrics of the text.
  const writtenMetrics = declared("metric").filter(
    ({ declaration }) => declaration.expression !== null,
  );
  // A place of the text holds its token type by name, so the name stands
  // for the id where the model looks one up.
  const model: ExpressionModel = {
    ...expressionModelOfNet({
      places: places.map((place) => ({ ...place, id: place.name })),
      types: types.map((type) => ({ ...type, id: type.name })),
      parameters,
    }),
    metrics: writtenMetrics.map(({ declaration, name }) => ({
      name,
      expression: declaration.expression!.text,
    })),
  };
  const check = (
    declaration: DslExpressionDeclaration,
    target: ExpressionTarget,
  ) => {
    const { from, text } = declaration.expression!;
    const analysis = analyzeExpression(text, model, target);
    for (const diagnostic of analysis.diagnostics) {
      content.push(
        diagnosticAt(
          { from: from + diagnostic.from, to: from + diagnostic.to },
          diagnostic.message,
        ),
      );
    }
    return analysis;
  };

  const metrics = writtenMetrics.map(
    ({ declaration, name }): Written<Metric> => {
      check(declaration, { kind: "metric", self: name });
      return {
        name,
        ...describe(declaration),
        expression: storedExpression(declaration.expression!.text),
      };
    },
  );

  const constraints = declared("constraint").flatMap(
    ({ declaration, name }): Written<ModelConstraint>[] => {
      if (declaration.expression === null) {
        return [];
      }
      check(declaration, { kind: "constraint" });
      return [
        {
          name,
          ...describe(declaration),
          expression: storedExpression(declaration.expression.text),
        },
      ];
    },
  );

  /** The tokens of a place as the model keeps them: one row of values per token, in the order of the dimensions. */
  const rowsOf = (
    placeName: string,
    written: DslRows,
    dimensions: WrittenType["elements"],
  ): TokenRow[] | null => {
    const problemsBefore = structure.length;
    const dimensionByName = dimensionsByName(dimensions);
    // A row is read in a number of steps that grows with what it writes, and
    // says once what it leaves out: many rows that leave out many dimensions
    // are then no more work, and no more diagnostics, than their text is long.
    const rows = written.rows.map((row): TokenRow => {
      const fields = new Map<string, (typeof row.fields)[number]>();
      let set = 0;
      for (const field of row.fields) {
        const { key } = field;
        if (fields.has(key.text)) {
          error(key, `\`${key.text}\` is already set in this token.`);
          continue;
        }
        fields.set(key.text, field);
        if (dimensionByName.has(key.text)) {
          set += 1;
        } else {
          error(
            key,
            `\`${key.text}\` is not a dimension of the tokens of \`${placeName}\`. They carry ${dimensionsListed(dimensions)}.`,
          );
        }
      }
      if (set < dimensions.length) {
        const missing: string[] = [];
        for (const dimension of dimensions) {
          if (!fields.has(dimension.name)) {
            missing.push(dimension.name);
            if (missing.length === maxDimensionsNamed) {
              break;
            }
          }
        }
        const more = dimensions.length - set - missing.length;
        error(
          row,
          `This token has no ${listWords(missing)}${more > 0 ? `, and ${more} more of its dimensions` : ""}.`,
        );
        for (const [name, { value }] of fields) {
          const dimension = dimensionByName.get(name);
          if (dimension) {
            fits(name, value, dimension.type);
          }
        }
        return [];
      }
      return dimensions.map((dimension) => {
        const { value } = fields.get(dimension.name)!;
        fits(dimension.name, value, dimension.type);
        return value.value;
      });
    });
    return structure.length === problemsBefore ? rows : null;
  };

  const scenarios = declared("scenario").map(
    ({ declaration, name: scenarioName }): Written<Scenario> => {
      const initialTokens = createUserKeyedRecord<string | TokenRow[]>();
      const parameterOverrides = createUserKeyedRecord<string>();
      const seen = new Set<string>();
      const set = ({ target, value }: DslAssignment): void => {
        const name = target.text;
        if (seen.has(name)) {
          error(target, `\`${name}\` is already set in this scenario.`);
          return;
        }
        seen.add(name);
        if (value === null) {
          return;
        }
        const parameter = parameterByName.get(name);
        if (placeByName.has(name)) {
          const dimensions = dimensionsOf(name);
          if (dimensions.length === 0) {
            const count = wholeFrom(
              value,
              0,
              `\`${name}\` takes the number of tokens it starts with: a whole number, 0 or more.`,
            );
            if (count !== undefined) {
              defineOwn(initialTokens, name, String(count));
            }
            return;
          }
          if (value.kind !== "rows") {
            error(
              value,
              `A token of \`${name}\` carries values, so each one is written: \`${name} = [{ ${dimensions
                .slice(0, maxDimensionsNamed)
                .map(
                  (dimension) =>
                    `${dimension.name}: ${exampleValues[dimension.type]}`,
                )
                .join(
                  ", ",
                )}${dimensions.length > maxDimensionsNamed ? ", …" : ""} }]\`.`,
            );
            return;
          }
          const rows = rowsOf(name, value, dimensions);
          if (rows !== null) {
            defineOwn(initialTokens, name, rows);
          }
        } else if (parameter !== undefined) {
          if (fits(name, value, parameter.type)) {
            defineOwn(parameterOverrides, name, String(value.value));
          }
        } else {
          error(target, `No place and no parameter is called \`${name}\`.`);
        }
      };
      declaration.assignments.forEach(set);
      return {
        name: scenarioName,
        ...describe(declaration),
        scenarioParameters: [],
        parameterOverrides,
        initialState: { type: "per_place", content: initialTokens },
      };
    },
  );

  const description =
    document.net && valueOf(document.net, "description", "text");
  // Each object takes the id of its kind and its name, and what holds a
  // name holds that id: an arc its place, a place its token type and its
  // equations, a scenario the places and the parameters it sets.
  const net = readNamedReferences<unknown>({
    ...(description ? { description: description.value } : {}),
    places,
    transitions,
    types,
    differentialEquations: equations,
    parameters,
    ...(scenarios.length > 0 ? { scenarios } : {}),
    ...(metrics.length > 0 ? { metrics } : {}),
    ...(constraints.length > 0 ? { constraints } : {}),
  }).document as SDCPN;

  return { net, model, structure, content };
};
