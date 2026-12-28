import { z } from "zod";

import { stepRunIdSeparator } from "./step-run-id.js";
import { allPayloadKinds } from "./types.js";

import type {
  FallbackValueSource,
  FlowDefinition,
  StepDefinition,
  StepInputSource,
  ValueSource,
} from "./types.js";

/*
 * Says which kind isn't known rather than listing every kind that is. An editor newer than the API it saves to can
 * send one.
 */
const payloadKindSchema = z.enum(allPayloadKinds, {
  error: ({ input }) =>
    `Values of kind ${JSON.stringify(input)} aren't supported by this version of HASH`,
});

const connectionOptionsShape = {
  access: z.enum(["read", "consume"]).optional(),
  wrap: z.literal(true).optional(),
  whenMissing: z.literal("skip").optional(),
};

/**
 * The engine names the steps in each branch of a for-each step `<stepId>~<item index>`, so `~` can't be part of a
 * step id.
 */
const stepIdSchema = z
  .string()
  .min(1)
  .refine((stepId) => !stepId.includes(stepRunIdSeparator), {
    message: `A step id cannot contain "${stepRunIdSeparator}"`,
  });

const valueSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("flow-input"),
    inputName: z.string(),
    ...connectionOptionsShape,
  }),
  z.strictObject({
    kind: z.literal("step-output"),
    stepId: stepIdSchema,
    outputName: z.string(),
    ...connectionOptionsShape,
  }),
  z.strictObject({
    kind: z.literal("item"),
    ...connectionOptionsShape,
  }),
  z.strictObject({
    kind: z.literal("constant"),
    payload: z.strictObject({ kind: payloadKindSchema, value: z.unknown() }),
  }),
]) satisfies z.ZodType<ValueSource>;

/* Base URLs and data type IDs are plain strings here: `validateFlowDefinition` reports those that aren't valid. */
const propertyValueSourceShape = {
  dataTypeId: z.string(),
  from: valueSourceSchema,
};

const propertyPathSchema = z.array(z.string());

const fallbackValueSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("flow-input"),
    inputName: z.string(),
    wrap: connectionOptionsShape.wrap,
  }),
  z.strictObject({
    kind: z.literal("step-output"),
    stepId: stepIdSchema,
    outputName: z.string(),
    wrap: connectionOptionsShape.wrap,
  }),
  z.strictObject({
    kind: z.literal("item"),
    wrap: connectionOptionsShape.wrap,
  }),
]) satisfies z.ZodType<FallbackValueSource>;

const stepInputSourceSchema = z.discriminatedUnion("kind", [
  ...valueSourceSchema.options,
  z.strictObject({
    kind: z.literal("fallback"),
    primary: fallbackValueSourceSchema,
    fallback: fallbackValueSourceSchema,
  }),
  z.strictObject({
    kind: z.literal("properties"),
    values: z.array(
      z.strictObject({
        propertyBaseUrl: z.string(),
        ...propertyValueSourceShape,
      }),
    ),
  }),
  z.strictObject({
    kind: z.literal("property-patches"),
    patches: z.array(
      z.discriminatedUnion("op", [
        z.strictObject({
          op: z.enum(["add", "replace"]),
          path: propertyPathSchema,
          ...propertyValueSourceShape,
        }),
        z.strictObject({ op: z.literal("remove"), path: propertyPathSchema }),
      ]),
    ),
  }),
  /* Attribute names are plain strings here: `validateFlowDefinition` reports those Update person can't save. */
  z.strictObject({
    kind: z.literal("person-attributes"),
    values: z.array(
      z.strictObject({ attribute: z.string(), from: valueSourceSchema }),
    ),
  }),
]) satisfies z.ZodType<StepInputSource>;

const stepDefinitionBaseShape = {
  stepId: stepIdSchema,
  position: z.strictObject({ x: z.number(), y: z.number() }).optional(),
  runAfter: z
    .array(
      z.strictObject({
        stepId: stepIdSchema,
        outputName: z.string().optional(),
      }),
    )
    .optional(),
};

/*
 * Action ids are typed as strings here, because a definition from outside the codebase may name one that
 * doesn't exist: `validateFlowDefinition` reports it against the step that uses it.
 */
const stepDefinitionSchema: z.ZodType<StepDefinition<string>> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("action"),
      ...stepDefinitionBaseShape,
      actionDefinitionId: z.string(),
      description: z.string(),
      inputs: z.record(z.string(), stepInputSourceSchema),
      typeArguments: z.record(z.string(), payloadKindSchema).optional(),
      retryCount: z.int().nonnegative().optional(),
      pathNames: z.record(z.string(), z.string()).optional(),
    }),
    z.strictObject({
      kind: z.literal("for-each"),
      ...stepDefinitionBaseShape,
      description: z.string(),
      /* Optional so that a for-each step just added saves: `validateFlowDefinition` reports them missing. */
      over: valueSourceSchema.optional(),
      steps: z.array(stepDefinitionSchema),
      collect: z
        .strictObject({
          stepId: stepIdSchema,
          outputName: z.string(),
          as: z.string(),
        })
        .optional(),
    }),
  ]),
);

/** Names may be empty, so that a half-built flow can be saved: `validateFlowDefinition` reports them. */
export const flowDefinitionSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  inputs: z.array(
    z.strictObject({
      name: z.string(),
      payloadKind: payloadKindSchema,
      array: z.boolean(),
      required: z.boolean(),
      label: z.string().optional(),
      description: z.string().optional(),
    }),
  ),
  steps: z.array(stepDefinitionSchema),
  outputs: z.array(
    z.strictObject({
      name: z.string(),
      stepId: stepIdSchema,
      outputName: z.string(),
      description: z.string().optional(),
    }),
  ),
}) satisfies z.ZodType<FlowDefinition<string>>;
