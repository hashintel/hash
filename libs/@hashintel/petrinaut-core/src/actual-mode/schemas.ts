import { z } from "zod";

import { sdcpnSchema } from "../file-format/types";
import { entityReferenceSchema } from "../validation/entity-id";
import { ACTUAL_MODE_RECORDING_VERSION } from "./constants";

import type { SDCPN } from "../types/sdcpn";
import type {
  ActualModeMarking,
  ActualModeRecording,
  ActualModeSource,
  ActualModeTransitionEffect,
  ActualModeTransitionFiring,
} from "./types";

const actualModeTokenColourSchema = z.record(z.string(), z.number());
const actualModeMarkingValueSchema = z.union([
  z.number(),
  z.array(actualModeTokenColourSchema),
]);

/**
 * Root schema for an Actual Mode marking.
 *
 * This validates host-supplied initial markings and recording snapshots. Places
 * can currently be represented by a numeric token count or by token-colour
 * arrays for future coloured-token support.
 */
export const actualModeMarkingSchema = z.record(
  entityReferenceSchema,
  actualModeMarkingValueSchema,
) satisfies z.ZodType<ActualModeMarking>;

/**
 * Root schema for a transition-local token effect.
 *
 * This is intentionally not a full marking: keys are only the places affected
 * by a transition, and values are the token counts consumed or produced there.
 */
export const actualModeTransitionEffectSchema = z.record(
  entityReferenceSchema,
  z.number(),
) satisfies z.ZodType<ActualModeTransitionEffect>;

const actualModeTransitionFiringEffectSchema = z
  .object({
    transitionId: entityReferenceSchema,
    input: actualModeTransitionEffectSchema,
    output: actualModeTransitionEffectSchema,
    ts: z.string(),
  })
  .strict();

/**
 * Root schema for Actual Mode transition events.
 *
 * This is the only accepted transition firing shape:
 * `input` contains consumed token counts, `output` contains produced token
 * counts, and neither field carries a full before or after marking.
 */
export const actualModeTransitionFiringSchema =
  actualModeTransitionFiringEffectSchema satisfies z.ZodType<ActualModeTransitionFiring>;

export const actualModeSourceSchema = z
  .object({
    id: z.string(),
    label: z.string().optional(),
  })
  .strict() satisfies z.ZodType<ActualModeSource>;

const actualModeRecordingDefinitionSchema = z.custom<SDCPN>(
  (value) => sdcpnSchema.safeParse(value).success,
  { message: "Invalid SDCPN definition" },
);

/**
 * Root schema for exported Actual Mode replay recordings.
 *
 * A recording combines the normalized SDCPN, initial marking, source metadata,
 * and ordered transition events needed to reconstruct the timeline offline.
 */
export const actualModeRecordingSchema = z.object({
  version: z.literal(ACTUAL_MODE_RECORDING_VERSION),
  exportedAt: z.string(),
  title: z.string().nullable(),
  source: actualModeSourceSchema.nullable(),
  definition: actualModeRecordingDefinitionSchema,
  initialState: actualModeMarkingSchema,
  transitionFirings: z.array(actualModeTransitionFiringSchema),
}) satisfies z.ZodType<ActualModeRecording>;
