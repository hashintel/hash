import { toPetrinautId } from "../document/petrinaut-id";
import { migrateSDCPN } from "../file-format/sdcpn-input";
import { ACTUAL_MODE_RECORDING_VERSION } from "./constants";
import { actualModeRecordingSchema } from "./schemas";
import { parseRequiredActualModeTimestampMs } from "./time";

import type { EntityIdMigration } from "../file-format/legacy/migrate-legacy-entity-ids";
import type { SDCPN } from "../types/sdcpn";
import type {
  ActualModeMarking,
  ActualModeRecording,
  ActualModeSource,
  ActualModeTransitionFiring,
} from "./types";

export const createActualModeRecording = (params: {
  title: string | null;
  source: ActualModeSource | null;
  definition: SDCPN;
  initialState: ActualModeMarking;
  transitionFirings: readonly ActualModeTransitionFiring[];
  exportedAt?: string;
}): ActualModeRecording => ({
  version: ACTUAL_MODE_RECORDING_VERSION,
  exportedAt: params.exportedAt ?? new Date().toISOString(),
  title: params.title,
  source: params.source,
  definition: params.definition,
  initialState: params.initialState,
  transitionFirings: params.transitionFirings.map((firing) => ({ ...firing })),
});

/**
 * The id each entity of one kind had in the root net before the definition
 * was brought to readable ids, with the id it has now.
 */
const formerRootIds = (
  migration: EntityIdMigration,
  kind: "place" | "transition",
): Map<string, string> =>
  new Map(
    migration.ids
      .filter((entity) => entity.kind === kind && entity.componentId === null)
      .map((entity) => [entity.from, entity.to]),
  );

/** `id` as the migrated definition has it. An id the definition does not hold is kept. */
const currentId = (formerIds: Map<string, string>, id: string): string =>
  formerIds.get(toPetrinautId(id)) ?? id;

const withCurrentKeys = <Value>(
  record: Record<string, Value>,
  formerIds: Map<string, string>,
): Record<string, Value> =>
  Object.fromEntries(
    Object.entries(record).map(([id, value]) => [
      currentId(formerIds, id),
      value,
    ]),
  );

export const parseActualModeRecording = (
  data: unknown,
): ActualModeRecording => {
  const recording = actualModeRecordingSchema.parse(data);
  // The schema accepts omitted collections; migrating fills them, and brings a
  // definition saved before ids were readable to the current shape.
  const { sdcpn: definition, idMigration } = migrateSDCPN(recording.definition);
  if (idMigration === null) {
    return { ...recording, definition };
  }

  // Such a recording keys its markings and firings by the ids its definition had.
  const placeIds = formerRootIds(idMigration, "place");
  const transitionIds = formerRootIds(idMigration, "transition");
  return {
    ...recording,
    definition,
    initialState: withCurrentKeys(recording.initialState, placeIds),
    transitionFirings: recording.transitionFirings.map((firing) => ({
      ...firing,
      transitionId: currentId(transitionIds, firing.transitionId),
      input: withCurrentKeys(firing.input, placeIds),
      output: withCurrentKeys(firing.output, placeIds),
    })),
  };
};

export const retimeActualModeRecordingForReplay = (
  recording: ActualModeRecording,
  launchTimeMs = Date.now(),
): ActualModeRecording => {
  const firstFiring = recording.transitionFirings[0];

  if (!firstFiring) {
    return { ...recording, transitionFirings: [] };
  }

  const firstTimestampMs = parseRequiredActualModeTimestampMs(firstFiring.ts);
  const deltaMs = launchTimeMs - firstTimestampMs;

  return {
    ...recording,
    transitionFirings: recording.transitionFirings.map((firing) => ({
      ...firing,
      ts: new Date(
        parseRequiredActualModeTimestampMs(firing.ts) + deltaMs,
      ).toISOString(),
    })),
  };
};
