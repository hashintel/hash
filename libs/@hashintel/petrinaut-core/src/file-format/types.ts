import { z } from "zod";

import { getParameterValueError } from "../document/parameter-values";
import { modelConstraintSchema as currentConstraintSchema } from "../schemas/constraint-schema";
import {
  colorElementSchema as currentColorElementSchema,
  enumDefinitionSchema as currentEnumDefinitionSchema,
  enumValueSchema as currentEnumValueSchema,
  colorSchema as currentColorSchema,
  componentInstanceSchema as currentComponentInstanceSchema,
  componentReferenceSchema,
  componentSchema as currentComponentSchema,
  descriptionSchema,
  differentialEquationSchema as currentDifferentialEquationSchema,
  fusionSchema as currentFusionSchema,
  importSchema,
  inputArcSchema as currentInputArcSchema,
  metadataSchema,
  outputArcSchema as currentOutputArcSchema,
  parameterSchema as currentParameterSchema,
  placeSchema as currentPlaceSchema,
  transitionSchema as currentTransitionSchema,
} from "../schemas/entity-schemas";
import { metricFieldsSchema as currentMetricFieldsSchema } from "../schemas/metric-schema";
import {
  scenarioParameterSchema as currentScenarioParameterSchema,
  scenarioSchema as currentScenarioSchema,
} from "../schemas/scenario-schema";

export const SDCPN_FILE_FORMAT_VERSION = 1;

/*
 * File import intentionally stays more permissive than current runtime/action
 * schemas: hand-written and older files may omit visual fields, arc weight and
 * type, and a place's colour and dynamics fields, and imported display names
 * may predate current UI validation rules.
 *
 * Entity ids stay as written here, while the reference fields inherited from
 * the current schemas convert. The parser then runs `canonicalizePetrinautIds`
 * over the whole net, which converts every id and reference together.
 */
const inputArcSchema = z.object({
  ...currentInputArcSchema.shape,
  type: currentInputArcSchema.shape.type.optional().default("standard"),
  weight: currentInputArcSchema.shape.weight.optional().default(1),
});

const outputArcSchema = z.object({
  ...currentOutputArcSchema.shape,
  weight: currentOutputArcSchema.shape.weight.optional().default(1),
});

const placeSchema = z.object({
  ...currentPlaceSchema.shape,
  id: z.string(),
  name: z.string(),
  colorId: currentPlaceSchema.shape.colorId.optional().default(null),
  dynamicsEnabled: currentPlaceSchema.shape.dynamicsEnabled
    .optional()
    .default(false),
  /**
   * Files written before equations composed carried one equation here; the
   * parser moves it to the front of `dynamics`.
   */
  differentialEquationId: z.string().nullable().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});

const transitionSchema = z.object({
  ...currentTransitionSchema.shape,
  id: z.string(),
  name: z.string(),
  inputArcs: z.array(inputArcSchema),
  outputArcs: z.array(outputArcSchema),
  lambdaType: currentTransitionSchema.shape.lambdaType
    .optional()
    .default("predicate"),
  lambdaCode: currentTransitionSchema.shape.lambdaCode.optional().default(""),
  transitionKernelCode: currentTransitionSchema.shape.transitionKernelCode
    .optional()
    .default(""),
  x: z.number().optional(),
  y: z.number().optional(),
});

const enumValuesSchema = z
  .array(z.object({ ...currentEnumValueSchema.shape, id: z.string() }))
  .optional();

const colorElementSchema = z.object({
  ...currentColorElementSchema.shape,
  id: z.string(),
  name: z.string(),
  values: enumValuesSchema,
  enumId: z.string().optional(),
});

const colorSchema = z.object({
  ...currentColorSchema.shape,
  id: z.string(),
  name: z.string(),
  iconSlug: z.string().optional(),
  displayColor: z.string().optional(),
  elements: z.array(colorElementSchema),
});

const enumDefinitionSchema = z.object({
  ...currentEnumDefinitionSchema.shape,
  id: z.string(),
  name: z.string(),
  values: enumValuesSchema.unwrap(),
});

const differentialEquationSchema = z.object({
  ...currentDifferentialEquationSchema.shape,
  id: z.string(),
  name: z.string(),
  // A file that names its objects leaves the key out for no type.
  colorId: z.string().nullable().optional().default(null),
  /**
   * Files written before equations had an arity hold whole-place
   * `tokens.map(...)` code; they import as one-token equations, and the
   * import rewrites that code to the one-token form where the rewrite is
   * exact (`migrateLegacyDynamics`).
   */
  arity: currentDifferentialEquationSchema.shape.arity.optional().default(1),
});

const parameterSchema = z
  .object({
    ...currentParameterSchema.shape,
    id: z.string(),
    name: z.string(),
  })
  .superRefine((parameter, context) => {
    const error = getParameterValueError(
      parameter.type,
      parameter.defaultValue,
    );
    if (error) {
      context.addIssue({
        code: "custom",
        path: ["defaultValue"],
        message: `Default value ${error}`,
      });
    }
  });

const scenarioParameterSchema = z.object({
  ...currentScenarioParameterSchema.shape,
  id: z.string(),
  name: z.string(),
});

const scenarioSchema = z.object({
  ...currentScenarioSchema.shape,
  id: z.string(),
  name: z.string(),
  scenarioParameters: z.array(scenarioParameterSchema).default([]),
  parameterOverrides: z.record(z.string(), z.string()).default({}),
  initialState: currentScenarioSchema.shape.initialState.default({
    type: "per_place",
    content: {},
  }),
});

// A metric holds an expression, or the TypeScript of a file written before
// metrics were expressions. One with both is read as its expression, and one
// with neither as an expression not written yet.
const metricSchema = z
  .object({
    ...currentMetricFieldsSchema.shape,
    id: z.string(),
    name: z.string(),
    expression: z.string().optional(),
    code: z.string().optional(),
  })
  .transform(({ expression, code, ...fields }) =>
    expression === undefined && code !== undefined
      ? { ...fields, code }
      : { ...fields, expression: expression ?? "" },
  );

const constraintSchema = z.object({
  ...currentConstraintSchema.shape,
  id: z.string(),
  name: z.string(),
  expression: z.string().default(""),
});

const componentInstanceSchema = z.object({
  ...currentComponentInstanceSchema.shape,
  id: z.string(),
  name: z.string(),
  parameterValues: z.record(z.string(), z.string()).default({}),
  x: z.number().optional(),
  y: z.number().optional(),
});

/**
 * Any list of members loads: the checks report a fusion of one, a member
 * listed twice and a second place of the net, where the editor's own
 * mutations refuse them.
 */
const fusionSchema = z.object({
  ...currentFusionSchema.shape,
  id: z.string(),
  members: z.array(currentFusionSchema.shape.members.element),
});

const componentSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    title: currentComponentSchema.shape.title,
    description: descriptionSchema,
    metadata: metadataSchema,
    interface: z.boolean().optional(),
    implements: z.array(z.string()).optional(),
    iconSvg: currentComponentSchema.shape.iconSvg,
    displayColor: currentComponentSchema.shape.displayColor,
    places: z.array(placeSchema),
    transitions: z.array(transitionSchema),
    types: z.array(colorSchema).default([]),
    // Absent in a net without enums, as `fusions` is.
    enums: z.array(enumDefinitionSchema).optional(),
    differentialEquations: z.array(differentialEquationSchema).default([]),
    parameters: z.array(parameterSchema).default([]),
    componentInstances: z.array(componentInstanceSchema).default([]),
    fusions: z.array(fusionSchema).optional(),
  })
  // The flag is `true` or absent in a document: `false` reads as absent.
  .transform(({ interface: isInterface, ...component }) =>
    isInterface ? { ...component, interface: true as const } : component,
  );

export const sdcpnSchema = z.object({
  description: descriptionSchema,
  metadata: metadataSchema,
  places: z.array(placeSchema),
  transitions: z.array(transitionSchema),
  types: z.array(colorSchema).default([]),
  // Absent in a net without enums, as `fusions` is.
  enums: z.array(enumDefinitionSchema).optional(),
  differentialEquations: z.array(differentialEquationSchema).default([]),
  parameters: z.array(parameterSchema).default([]),
  scenarios: z.array(scenarioSchema).default([]),
  metrics: z.array(metricSchema).default([]),
  // Absent in a net without constraints, as `fusions` is.
  constraints: z.array(constraintSchema).optional(),
  // Absent in a net that imports nothing, as `fusions` is.
  imports: z.array(importSchema).optional(),
  components: z.array(componentSchema).default([]),
  componentInstances: z.array(componentInstanceSchema).default([]),
  // A net without fusions carries no `fusions` key, here as in the editor, so
  // a file that never had one exports as it was read.
  fusions: z.array(fusionSchema).optional(),
  implementations: z
    .array(
      z.object({
        interface: componentReferenceSchema,
        component: componentReferenceSchema,
      }),
    )
    .optional(),
});

const fileMetaSchema = z.object({
  generator: z.string(),
  generatorVersion: z.string().optional(),
});

/**
 * Schema for the versioned SDCPN file format (v1+).
 * Includes format metadata (version, meta.generator) alongside the SDCPN
 * data. Exports always write `meta`, but import accepts a file without it so
 * a hand-written file can declare `version` without generator boilerplate.
 */
export const sdcpnFileSchema = sdcpnSchema.extend({
  version: z.number().int().min(1).max(SDCPN_FILE_FORMAT_VERSION),
  meta: fileMetaSchema.optional(),
  title: z.string(),
});

/**
 * Schema for the legacy file format (no version/meta, just title + SDCPN data).
 */
export const legacySdcpnFileSchema = sdcpnSchema.extend({
  title: z.string(),
});
