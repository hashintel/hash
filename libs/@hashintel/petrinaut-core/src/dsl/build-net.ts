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
import { analyzeExpression } from "../expression/expression";
import { writeMetricExpression } from "../expression/metric-code";
import { expressionModelOfNet } from "../expression/net-model";
import { readNamedReferences } from "../file-format/named-references";
import {
  validateEntityName,
  type EntityNameKind,
} from "../validation/entity-name";
import { createUserKeyedRecord, defineOwn } from "../validation/record-keys";
import {
  dslDimensionTypes,
  dslParameterTypes,
  listWords,
  propertyOf,
  type DslAssignment,
  type DslDeclaration,
  type DslDeclarationKind,
  type DslDiagnostic,
  type DslDimensionType,
  type DslDocument,
  type DslExpressionDeclaration,
  type DslRows,
  type DslValue,
  type Span,
} from "./syntax";

import type { ExpressionModel, ExpressionTarget } from "../expression/model";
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

type NamedKind = Exclude<DslDeclarationKind, "net">;

const entityKinds: Record<NamedKind, EntityNameKind> = {
  type: "type",
  parameter: "parameter",
  dynamics: "differentialEquation",
  place: "place",
  transition: "transition",
  metric: "metric",
  constraint: "constraint",
  scenario: "scenario",
};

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
  const [first = "", ...rest] = written
    .split("\n")
    .map((line) => line.trimEnd());
  let indentation = Infinity;
  for (const line of rest) {
    if (line !== "") {
      indentation = Math.min(indentation, /^[ \t]*/u.exec(line)![0].length);
    }
  }
  return [
    first,
    ...rest.map((line) => line.slice(Math.min(indentation, line.length))),
  ].join("\n");
};

/** The net of `document`, and every diagnostic that is not one of syntax. */
export const buildNet = (document: DslDocument): DslBuild => {
  const structure: DslDiagnostic[] = [];
  const content: DslDiagnostic[] = [];
  const error = (span: Span, message: string): void => {
    structure.push({
      from: span.from,
      to: Math.max(span.to, span.from + 1),
      severity: "error",
      message,
    });
  };

  // The names: each one of its kind, and no two alike.
  const sharing = new Map<string, DslDeclaration[]>();
  for (const declaration of document.declarations) {
    if (declaration.kind === "net" || declaration.name === null) {
      continue;
    }
    const name = declaration.name.text;
    const validation = validateEntityName(entityKinds[declaration.kind], name);
    if (!validation.valid) {
      error(declaration.name, validation.error);
    }
    sharing.set(name, [...(sharing.get(name) ?? []), declaration]);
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
      const color = valueOf(declaration, "color", "color");
      if (color !== undefined && !/^#[0-9a-fA-F]{6}$/u.test(color.value)) {
        error(color, "A color is written `#rrggbb`, as in `#3b82f6`.");
      }
      return {
        name: typeName,
        ...describe(declaration),
        iconSlug: "circle",
        displayColor:
          color?.value ?? typeColors[index % typeColors.length] ?? "#3b82f6",
        elements,
      };
    },
  );
  const typeByName = new Map(types.map((type) => [type.name, type]));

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
      if (type === "boolean" && value.kind !== "boolean") {
        error(value, "A parameter of type Boolean is true or false.");
      } else if (type !== "boolean" && value.kind === "boolean") {
        error(value, `A parameter of type ${typeNames[type]} takes a number.`);
      } else if (
        type === "integer" &&
        value.kind === "number" &&
        !Number.isInteger(value.value)
      ) {
        error(value, "A parameter of type Integer takes a whole number.");
      }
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
      const { type } = declaration;
      if (type !== null && !typeByName.has(type.text)) {
        error(type, `No token type is called \`${type.text}\`.`);
      }
      const written = valueOf(declaration, "arity", "number");
      const fits =
        written === undefined ||
        (Number.isInteger(written.value) && written.value >= 1);
      if (written !== undefined && !fits) {
        error(written, "An arity is a whole number of tokens, 1 or more.");
      }
      const arity = written !== undefined && fits ? written.value : 1;
      const derivative = valueOf(declaration, "derivative", "code");
      if (derivative === undefined) {
        const dimension =
          (type === null ? undefined : typeByName.get(type.text))?.elements[0]
            ?.name ?? "x";
        content.push({
          from: declaration.name!.from,
          to: declaration.name!.to,
          severity: "error",
          message: `\`${name}\` has no \`derivative\`: the function body that returns how fast each dimension of a token changes, as in \`derivative { return { ${dimension}: 1 }; }\`.`,
        });
      }
      return {
        name,
        ...describe(declaration),
        colorId: type !== null && typeByName.has(type.text) ? type.text : null,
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
      const { type } = declaration;
      if (type !== null && !typeByName.has(type.text)) {
        error(type, `No token type is called \`${type.text}\`.`);
      }
      const colorId =
        type !== null && typeByName.has(type.text) ? type.text : null;

      const dynamics: PlaceDynamicsTerm[] = [];
      const listed = propertyOf(declaration, "dynamics");
      if (listed !== undefined && type === null) {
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
      const capacity = valueOf(declaration, "capacity", "number");
      const capacityFits =
        capacity !== undefined &&
        Number.isInteger(capacity.value) &&
        capacity.value >= 0;
      if (capacity !== undefined && !capacityFits) {
        error(capacity, "A capacity is a whole number of tokens, 0 or more.");
      }
      return {
        name,
        ...describe(declaration),
        colorId,
        dynamicsEnabled: dynamics.length > 0,
        ...(dynamics.length > 0 ? { dynamics } : {}),
        ...(capacityFits ? { capacity: capacity.value } : {}),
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
          let fits = true;
          if (!placeByName.has(placeId)) {
            error(term.place, `No place is called \`${placeId}\`.`);
            fits = false;
          }
          if (seen.has(placeId)) {
            error(
              term.place,
              `\`${placeId}\` is already on this side of the arrow. A weight says how many tokens, as in \`2 ${placeId}\`.`,
            );
            fits = false;
          }
          seen.add(placeId);
          if (
            term.weight !== null &&
            (!Number.isInteger(term.weight.value) || term.weight.value < 1)
          ) {
            error(
              term.weight,
              "A weight is a whole number of tokens, 1 or more.",
            );
            fits = false;
          }
          if (term.mode !== null && !isInput) {
            error(
              term.mode,
              `Only an input of the transition is written with \`${term.mode.text}\`.`,
            );
            fits = false;
          }
          if (!fits) {
            return [];
          }
          const arc = { placeId, weight: term.weight?.value ?? 1 };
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
        lambdaCode = `return ${logic.text};`;
      }

      const kernel = valueOf(declaration, "kernel", "code");
      const typedOutputs = (declaration.arcs?.outputs ?? [])
        .map((term) => term.place.text)
        .filter((placeId) => dimensionsOf(placeId).length > 0);
      if (kernel === undefined && typedOutputs.length > 0) {
        content.push({
          from: declaration.name!.from,
          to: declaration.name!.to,
          severity: "error",
          message: `\`${name}\` puts tokens in ${listWords(typedOutputs)}, and a token there carries values: a \`kernel\` says what each new token holds.`,
        });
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
      content.push({
        from: from + diagnostic.from,
        to: Math.max(from + diagnostic.to, from + diagnostic.from + 1),
        severity: "error",
        message: diagnostic.message,
      });
    }
    return analysis;
  };

  const metrics = writtenMetrics.map(
    ({ declaration, name }): Written<Metric> => {
      const { lowered } = check(declaration, { kind: "metric", self: name });
      return {
        name,
        ...describe(declaration),
        code: writeMetricExpression(
          storedExpression(declaration.expression!.text),
          lowered?.kind === "metric" ? lowered.body : null,
          "",
        ),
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
    const rows = written.rows.map((row): TokenRow => {
      for (const { key } of row.fields) {
        if (!dimensions.some((dimension) => dimension.name === key.text)) {
          error(
            key,
            `\`${key.text}\` is not a dimension of the tokens of \`${placeName}\`. They carry ${listWords(dimensions.map((dimension) => dimension.name))}.`,
          );
        }
      }
      return dimensions.map((dimension) => {
        const field = row.fields.find(({ key }) => key.text === dimension.name);
        if (field === undefined) {
          error(row, `This token has no \`${dimension.name}\`.`);
          return 0;
        }
        const { value } = field;
        const isNumber =
          dimension.type === "real" || dimension.type === "integer";
        const expected = isNumber
          ? "number"
          : dimension.type === "boolean"
            ? "boolean"
            : "text";
        if (
          value.kind !== expected ||
          (dimension.type === "integer" &&
            value.kind === "number" &&
            !Number.isInteger(value.value))
        ) {
          error(
            value,
            `\`${dimension.name}\` is of type ${typeNames[dimension.type]}: it takes a value such as ${exampleValues[dimension.type]}.`,
          );
        }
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
            if (
              value.kind !== "number" ||
              !Number.isInteger(value.value) ||
              value.value < 0
            ) {
              error(
                value,
                `\`${name}\` takes the number of tokens it starts with: a whole number, 0 or more.`,
              );
              return;
            }
            defineOwn(initialTokens, name, value.text);
            return;
          }
          if (value.kind !== "rows") {
            error(
              value,
              `A token of \`${name}\` carries values, so each one is written: \`${name} = [{ ${dimensions.map((dimension) => `${dimension.name}: ${exampleValues[dimension.type]}`).join(", ")} }]\`.`,
            );
            return;
          }
          const rows = rowsOf(name, value, dimensions);
          if (rows !== null) {
            defineOwn(initialTokens, name, rows);
          }
        } else if (parameter !== undefined) {
          if (
            value.kind === "rows" ||
            (parameter.type === "boolean") !== (value.kind === "boolean") ||
            (parameter.type === "integer" &&
              value.kind === "number" &&
              !Number.isInteger(value.value))
          ) {
            error(
              value,
              `\`${name}\` is a parameter of type ${parameter.type}, and this is not a value of that type.`,
            );
            return;
          }
          defineOwn(
            parameterOverrides,
            name,
            value.kind === "number" ? value.text : String(value.value),
          );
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

  const netLine = document.declarations.find(
    (declaration) => declaration.kind === "net",
  );
  const description = netLine
    ? valueOf(netLine, "description", "text")
    : undefined;
  // Each object takes the id of its kind and its name, and what holds a
  // name holds that id: an arc its place, a place its token type and its
  // equations, a scenario the places and the parameters it sets.
  const net = readNamedReferences<unknown>({
    ...(description === undefined ? {} : { description: description.value }),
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
