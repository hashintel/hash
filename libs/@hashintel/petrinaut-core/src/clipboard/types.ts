import { z } from "zod";

import {
  colorElementSchema as currentColorElementSchema,
  colorSchema as currentColorSchema,
  differentialEquationSchema as currentDifferentialEquationSchema,
  inputArcSchema as currentInputArcSchema,
  outputArcSchema as currentOutputArcSchema,
  parameterSchema as currentParameterSchema,
  placeSchema as currentPlaceSchema,
  transitionSchema as currentTransitionSchema,
} from "../schemas/entity-schemas";

/**
 * Version 2 is the first whose entities carry a readable id and no name. A
 * payload of version 1 is refused: its ids are not ones an entity can take.
 */
export const CLIPBOARD_FORMAT_VERSION = 2;

const clipboardPlaceShape = currentPlaceSchema.omit({
  showAsInitialState: true,
}).shape;

const inputArcSchema = z.object({
  ...currentInputArcSchema.shape,
  type: currentInputArcSchema.shape.type.optional().default("standard"),
});

const outputArcSchema = z.object({
  ...currentOutputArcSchema.shape,
});

/*
 * Clipboard payloads represent an in-memory selected subgraph rather than a
 * full import/export file: positions and visual type fields are required, but
 * scenarios/metrics are intentionally excluded.
 *
 * An id is any text here. Paste gives each entity an id the target net can
 * hold, so a payload is not refused for an id that is not one.
 */
const placeSchema = z.object({
  ...clipboardPlaceShape,
  id: z.string(),
});

const transitionSchema = z.object({
  ...currentTransitionSchema.shape,
  id: z.string(),
  inputArcs: z.array(inputArcSchema),
  outputArcs: z.array(outputArcSchema),
});

const colorElementSchema = z.object({
  ...currentColorElementSchema.shape,
  id: z.string(),
});

const colorSchema = z.object({
  ...currentColorSchema.shape,
  id: z.string(),
  elements: z.array(colorElementSchema),
});

const differentialEquationSchema = z.object({
  ...currentDifferentialEquationSchema.shape,
  id: z.string(),
  colorId: z.string().nullable(),
});

const parameterSchema = z.object({
  ...currentParameterSchema.shape,
  id: z.string(),
  name: z.string(),
});

export const clipboardPayloadSchema = z.object({
  format: z.literal("petrinaut-sdcpn"),
  version: z.literal(CLIPBOARD_FORMAT_VERSION),
  documentId: z.string().nullable(),
  data: z.object({
    places: z.array(placeSchema),
    transitions: z.array(transitionSchema),
    types: z.array(colorSchema),
    differentialEquations: z.array(differentialEquationSchema),
    parameters: z.array(parameterSchema),
  }),
});

/**
 * The clipboard payload format for petrinaut copy/paste.
 * Derived from {@link clipboardPayloadSchema}.
 */
export type ClipboardPayload = z.infer<typeof clipboardPayloadSchema>;
