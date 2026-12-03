import ts from "@typescript/typescript6";

import { getArcEndpoint } from "../../document/arc-endpoints";
import { isSupportedArity } from "../../document/equation-arity";
import {
  createTransitionLogicAvailabilityReader,
  DEFAULT_PETRINAUT_EXTENSIONS,
  getEffectiveTransitionLambdaType,
  type PetrinautExtensionSettings,
} from "../../extensions/extensions";
import {
  AMBIENT_INPUT_NAMES,
  buildLambdaContext,
  dynamicsInputName,
  getStateConstraintExpression,
  type DualFormSurfaceKind,
} from "../../hir";
import { createArcTokenTypeResolver } from "../../hir/arc-token-type";
import {
  adHocSlotKey,
  isValidAdHocVariableName,
  type AdHocScenarioState,
  type AdHocSlot,
  type AdHocValue,
} from "../../scenario/ad-hoc/ad-hoc-scenario";
import { SCENARIO_HELPER_TYPE_DECLARATIONS } from "../../scenario/helpers";
import { TYPE_POLICIES } from "../../tokens/type-policies";
import { applyFormWrapper } from "./create-language-service-host";
import { getItemFilePath, VISUALIZER_JSX_PACKAGE } from "./file-paths";

import type { ConstraintSpace } from "../../constraints/constraint";
import type {
  Color,
  ColorElementType,
  ComponentReference,
  InputArc,
  OutputArc,
  SDCPN,
  ScenarioParameter,
} from "../../types/sdcpn";
import type { VirtualFile } from "./create-language-service-host";

/**
 * Sanitizes a color ID to be a valid TypeScript identifier.
 * Removes all characters that are not valid suffixes for TypeScript identifiers
 * (keeps only letters, digits, and underscores).
 */
function sanitizeColorId(colorId: string): string {
  return colorId.replace(/[^a-zA-Z0-9_]/g, "");
}

/** What a token type's record type is generated from. */
type TokenTypeShape = {
  id: string;
  elements: readonly { id: string; type: ColorElementType }[];
};

/**
 * What tells a token type's generated types from every other's: its
 * sanitized id for a type of the root net, as in `Color_<id>`. An id is
 * unique within its net only, so a type of a component carries the component
 * too, `<component id>__<id>`, behind its import for a component of a
 * library.
 */
function colorTypeSuffix(
  colorId: string,
  component?: ComponentReference,
): string {
  const owner = component
    ? [...(component.from === undefined ? [] : [component.from]), component.id]
    : [];
  return [...owner, colorId].map(sanitizeColorId).join("__");
}

/**
 * Maps SDCPN element types to TypeScript types. `ratio` is a scenario
 * parameter type (not a `ColorElementType`), so it is handled here rather
 * than in the type-policy registry.
 */
function toTsType(type: ColorElementType | "ratio"): string {
  return type === "ratio" ? "number" : TYPE_POLICIES[type].tsInputType;
}

/**
 * Dynamics derivatives only apply to continuous (real) attributes. Discrete
 * elements are typed `?: never` rather than omitted: user code returns
 * derivatives through `tokens.map(...)`, whose result is not a fresh object
 * literal, so excess property checks would not reject extra keys — `never`
 * rejects them in any assignment.
 */
function toDynamicsDerivativeType(color: Color): string {
  const properties = color.elements
    .map((element) =>
      element.type === "real"
        ? `  ${element.id}?: number;`
        : `  ${element.id}?: never;`,
    )
    .join("\n");

  return properties.length > 0
    ? `{\n${properties}\n}`
    : "Record<string, never>";
}

/**
 * Kernel output token type, generated per element:
 *
 * - `real` attributes may additionally be produced as a `Distribution` when
 *   stochasticity is enabled — the generic `Probabilistic<T>` mapped type
 *   could not distinguish integer from real (both are `number`), so the type
 *   is generated per element instead.
 * - `uuid` attributes are OPTIONAL (omitted values are auto-generated from
 *   the seeded simulation RNG) and also accept UUID strings and the
 *   `Uuid.generate()` / `Uuid.from(value)` sentinels.
 * - Other discrete attributes (`integer`, `boolean`, `string`) must be plain
 *   values (`string` never takes a Distribution or a sentinel).
 */
function toKernelOutputTokenType(
  color: TokenTypeShape,
  stochasticityEnabled: boolean,
): string {
  const properties = color.elements
    .map((element) => {
      if (element.type === "real" && stochasticityEnabled) {
        return `  ${element.id}: number | Distribution;`;
      }
      const policy = TYPE_POLICIES[element.type];
      return `  ${element.id}${policy.kernelOutputOptional ? "?" : ""}: ${
        policy.tsKernelOutputType
      };`;
    })
    .join("\n");

  return properties.length > 0
    ? `{\n${properties}\n}`
    : "Record<string, never>";
}

/**
 * Builds a dual-form code file for a dynamics/lambda/kernel item. The module
 * wrapper declares the constructor for `export default <Ctor>(...)` code; the
 * body wrapper types the code as a bare function body whose parameters are
 * the surface's ambient input object and `parameters`.
 *
 * The body wrapper's suffix appends an unreachable `return undefined as
 * never;` so an empty or unfinished body is not a TypeScript error (no
 * TS2355/TS2366) — the HIR lint reports a missing `return` with a
 * friendlier, correctly-positioned message, and an empty lambda is valid
 * (the runtime default applies). Unlike widening the return type with
 * `| void`, this keeps mismatch messages exact ("not assignable to type
 * 'boolean'", with no `void` the user never wrote).
 */
function dualFormCodeFile(options: {
  content: string;
  surface: DualFormSurfaceKind;
  /** Lines injected before module-form code (constructor import + declare). */
  modulePrefixLines: string[];
  /** Import lines for the types the body wrapper's signature references. */
  bodyImportLines: string[];
  /** Name of the ambient input object, when it is not the surface's usual one. */
  inputName?: string;
  /** TypeScript type of the ambient input object. */
  inputType: string;
  /** Declared return type of the body. */
  returnType: string;
  parametersDefsPath: string;
}): VirtualFile {
  const inputName = options.inputName ?? AMBIENT_INPUT_NAMES[options.surface];
  return applyFormWrapper({
    content: options.content,
    formWrappers: {
      module: {
        prefix: `${options.modulePrefixLines.join("\n")}\n`,
        suffix: "",
      },
      body: {
        prefix: [
          `import type { Parameters } from "${options.parametersDefsPath}";`,
          ...options.bodyImportLines,
          `function __${options.surface}(${inputName}: ${options.inputType}, parameters: Parameters): ${options.returnType} {`,
          "",
        ].join("\n"),
        suffix: "\nreturn undefined as never;\n}",
      },
    },
  });
}

/**
 * Scope separator for component instance place names
 */
const SCOPE_SEPARATOR = "::";

/**
 * The part of `input.<Place>` every input place has, declared once in the
 * lambda and kernel definition files.
 */
const INPUT_COUNT_TYPE_DECLARATION = [
  `/** An input place of this transition, named so editor messages say which. */`,
  `type InputCount<_Place extends string> = {`,
  `  /** How many tokens the place holds when the transition is evaluated, including the ones this firing would consume. */`,
  `  readonly count: number;`,
  `};`,
].join("\n");

/**
 * The name code reads the place an arc points at by.
 * For component port arcs: returns "InstanceId::PortPlaceId"
 * For regular place arcs: returns the place id as-is
 */
function getPlaceNameForArc(arc: InputArc | OutputArc): string {
  const endpoint = getArcEndpoint(arc);

  if (endpoint.kind === "place") {
    return endpoint.placeId;
  }

  return endpoint.componentInstanceId + SCOPE_SEPARATOR + endpoint.portPlaceId;
}

/**
 * The token types of the root net by id (the last definition wins for a
 * duplicate): what a place or an equation of the root net names. Empty when
 * the colours extension is off. A component's types are its own, and are
 * reached through the ports of its instances.
 */
function collectRootColors(
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings,
): Map<string, Color> {
  return new Map(
    (extensions.colors ? sdcpn.types : []).map((color) => [color.id, color]),
  );
}

/** The net's parameters as the `Parameters` record type. */
function parametersDefsFile(
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings,
): VirtualFile {
  const parametersProperties = (extensions.parameters ? sdcpn.parameters : [])
    .map((param) => `  "${param.id}": ${toTsType(param.type)};`)
    .join("\n");
  return { content: `export type Parameters = {\n${parametersProperties}\n};` };
}

/**
 * The model's metrics as the `Metrics` record type: what metric, lambda and
 * kernel code reads through the ambient `metrics`. A metric's description is
 * its documentation there.
 */
function metricsTypeDeclaration(sdcpn: SDCPN): string {
  const properties = (sdcpn.metrics ?? []).map((metric) => {
    const description = metric.description?.trim().replaceAll("*/", "* /");
    return [
      ...(description ? [`  /** ${description} */`] : []),
      `  readonly ${JSON.stringify(metric.id)}: number;`,
    ].join("\n");
  });
  return properties.length === 0
    ? `export type Metrics = {};`
    : `export type Metrics = {\n${properties.join("\n")}\n};`;
}

/** The ambient object code reads the model's metrics through. */
const METRICS_DECLARATION = [
  `/** The model's metrics, each its value at this instant. */`,
  `declare const metrics: Metrics;`,
];

/**
 * A token type's record as its `Color_…` type: `Color_<id>` for a type of
 * the root net, and for a type of `component` see `colorTypeSuffix`.
 */
function colorDefsFile(
  color: TokenTypeShape,
  component?: ComponentReference,
): VirtualFile {
  const properties = color.elements
    .map((el) => `  ${el.id}: ${toTsType(el.type)};`)
    .join("\n");
  return {
    content: `export type Color_${colorTypeSuffix(color.id, component)} = {\n${properties}\n}`,
  };
}

/**
 * Generates virtual files for all SDCPN entities
 */
export function generateVirtualFiles(
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
): Map<string, VirtualFile> {
  const files = new Map<string, VirtualFile>();

  // Generate global SDCPN library definitions. The Uuid helper is always
  // available (uuid token attributes exist regardless of stochasticity);
  // Distribution declarations stay gated on the stochasticity extension.
  files.set(getItemFilePath("sdcpn-lib-defs"), {
    content: [
      ...(extensions.stochasticity
        ? [
            `type Distribution = { map(fn: (value: number) => number): Distribution };`,
            `declare namespace Distribution {`,
            `  function Gaussian(mean: number, deviation: number): Distribution;`,
            `  function Uniform(min: number, max: number): Distribution;`,
            `  function Lognormal(mu: number, sigma: number): Distribution;`,
            `}`,
          ]
        : []),
      `type PetrinautUuid = { readonly __petrinautUuid: "generate" | "from" };`,
      `declare namespace Uuid {`,
      `  function generate(): PetrinautUuid;`,
      `  function from(value: unknown): PetrinautUuid;`,
      `}`,
    ].join("\n"),
  });

  const colorById = collectRootColors(sdcpn, extensions);
  const resolveArcPlace = createArcTokenTypeResolver(sdcpn, sdcpn, {
    componentPortsEnabled: extensions.components,
  });

  files.set(
    getItemFilePath("parameters-defs"),
    parametersDefsFile(sdcpn, extensions),
  );

  for (const color of colorById.values()) {
    files.set(
      getItemFilePath("color-defs", { colorId: color.id }),
      colorDefsFile(color),
    );
  }

  /**
   * What names the generated types of the token type an arc's place carries
   * (`Color_<suffix>`, `Output_<suffix>`), with the line that imports its
   * `Color_…` type. The file of a root type is written above. A component's
   * type is reached through a port of an instance, and its file is written
   * when the type is first asked for.
   */
  const tokenTypeReference = (
    color: TokenTypeShape,
    component: ComponentReference | undefined,
  ): { suffix: string; importStatement: string } => {
    const suffix = colorTypeSuffix(color.id, component);
    const colorDefsPath = getItemFilePath("color-defs", {
      colorId: color.id,
      component,
    });
    if (component && !files.has(colorDefsPath)) {
      files.set(colorDefsPath, colorDefsFile(color, component));
    }
    return {
      suffix,
      importStatement: `import type { Color_${suffix} } from "${colorDefsPath}";`,
    };
  };

  // Generate files for each differential equation
  for (const de of extensions.colors && extensions.dynamics
    ? sdcpn.differentialEquations
    : []) {
    const sanitizedColorId = de.colorId ? sanitizeColorId(de.colorId) : null;
    const color = de.colorId ? colorById.get(de.colorId) : undefined;
    const deDefsPath = getItemFilePath("differential-equation-defs", {
      id: de.id,
    });
    const deCodePath = getItemFilePath("differential-equation-code", {
      id: de.id,
    });
    const parametersDefsPath = getItemFilePath("parameters-defs");
    const colorDefsPath = de.colorId
      ? getItemFilePath("color-defs", {
          colorId: de.colorId,
        })
      : null;

    // Type definitions file. The equation sees `tokens` as a tuple of
    // `arity` tokens and returns one record (arity 1) or a tuple of records;
    // its module form declares one parameter per token.
    const tokenType = sanitizedColorId ? `Color_${sanitizedColorId}` : "number";
    const tuple = (element: string, count: number): string =>
      `[${Array.from({ length: count }, () => element).join(", ")}]`;
    // A net from a host can carry any number here; the checker reports an
    // arity outside the supported range, and these types stay small.
    const arity = isSupportedArity(de.arity) ? de.arity : 1;
    const tokensType = tuple("Token", arity);
    const derivativesType =
      arity === 1 ? "Derivative" : tuple("Derivative", arity);
    const dynamicsFunctionParameters = [
      ...Array.from(
        { length: arity },
        (_, position) => `token${position}: Token`,
      ),
      "parameters: Parameters",
    ].join(", ");
    files.set(deDefsPath, {
      content: [
        `import type { Parameters } from "${parametersDefsPath}";`,
        colorDefsPath
          ? `import type { Color_${sanitizedColorId} } from "${colorDefsPath}";`
          : "",
        ``,
        `export type Token = ${tokenType};`,
        `export type Tokens = ${tokensType};`,
        color
          ? `export type Derivative = ${toDynamicsDerivativeType(color)};`
          : `export type Derivative = Record<string, never>;`,
        `export type Derivatives = ${derivativesType};`,
        `export type Dynamics = (fn: (${dynamicsFunctionParameters}) => Derivatives) => void;`,
      ].join("\n"),
    });

    // User code file, wrapped according to its authoring form. A body over
    // one token sees it as `token`; over more, the `tokens` tuple.
    const inputName = dynamicsInputName(arity);
    files.set(
      deCodePath,
      dualFormCodeFile({
        content: de.code,
        surface: "dynamics",
        modulePrefixLines: [
          `import type { Dynamics } from "${deDefsPath}";`,
          `/** @deprecated Write the function body directly; ${inputName} and parameters are already available. Remove export default Dynamics(...) and keep its body. */`,
          `declare const Dynamics: Dynamics;`,
        ],
        bodyImportLines: [
          `import type { Derivatives, Token, Tokens } from "${deDefsPath}";`,
        ],
        inputName,
        inputType: arity === 1 ? "Token" : "Tokens",
        returnType: "Derivatives",
        parametersDefsPath,
      }),
    );
  }

  // Generate files for each transition
  const readAvailability = createTransitionLogicAvailabilityReader(
    sdcpn,
    extensions,
  );
  for (const transition of sdcpn.transitions) {
    const availability = readAvailability(transition);

    const parametersDefsPath = getItemFilePath("parameters-defs");
    const lambdaDefsPath = getItemFilePath("transition-lambda-defs", {
      transitionId: transition.id,
    });
    const lambdaCodePath = getItemFilePath("transition-lambda-code", {
      transitionId: transition.id,
    });
    const kernelDefsPath = getItemFilePath("transition-kernel-defs", {
      transitionId: transition.id,
    });
    const kernelCodePath = getItemFilePath("transition-kernel-code", {
      transitionId: transition.id,
    });

    // Build the input type from the same context the HIR checks against:
    // one property per input-arc place. A place that delivers tokens is a
    // tuple of the arc's weight plus `.count`; any other (uncoloured, or
    // joined by an inhibitor arc) exposes `.count` alone.
    const inputTypeImports: string[] = [];
    const inputTypeProperties: string[] = [];
    const lambdaContext = buildLambdaContext(sdcpn, transition, extensions);
    const inputBindings = new Map(
      lambdaContext.inputPlaces.map((binding) => [binding.name, binding]),
    );

    for (const { name } of lambdaContext.inputCounts) {
      const binding = inputBindings.get(name);
      if (!binding) {
        inputTypeProperties.push(`  "${name}": InputCount<"${name}">;`);
        continue;
      }
      const { suffix, importStatement } = tokenTypeReference(
        {
          id: binding.colorId,
          elements: binding.elements.map((element) => ({
            id: element.name,
            type: element.type,
          })),
        },
        binding.colorComponent,
      );
      // Only add import if not already present (multiple arcs may share the same color)
      if (!inputTypeImports.includes(importStatement)) {
        inputTypeImports.push(importStatement);
      }
      const tokenTuple = Array.from({ length: binding.tokenCount })
        .fill(`Color_${suffix}`)
        .join(", ");
      inputTypeProperties.push(
        `  "${name}": [${tokenTuple}] & InputCount<"${name}">;`,
      );
    }

    // Build output type: { [placeName]: [Token, Token, ...] } based on output arcs.
    const outputTypeImports: string[] = [];
    const outputTypeProperties: string[] = [];
    // Per-colour kernel output token types (optional uuid; Distribution on
    // real only when stochasticity is enabled).
    const outputTokenTypeAliases = new Map<string, string>();

    for (const arc of transition.outputArcs) {
      const resolved = resolveArcPlace(arc);
      // The type of the place, read in the net that holds the place.
      const color = extensions.colors ? resolved?.tokenType : undefined;
      if (!resolved || !color) {
        continue;
      }

      const { suffix, importStatement } = tokenTypeReference(
        color,
        resolved.component,
      );
      // Only add import if not already present from input arcs or previous output arcs
      if (
        !inputTypeImports.includes(importStatement) &&
        !outputTypeImports.includes(importStatement)
      ) {
        outputTypeImports.push(importStatement);
      }
      const tokenTuple = Array.from({ length: arc.weight })
        .fill(`Output_${suffix}`)
        .join(", ");
      if (!outputTokenTypeAliases.has(suffix)) {
        outputTokenTypeAliases.set(
          suffix,
          `type Output_${suffix} = ${toKernelOutputTokenType(
            color,
            extensions.stochasticity,
          )};`,
        );
      }
      const placeName = getPlaceNameForArc(arc);
      outputTypeProperties.push(`  "${placeName}": [${tokenTuple}];`);
    }

    const allImports = [...inputTypeImports, ...outputTypeImports];
    const inputType =
      inputTypeProperties.length > 0
        ? `{\n${inputTypeProperties.join("\n")}\n}`
        : "Record<string, never>";
    const outputType =
      outputTypeProperties.length > 0
        ? `{\n${outputTypeProperties.join("\n")}\n}`
        : "Record<string, never>";
    const lambdaType = getEffectiveTransitionLambdaType(
      transition,
      availability,
    );
    const lambdaReturnType = lambdaType === "predicate" ? "boolean" : "number";

    if (availability.lambda) {
      // Lambda definitions file
      files.set(lambdaDefsPath, {
        content: [
          `import type { Parameters } from "${parametersDefsPath}";`,
          ...allImports,
          ``,
          INPUT_COUNT_TYPE_DECLARATION,
          `export type Input = ${inputType};`,
          metricsTypeDeclaration(sdcpn),
          `export type Lambda = (fn: (input: Input, parameters: Parameters) => ${lambdaReturnType}) => void;`,
        ].join("\n"),
      });

      // Lambda code file, wrapped according to its authoring form
      files.set(
        lambdaCodePath,
        dualFormCodeFile({
          content: transition.lambdaCode,
          surface: "lambda",
          modulePrefixLines: [
            `import type { Lambda, Metrics } from "${lambdaDefsPath}";`,
            `/** @deprecated Write the function body directly; input and parameters are already available. Remove export default Lambda(...) and keep its body. */`,
            `declare const Lambda: Lambda;`,
            ...METRICS_DECLARATION,
          ],
          bodyImportLines: [
            `import type { Input, Metrics } from "${lambdaDefsPath}";`,
            ...METRICS_DECLARATION,
          ],
          inputType: "Input",
          returnType: lambdaReturnType,
          parametersDefsPath,
        }),
      );
    }

    if (availability.transitionKernel) {
      // TransitionKernel definitions file
      files.set(kernelDefsPath, {
        content: [
          `import type { Parameters } from "${parametersDefsPath}";`,
          ...allImports,
          ``,
          ...outputTokenTypeAliases.values(),
          INPUT_COUNT_TYPE_DECLARATION,
          `export type Input = ${inputType};`,
          `export type Output = ${outputType};`,
          metricsTypeDeclaration(sdcpn),
          `export type TransitionKernel = (fn: (input: Input, parameters: Parameters) => Output) => void;`,
        ].join("\n"),
      });

      // TransitionKernel code file, wrapped according to its authoring form
      files.set(
        kernelCodePath,
        dualFormCodeFile({
          content: transition.transitionKernelCode,
          surface: "kernel",
          modulePrefixLines: [
            `import type { Metrics, TransitionKernel } from "${kernelDefsPath}";`,
            `/** @deprecated Write the function body directly; input and parameters are already available. Remove export default TransitionKernel(...) and keep its body. */`,
            `declare const TransitionKernel: TransitionKernel;`,
            ...METRICS_DECLARATION,
          ],
          bodyImportLines: [
            `import type { Input, Metrics, Output } from "${kernelDefsPath}";`,
            ...METRICS_DECLARATION,
          ],
          inputType: "Input",
          returnType: "Output",
          parametersDefsPath,
        }),
      );
    }
  }

  return files;
}

/**
 * Generates the virtual files of the visualizer language service: the
 * parameters and colour types the SDCPN service also has, and for every
 * root-net place with a visualizer a `defs.d.ts` declaring `Visualization`
 * over the place's token type and a `code.jsx` holding the user's code.
 *
 * The user file is JavaScript: TypeScript checks it with `checkJs`, so the
 * types are inferred and any annotation is an error, and the injected
 * prefix types `Visualization` through JSDoc for the same reason.
 *
 * Visualizers belong to the colours extension; with it off there is nothing
 * to check. An uncoloured place carries black tokens, so its `tokens` are
 * `never[]` and reading an attribute off one is a type error.
 */
export function generateVisualizerVirtualFiles(
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
): Map<string, VirtualFile> {
  const files = new Map<string, VirtualFile>();
  if (!extensions.colors) {
    return files;
  }

  const colorById = collectRootColors(sdcpn, extensions);
  const parametersDefsPath = getItemFilePath("parameters-defs");
  files.set(parametersDefsPath, parametersDefsFile(sdcpn, extensions));
  for (const color of colorById.values()) {
    files.set(
      getItemFilePath("color-defs", { colorId: color.id }),
      colorDefsFile(color),
    );
  }

  for (const place of sdcpn.places) {
    if (place.visualizerCode === undefined) {
      continue;
    }
    const color = place.colorId ? colorById.get(place.colorId) : undefined;
    const sanitizedColorId = color ? sanitizeColorId(color.id) : null;
    const defsPath = getItemFilePath("place-visualizer-defs", {
      placeId: place.id,
    });

    files.set(defsPath, {
      content: [
        `import type { ReactElement } from "${VISUALIZER_JSX_PACKAGE}";`,
        `import type { Parameters } from "${parametersDefsPath}";`,
        color
          ? `import type { Color_${sanitizedColorId} } from "${getItemFilePath("color-defs", { colorId: color.id })}";`
          : "",
        ``,
        `export type Tokens = readonly ${sanitizedColorId ? `Color_${sanitizedColorId}` : "never"}[];`,
        `export type Visualizer = { Svg: (props: import("${VISUALIZER_JSX_PACKAGE}/jsx-runtime").VisualizerSvgProps) => ReactElement };`,
        `export type VisualizerProps = { tokens: Tokens; parameters: Parameters; width: number; height: number };`,
        `export type VisualizerComponent = (props: VisualizerProps) => ReactElement;`,
        `export type Visualization = (component: VisualizerComponent) => VisualizerComponent;`,
      ].join("\n"),
    });

    // The defs module is imported without its extension: a JSDoc import
    // type resolves it like a module specifier. `export {}` keeps an empty
    // or export-less file a module, so its `Visualization` binding never
    // collides with another place's in the script scope.
    const defsModule = defsPath.replace(/\.d\.ts$/u, "");
    const ambientPrefix = [
      `const Visualizer = /** @type {import("${defsModule}").Visualizer} */ (/** @type {unknown} */ (undefined));`,
      `/** @type {number} */ const width = 0;`,
      `/** @type {number} */ const height = 0;`,
    ];
    files.set(
      getItemFilePath("place-visualizer-code", { placeId: place.id }),
      applyFormWrapper({
        content: place.visualizerCode,
        formWrappers: {
          scriptKind: ts.ScriptKind.TSX,
          module: {
            suffix: "",
            prefix: [
              `export {};`,
              ...ambientPrefix,
              `/** @deprecated Write the function body directly; tokens, parameters, width and height are already available. Remove export default Visualization(...) and keep its body. */`,
              `const Visualization = /** @type {import("${defsModule}").Visualization} */ (`,
              `  /** @type {unknown} */ (undefined)`,
              `);`,
              ``,
            ].join("\n"),
          },
          body: {
            prefix: [
              `export {};`,
              ...ambientPrefix,
              `/** @type {import("${defsModule}").VisualizerComponent} */`,
              `const __visualizer = ({ tokens, parameters }) => {`,
              ``,
            ].join("\n"),
            suffix: `\nreturn /** @type {never} */ (undefined);\n};`,
          },
        },
      }),
    );
  }

  return files;
}

/**
 * Declarations shared by every file of a scenario-scoped session: ambient net
 * `parameters`, the `scenario` object typed from the given entries (or
 * `Record<string, never>` when there are none), and the scenario helpers.
 */
function buildScenarioScopePrefix(
  scenarioEntries: ReadonlyArray<{
    id: string;
    type: ColorElementType | "ratio";
  }>,
): string {
  const scenarioProps = scenarioEntries
    .map((entry) => `  "${entry.id}": ${toTsType(entry.type)};`)
    .join("\n");
  const scenarioTypeDecl =
    scenarioProps.length > 0
      ? `declare const scenario: {\n${scenarioProps}\n};`
      : `declare const scenario: Record<string, never>;`;
  return [
    `import type { Parameters } from "${getItemFilePath("parameters-defs")}";`,
    `declare const parameters: Parameters;`,
    scenarioTypeDecl,
    SCENARIO_HELPER_TYPE_DECLARATIONS,
  ].join("\n");
}

/**
 * Data required to generate virtual files for a scenario editing session.
 */
export type ScenarioSessionData = {
  sessionId: string;
  scenarioParameters: ScenarioParameter[];
  /** Parameter ID → expression string */
  parameterOverrides: Record<string, string>;
  /** Place ID → expression string (used when initialStateAsCode is false) */
  initialState: Record<string, string>;
  /** Full code for "Define as code" initial state mode (used when initialStateAsCode is true) */
  initialStateCode?: string;
  /** Which initial state mode is active. Only the active mode's files are generated. */
  initialStateAsCode: boolean;
};

/**
 * Generates virtual files for a scenario editing session.
 *
 * Each parameter override and initial state expression gets its own code file
 * wrapped so the expression is type-checked as the correct return type.
 */
export function generateScenarioSessionFiles(
  sdcpn: SDCPN,
  session: ScenarioSessionData,
): Map<string, VirtualFile> {
  const files = new Map<string, VirtualFile>();
  const { sessionId } = session;

  const commonPrefix = buildScenarioScopePrefix(
    session.scenarioParameters.filter((p) => p.id.trim() !== ""),
  );

  // Generate defs file (shared declarations for this session)
  const defsPath = getItemFilePath("scenario-session-defs", { sessionId });
  files.set(defsPath, {
    content: commonPrefix,
  });

  // Generate code files for parameter overrides
  const paramById = new Map(sdcpn.parameters.map((p) => [p.id, p]));
  for (const [paramId, expression] of Object.entries(
    session.parameterOverrides,
  )) {
    const param = paramById.get(paramId);
    if (!param) {
      continue;
    }
    // Skip empty expressions — they fall back to the parameter's default value
    // at runtime, so there's nothing for the LSP to lint.
    if (expression.trim() === "") {
      continue;
    }
    const returnType = toTsType(param.type);
    const filePath = getItemFilePath("scenario-param-override-code", {
      sessionId,
      paramId,
    });
    files.set(filePath, {
      prefix: `${commonPrefix}\nfunction __check(): ${returnType} { return (\n`,
      content: expression,
      suffix: `\n); }`,
    });
  }

  // Generate full code file for "Define as code" initial state — only when
  // that mode is active so we don't lint stale code from the inactive mode.
  // Empty code still gets a virtual file, unlike the expression modes below:
  // this editor is where users press Ctrl+Space to discover `range`,
  // `scenario`, and `parameters`, and completions need a source file to
  // resolve against. See `emptyInitialStateCode` for how the wrapper avoids
  // TS2355 on a body that has nothing to return yet.
  if (session.initialStateAsCode && session.initialStateCode !== undefined) {
    // Build return type: { "PlaceName"?: TokenType[], ... }
    const colorById = new Map(sdcpn.types.map((c) => [c.id, c]));
    const initialStateTypeImports: string[] = [];
    const initialStateTypeProperties: string[] = [];

    for (const place of sdcpn.places) {
      let elementType: string;
      if (place.colorId) {
        const color = colorById.get(place.colorId);
        if (color) {
          const sanitized = sanitizeColorId(color.id);
          const colorDefsPath = getItemFilePath("color-defs", {
            colorId: color.id,
          });
          const importStatement = `import type { Color_${sanitized} } from "${colorDefsPath}";`;
          if (!initialStateTypeImports.includes(importStatement)) {
            initialStateTypeImports.push(importStatement);
          }
          elementType = `Color_${sanitized}[]`;
        } else {
          elementType = "number";
        }
      } else {
        elementType = "number";
      }
      initialStateTypeProperties.push(`  "${place.id}"?: ${elementType};`);
    }

    const initialStateReturnType =
      initialStateTypeProperties.length > 0
        ? `{\n${initialStateTypeProperties.join("\n")}\n}`
        : "Record<string, never>";

    // An untouched editor has nothing to return yet, and the runtime compiler
    // treats empty code as "no initial state". Widening the wrapper's return
    // type to include `void` suppresses TS2355 ("must return a value") for
    // that case only — non-empty code is still held to `InitialState`.
    const emptyInitialStateCode = session.initialStateCode.trim() === "";

    const fullCodePrefix = [
      commonPrefix,
      ...initialStateTypeImports,
      `type InitialState = ${initialStateReturnType};`,
      `function __check(): InitialState${emptyInitialStateCode ? " | void" : ""} {`,
    ].join("\n");

    const filePath = getItemFilePath("scenario-initial-state-full-code", {
      sessionId,
    });
    files.set(filePath, {
      prefix: `${fullCodePrefix}\n`,
      content: session.initialStateCode,
      suffix: `\n}`,
    });
  }

  // Generate code files for per-place initial state expressions — only when
  // that mode is active.
  if (!session.initialStateAsCode) {
    for (const [placeId, expression] of Object.entries(session.initialState)) {
      // Skip empty expressions — they fall back to 0 tokens at runtime.
      if (expression.trim() === "") {
        continue;
      }
      const filePath = getItemFilePath("scenario-initial-state-code", {
        sessionId,
        placeId,
      });
      // Initial state expressions for simple places return a number (token count)
      files.set(filePath, {
        prefix: `${commonPrefix}\nfunction __check(): number { return (\n`,
        content: expression,
        suffix: `\n); }`,
      });
    }
  }

  return files;
}

/**
 * Data required to generate virtual files for a metric editing session.
 */
export type MetricSessionData = {
  sessionId: string;
  /** Metric function body (must `return` a finite number). */
  code: string;
};

/**
 * The `MetricState` declaration file content: `state.places.<PlaceName>` with
 * `count` and `tokens`. Colored places expose typed `tokens` arrays;
 * uncolored places (and places whose color can't be resolved) always yield
 * `[]` at runtime, so their element type is `never` — indexing into them is
 * a type error instead of a phantom token record.
 */
function buildMetricStateDefs(sdcpn: SDCPN): string {
  const colorById = new Map(sdcpn.types.map((c) => [c.id, c]));
  const placeStateImports: string[] = [];
  const placeStateProperties: string[] = [];

  for (const place of sdcpn.places) {
    let tokensType: string;
    if (place.colorId) {
      const color = colorById.get(place.colorId);
      if (color) {
        const sanitized = sanitizeColorId(color.id);
        const colorDefsPath = getItemFilePath("color-defs", {
          colorId: color.id,
        });
        const importStatement = `import type { Color_${sanitized} } from "${colorDefsPath}";`;
        if (!placeStateImports.includes(importStatement)) {
          placeStateImports.push(importStatement);
        }
        tokensType = `Color_${sanitized}[]`;
      } else {
        tokensType = "never[]";
      }
    } else {
      tokensType = "never[]";
    }
    placeStateProperties.push(
      `  "${place.id}": { count: number; tokens: ${tokensType} };`,
    );
  }

  const placesType =
    placeStateProperties.length > 0
      ? `{\n${placeStateProperties.join("\n")}\n}`
      : "Record<string, { count: number; tokens: Record<string, number | boolean | bigint | string>[] }>";

  return [
    ...placeStateImports,
    `export type MetricState = {`,
    `  places: ${placesType};`,
    `};`,
    metricsTypeDeclaration(sdcpn),
  ].join("\n");
}

/**
 * Wraps a metric-surface function body so it type-checks as
 * `(state: MetricState) => <returnType>`, with net parameters ambient as
 * `parameters.<name>`.
 */
function metricBodyFile(options: {
  defsPath: string;
  functionName: string;
  returnType: "number" | "boolean";
  body: string;
}): VirtualFile {
  return {
    prefix: [
      `import type { Metrics, MetricState } from "${options.defsPath}";`,
      `import type { Parameters } from "${getItemFilePath("parameters-defs")}";`,
      `declare const parameters: Parameters;`,
      ...METRICS_DECLARATION,
      `function ${options.functionName}(state: MetricState): ${options.returnType} {`,
      "",
    ].join("\n"),
    content: options.body,
    suffix: `\n}`,
  };
}

/**
 * Generates virtual files for a metric editing session.
 *
 * The user code is a function body whose `state` parameter exposes
 * `state.places.<PlaceName>` with `count` and (for colored places) `tokens`.
 * Net parameters are available ambiently as `parameters.<name>` (scenario
 * parameters are not). The expression is wrapped so the body is type-checked
 * as `(state) => number`.
 */
export function generateMetricSessionFiles(
  sdcpn: SDCPN,
  session: MetricSessionData,
): Map<string, VirtualFile> {
  const files = new Map<string, VirtualFile>();
  const { sessionId } = session;

  // defs file (kept separate so updates only invalidate code on real changes)
  const defsPath = getItemFilePath("metric-session-defs", { sessionId });
  files.set(defsPath, { content: buildMetricStateDefs(sdcpn) });

  // Skip wrapping when the body is empty — there's nothing meaningful to lint.
  if (session.code.trim() === "") {
    return files;
  }

  files.set(
    getItemFilePath("metric-code", { sessionId }),
    metricBodyFile({
      defsPath,
      functionName: "__metric",
      returnType: "number",
      body: session.code,
    }),
  );

  return files;
}

/**
 * Data required to generate virtual files for a constraint editing session:
 * one constraint expression and the space it ranges over.
 */
export type ConstraintSessionData = {
  sessionId: string;
  space: ConstraintSpace;
  /** The constraint's source text; empty means nothing to lint. */
  code: string;
  /** The study's scenario parameters, ambient as `scenario.*` in the parameters space. */
  scenarioParameters: ScenarioParameter[];
};

/**
 * Generates virtual files for a constraint editing session.
 *
 * A `parameters` constraint is an expression over `scenario.*` and
 * `parameters.*`, wrapped like a scenario parameter override but checked as
 * boolean. A `state` constraint is an expression or function body over the
 * metric `state` plus ambient `parameters`, checked as boolean. Empty code
 * yields the defs file only.
 */
export function generateConstraintSessionFiles(
  sdcpn: SDCPN,
  session: ConstraintSessionData,
): Map<string, VirtualFile> {
  const files = new Map<string, VirtualFile>();
  const { sessionId } = session;
  const defsPath = getItemFilePath("constraint-session-defs", { sessionId });
  const codePath = getItemFilePath("constraint-code", { sessionId });
  const emptyCode = session.code.trim() === "";

  if (session.space === "parameters") {
    const commonPrefix = buildScenarioScopePrefix(
      session.scenarioParameters.filter(
        (parameter) => parameter.id.trim() !== "",
      ),
    );
    files.set(defsPath, { content: commonPrefix });
    if (!emptyCode) {
      files.set(codePath, {
        prefix: `${commonPrefix}\nfunction __check(): boolean { return (\n`,
        content: session.code,
        suffix: `\n); }`,
      });
    }
    return files;
  }

  files.set(defsPath, { content: buildMetricStateDefs(sdcpn) });
  if (!emptyCode) {
    const file = metricBodyFile({
      defsPath,
      functionName: "__constraint",
      returnType: "boolean",
      body: session.code,
    });
    const expression = getStateConstraintExpression(session.code);
    if (expression !== undefined) {
      file.content = expression;
      file.prefix = `${file.prefix ?? ""}return (\n`;
      file.suffix = `\n);${file.suffix ?? ""}`;
    }
    files.set(codePath, file);
  }
  return files;
}

/**
 * Data required to generate virtual files for an ad-hoc scenario editing
 * session. The SDCPN provides the net context (parameters, places, colour
 * types); the state is the form's editing model.
 */
export type AdHocSessionData = {
  sessionId: string;
  state: AdHocScenarioState;
};

/**
 * Generates virtual files for an ad-hoc scenario editing session: one code
 * file per non-empty value slot (cell, shared column, count, Variable, net
 * parameter override, and each optimize bound), wrapped so the expression is
 * type-checked as the slot's type. Scope mirrors the generated code: net
 * parameters as `parameters.<name>`, top-level Variables as
 * `scenario.<name>`, and inside a place's rows the per-place Variables plus
 * `i` and `count`. A dynamic row's count sees the place's Variables but not
 * `i`/`count`. Bounds must be constants, so they see only the top-level
 * scope.
 */
export function generateAdHocSessionFiles(
  sdcpn: SDCPN,
  session: AdHocSessionData,
): Map<string, VirtualFile> {
  const files = new Map<string, VirtualFile>();
  const { sessionId, state } = session;

  const commonPrefix = buildScenarioScopePrefix(
    state.variables
      .filter((variable) => isValidAdHocVariableName(variable.name))
      .map((variable) => ({
        id: variable.name,
        type: variable.type,
      })),
  );

  files.set(getItemFilePath("adhoc-session-defs", { sessionId }), {
    content: commonPrefix,
  });

  const addSlotFile = (
    slot: AdHocSlot,
    expression: string,
    returnType: string,
    extraDeclarations: string,
  ): void => {
    if (expression.trim() === "") {
      return;
    }
    const filePath = getItemFilePath("adhoc-value-code", {
      sessionId,
      slotKey: adHocSlotKey(slot),
    });
    files.set(filePath, {
      prefix: `${commonPrefix}\n${extraDeclarations}function __check(): ${returnType} { return (\n`,
      content: expression,
      suffix: `\n); }`,
    });
  };

  const addValue = (
    target: AdHocSlot["target"],
    value: AdHocValue,
    returnType: string,
    extraDeclarations: string,
  ): void => {
    addSlotFile(
      { target, part: "expression" },
      value.expression,
      returnType,
      extraDeclarations,
    );
    if (value.optimize) {
      addSlotFile({ target, part: "min" }, value.optimize.min, "number", "");
      addSlotFile({ target, part: "max" }, value.optimize.max, "number", "");
      if (value.optimize.step !== undefined) {
        addSlotFile(
          { target, part: "step" },
          value.optimize.step,
          "number",
          "",
        );
      }
    }
  };

  for (const [index, variable] of state.variables.entries()) {
    addValue(
      { kind: "variable", placeId: null, index },
      variable,
      toTsType(variable.type),
      "",
    );
  }

  const parameterById = new Map(
    sdcpn.parameters.map((parameter) => [parameter.id, parameter]),
  );
  for (const entry of state.netParameters) {
    const parameter = parameterById.get(entry.parameterId);
    if (!parameter) {
      continue;
    }
    addValue(
      { kind: "netParameter", parameterId: entry.parameterId },
      entry,
      toTsType(parameter.type),
      "",
    );
  }

  const colorById = new Map(sdcpn.types.map((color) => [color.id, color]));
  for (const [placeId, placeState] of Object.entries(state.places)) {
    const place = sdcpn.places.find((candidate) => candidate.id === placeId);
    if (!place) {
      continue;
    }

    if (placeState.kind === "uncoloured") {
      addValue(
        { kind: "count", placeId, row: null },
        placeState.count,
        "number",
        "",
      );
      continue;
    }

    const elements = place.colorId
      ? (colorById.get(place.colorId)?.elements ?? [])
      : [];
    // Generated code declares the place's Variables in order inside each
    // row's scope, so a Variable may read earlier siblings but not itself or
    // later ones; the ambient scope of each Variable's documents mirrors
    // that. Cells and shared columns evaluate after every declaration.
    const rowScopeDeclarations = (visibleVariables: number): string =>
      `${[
        "declare const i: number;",
        "declare const count: number;",
        ...placeState.variables
          .slice(0, visibleVariables)
          .filter((variable) => isValidAdHocVariableName(variable.name))
          .map(
            (variable) =>
              `declare const ${variable.name}: ${toTsType(variable.type)};`,
          ),
      ].join("\n")}\n`;
    const fullRowScope = rowScopeDeclarations(placeState.variables.length);
    // A dynamic row's count runs once, outside any row: the place's
    // Variables are in scope (the generated code inlines them), but `i` and
    // `count` are not — the count is what defines them. A Variable whose
    // value uses `i`/`count` type-checks here and is rejected by synthesis
    // with an error at the count's slot.
    const countScope = `${placeState.variables
      .filter((variable) => isValidAdHocVariableName(variable.name))
      .map(
        (variable) =>
          `declare const ${variable.name}: ${toTsType(variable.type)};`,
      )
      .join("\n")}\n`;

    for (const [index, variable] of placeState.variables.entries()) {
      addValue(
        { kind: "variable", placeId, index },
        variable,
        toTsType(variable.type),
        rowScopeDeclarations(index),
      );
    }

    for (const [field, shared] of Object.entries(placeState.sharedColumns)) {
      const column = elements.findIndex((element) => element.id === field);
      if (column < 0) {
        continue;
      }
      addValue(
        { kind: "column", placeId, column },
        shared,
        toTsType(elements[column]!.type),
        fullRowScope,
      );
    }

    for (const [rowIndex, row] of placeState.rows.entries()) {
      if (row.kind === "template") {
        addValue(
          { kind: "count", placeId, row: rowIndex },
          row.count,
          "number",
          countScope,
        );
      }
      for (const [column, cell] of row.cells.entries()) {
        const element = elements[column];
        if (!element || placeState.sharedColumns[element.id]) {
          continue;
        }
        addValue(
          { kind: "cell", placeId, row: rowIndex, column },
          cell,
          toTsType(element.type),
          fullRowScope,
        );
      }
    }
  }

  return files;
}
