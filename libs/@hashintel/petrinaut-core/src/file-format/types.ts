import { z } from "zod";

import { getParameterValueError } from "../document/parameter-values";
import { modelConstraintSchema as currentConstraintSchema } from "../schemas/constraint-schema";
import {
  colorElementSchema as currentColorElementSchema,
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
import { metricSchema as currentMetricSchema } from "../schemas/metric-schema";
import {
  scenarioParameterSchema as currentScenarioParameterSchema,
  scenarioSchema as currentScenarioSchema,
} from "../schemas/scenario-schema";

export const SDCPN_FILE_FORMAT_VERSION = 1;

/*
 * File import intentionally stays more permissive than current runtime/action
 * schemas: hand-written and older files may omit visual fields, arc weight and
 * type, and a place's colour and dynamics fields.
 *
 * An id is any text here. The checks of the net report one that is not an id
 * of its kind, and two entities of one id, so a file written by hand loads
 * and shows what is wrong with it.
 *
 * A file saved before ids were readable also loads: each entity carries a
 * `name`, a parameter a `variableName`, a token attribute an `elementId` and
 * a scenario parameter an `identifier`. The parser brings such a file to the
 * current shape with `migrateLegacyEntityIds`.
 */

/** The name of an entity in a file saved before ids were readable. */
const legacyNameSchema = z.string().optional();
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
  name: legacyNameSchema,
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
  name: legacyNameSchema,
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

const colorElementSchema = z
  .object({
    ...currentColorElementSchema.shape,
    id: z.string().optional(),
    elementId: z.string().optional(),
    name: legacyNameSchema,
  })
  .refine((element) => element.id !== undefined || element.name !== undefined, {
    message: "A token attribute needs an id",
    path: ["id"],
  });

const colorSchema = z.object({
  ...currentColorSchema.shape,
  id: z.string(),
  name: legacyNameSchema,
  iconSlug: z.string().optional(),
  displayColor: z.string().optional(),
  elements: z.array(colorElementSchema),
});

const differentialEquationSchema = z.object({
  ...currentDifferentialEquationSchema.shape,
  id: z.string(),
  name: legacyNameSchema,
  colorId: z.string().nullable(),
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
    // Absent, the parameter is labelled with its id.
    name: z.string().optional(),
    variableName: z.string().optional(),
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
  })
  .transform((parameter) => ({
    ...parameter,
    name: parameter.name ?? parameter.variableName ?? parameter.id,
  }));

// `identifier` stands where `id` does, so a parameter of an older file keeps
// the key order of a current one once its `identifier` is its `id`.
const {
  type: scenarioParameterType,
  id: _scenarioParameterId,
  ...scenarioParameterRest
} = currentScenarioParameterSchema.shape;

const scenarioParameterSchema = z
  .object({
    type: scenarioParameterType,
    id: z.string().optional(),
    identifier: z.string().optional(),
    ...scenarioParameterRest,
  })
  .refine(
    (parameter) =>
      parameter.id !== undefined || parameter.identifier !== undefined,
    { message: "A scenario parameter needs an id", path: ["id"] },
  );

const scenarioSchema = z.object({
  ...currentScenarioSchema.shape,
  id: z.string(),
  name: legacyNameSchema,
  scenarioParameters: z.array(scenarioParameterSchema).default([]),
  parameterOverrides: z.record(z.string(), z.string()).default({}),
  initialState: currentScenarioSchema.shape.initialState.default({
    type: "per_place",
    content: {},
  }),
});

const metricSchema = z.object({
  ...currentMetricSchema.shape,
  id: z.string(),
  name: legacyNameSchema,
  code: z.string().default(""),
});

const constraintSchema = z.object({
  ...currentConstraintSchema.shape,
  id: z.string(),
  name: legacyNameSchema,
  expression: z.string().default(""),
});

const componentInstanceSchema = z.object({
  ...currentComponentInstanceSchema.shape,
  id: z.string(),
  name: legacyNameSchema,
  parameterValues: z.record(z.string(), z.string()).default({}),
  x: z.number().optional(),
  y: z.number().optional(),
});

/**
 * Any list of members loads: the checks report a fusion of one, a member
 * listed twice and a second place of the net, where the editor's own
 * mutations refuse them. The parser has dropped a fusion without members,
 * and the `id`, `name` and `description` a fusion carried in an older file,
 * with `migrateLegacyFusions`.
 */
const fusionSchema = z.object({
  members: z.array(currentFusionSchema.shape.members.element),
});

const componentSchema = z
  .object({
    id: z.string(),
    name: legacyNameSchema,
    description: descriptionSchema,
    metadata: metadataSchema,
    interface: z.boolean().optional(),
    implements: z.array(z.string()).optional(),
    iconSvg: currentComponentSchema.shape.iconSvg,
    displayColor: currentComponentSchema.shape.displayColor,
    places: z.array(placeSchema),
    transitions: z.array(transitionSchema),
    types: z.array(colorSchema).default([]),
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
