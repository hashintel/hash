import { migrateSDCPN } from "../file-format/sdcpn-input";
import { ACTUAL_MODE_RECORDING_VERSION } from "./constants";
import { isActualModeTokenColourArray } from "./marking";
import { actualModeRecordingSchema } from "./schemas";
import { parseRequiredActualModeTimestampMs } from "./time";

import type { EntityNameChanges } from "../file-format/normalize-entity-names";
import type { ID, SDCPN } from "../types/sdcpn";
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
 * `marking` with each recorded token value under the name its attribute has
 * now. A recording made before a name was brought to the rule of its kind
 * keys the value by the name the attribute had, such as `bodyTemp`, and the
 * timeline reads it by the name the definition gives.
 */
const followAttributeNames = (
  marking: ActualModeMarking,
  definition: SDCPN,
  nameChanges: EntityNameChanges | null,
): ActualModeMarking => {
  const namesByType = new Map<ID, Map<string, string>>();
  for (const { kind, ownerId, from, to } of nameChanges?.renamed ?? []) {
    if (kind === "typeElement" && ownerId !== undefined) {
      const names = namesByType.get(ownerId) ?? new Map<string, string>();
      names.set(from, to);
      namesByType.set(ownerId, names);
    }
  }
  if (namesByType.size === 0) {
    return marking;
  }
  const typeOfPlace = new Map<ID, ID | null>();
  for (const net of [definition, ...(definition.components ?? [])]) {
    for (const place of net.places) {
      typeOfPlace.set(place.id, place.colorId);
    }
  }
  return Object.fromEntries(
    Object.entries(marking).map(([placeId, value]) => {
      const names = namesByType.get(typeOfPlace.get(placeId) ?? "");
      return [
        placeId,
        names !== undefined && isActualModeTokenColourArray(value)
          ? value.map((token) =>
              Object.fromEntries(
                Object.entries(token).map(([name, recorded]) => [
                  names.get(name) ?? name,
                  recorded,
                ]),
              ),
            )
          : value,
      ];
    }),
  );
};

export const parseActualModeRecording = (
  data: unknown,
): ActualModeRecording => {
  const recording = actualModeRecordingSchema.parse(data);
  // The schema takes a definition of any age, with the collections it
  // omits. This fills them, converts the ids and settles the names.
  const { sdcpn: definition, nameChanges } = migrateSDCPN(recording.definition);
  return {
    ...recording,
    definition,
    initialState: followAttributeNames(
      recording.initialState,
      definition,
      nameChanges,
    ),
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
