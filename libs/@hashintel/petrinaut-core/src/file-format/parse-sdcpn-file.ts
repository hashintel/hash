/**
 * @layerRoot core.file-format
 * @role Reads a document of any age from file text or from a host object, writes the file format, and converts a document for export
 */

import {
  describeDangerousSdcpnKeys,
  findDangerousSdcpnKeys,
} from "../validation/record-keys";
import { parseDocumentText } from "./document-text";
import { migrateLegacyComponentKeys } from "./legacy/migrate-legacy-component-keys";
import { migrateLegacyDynamics } from "./legacy/migrate-legacy-dynamics";
import {
  migrateLegacyEntityIds,
  type EntityIdMigration,
} from "./legacy/migrate-legacy-entity-ids";
import { migrateLegacyFusions } from "./legacy/migrate-legacy-fusions";
import {
  legacySdcpnFileSchema,
  SDCPN_FILE_FORMAT_VERSION,
  sdcpnFileSchema,
} from "./types";

import type { SDCPN } from "../types/sdcpn";
import type { z } from "zod";

type SDCPNWithTitle = SDCPN & { title: string };

/**
 * Result of attempting to import an SDCPN file.
 */
export type ImportResult =
  | {
      ok: true;
      sdcpn: SDCPNWithTitle;
      hadMissingPositions: boolean;
      /**
       * What bringing the file to readable ids did, where it was saved before
       * ids were readable: the id each entity had and has, and the code that
       * could not be rewritten. Null for a current file.
       */
      idMigration: EntityIdMigration | null;
    }
  | { ok: false; error: string };

/**
 * Checks whether any node positions are missing.
 */
const hasMissingPositions = (sdcpn: {
  places: { x?: number; y?: number }[];
  transitions: { x?: number; y?: number }[];
  componentInstances?: { x?: number; y?: number }[];
  components?: {
    places: { x?: number; y?: number }[];
    transitions: { x?: number; y?: number }[];
    componentInstances?: { x?: number; y?: number }[];
  }[];
}): boolean => {
  for (const node of [
    ...sdcpn.places,
    ...sdcpn.transitions,
    ...(sdcpn.componentInstances ?? []),
  ]) {
    if (node.x === undefined || node.y === undefined) {
      return true;
    }
  }
  for (const component of sdcpn.components ?? []) {
    if (hasMissingPositions(component)) {
      return true;
    }
  }
  return false;
};

/**
 * Fills missing visual information so the SDCPN satisfies the runtime type.
 * - Places/transitions at (0, 0) will be laid out by ELK after import.
 * - Colors get default iconSlug and displayColor when missing (e.g. exported without visual info).
 */
const fillMissingVisualInfo = (sdcpn: {
  title: string;
  places: Array<{ x?: number; y?: number }>;
  transitions: Array<{ x?: number; y?: number }>;
  types: Array<{ iconSlug?: string; displayColor?: string }>;
  componentInstances?: Array<{ x?: number; y?: number }>;
  components?: Array<{
    places: Array<{ x?: number; y?: number }>;
    transitions: Array<{ x?: number; y?: number }>;
    types: Array<{ iconSlug?: string; displayColor?: string }>;
    componentInstances?: Array<{ x?: number; y?: number }>;
  }>;
}): SDCPNWithTitle =>
  ({
    ...sdcpn,
    places: sdcpn.places.map((place) => ({
      ...place,
      x: place.x ?? 0,
      y: place.y ?? 0,
    })),
    transitions: sdcpn.transitions.map((transition) => ({
      ...transition,
      x: transition.x ?? 0,
      y: transition.y ?? 0,
    })),
    types: sdcpn.types.map((type) => ({
      ...type,
      iconSlug: type.iconSlug ?? "circle",
      displayColor: type.displayColor ?? "#808080",
    })),
    componentInstances: (sdcpn.componentInstances ?? []).map((instance) => ({
      ...instance,
      x: instance.x ?? 0,
      y: instance.y ?? 0,
    })),
    components: (sdcpn.components ?? []).map((component) => ({
      ...component,
      places: component.places.map((place) => ({
        ...place,
        x: place.x ?? 0,
        y: place.y ?? 0,
      })),
      transitions: component.transitions.map((transition) => ({
        ...transition,
        x: transition.x ?? 0,
        y: transition.y ?? 0,
      })),
      types: component.types.map((type) => ({
        ...type,
        iconSlug: type.iconSlug ?? "circle",
        displayColor: type.displayColor ?? "#808080",
      })),
      componentInstances: (component.componentInstances ?? []).map(
        (instance) => ({
          ...instance,
          x: instance.x ?? 0,
          y: instance.y ?? 0,
        }),
      ),
    })),
  }) as SDCPNWithTitle;

/**
 * File-import trust boundary for identity strings. The file schemas accept
 * any string as an id, but downstream these strings key
 * records and appear in compiled code, so ids colliding with
 * `Object.prototype` members are rejected here. `buildSimulation` repeats
 * the check for nets that do not arrive through a file.
 */
const checkRecordKeys = (sdcpn: SDCPN): ImportResult | null => {
  const dangerous = findDangerousSdcpnKeys(sdcpn);
  return dangerous.length === 0
    ? null
    : {
        ok: false,
        error: `Invalid SDCPN file: ${describeDangerousSdcpnKeys(dangerous)}`,
      };
};

/** Successful parse of either format: migrate legacy fields, give every
 * entity a readable id where the file was saved before ids were, fill visual
 * info, then apply the record-key boundary check. */
const toImportResult = (
  parsedData: z.output<typeof legacySdcpnFileSchema>,
): ImportResult => {
  const { document: sdcpnData, migration } = migrateLegacyEntityIds(
    migrateLegacyDynamics(parsedData),
  );
  const sdcpn = fillMissingVisualInfo(sdcpnData);
  return (
    checkRecordKeys(sdcpn) ?? {
      ok: true,
      sdcpn,
      hadMissingPositions: hasMissingPositions(sdcpnData),
      idMigration: migration,
    }
  );
};

/**
 * Parses raw JSON data into an SDCPN, handling versioned, legacy, and old
 * pre-2025-11-28 formats. Pure — no DOM, no I/O. Callers (e.g. the `/ui`
 * file-picker wrapper) are responsible for sourcing the data.
 */
export const parseSDCPNFile = (rawData: unknown): ImportResult => {
  // Before the schemas, which drop the keys they do not know.
  const data = migrateLegacyFusions(migrateLegacyComponentKeys(rawData));

  // Try the versioned format first
  const versioned = sdcpnFileSchema.safeParse(data);
  if (versioned.success) {
    const { version: _version, meta: _meta, ...sdcpnData } = versioned.data;
    return toImportResult(sdcpnData);
  }

  // If the data has a `version` field but failed the versioned schema, reject it
  // rather than falling through to the legacy path (which would silently accept
  // future-versioned files by stripping the unknown `version` key).
  if (typeof data === "object" && data !== null && "version" in data) {
    const version = (data as { version: unknown }).version;
    if (
      typeof version === "number" &&
      version >= 1 &&
      version <= SDCPN_FILE_FORMAT_VERSION
    ) {
      // Supported version but invalid structure — show actual Zod errors
      return {
        ok: false,
        error: `Invalid SDCPN file: ${versioned.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`,
      };
    }
    return {
      ok: false,
      error: "Unsupported SDCPN file format version",
    };
  }

  // Fall back to legacy format (current schema without version/meta)
  const legacy = legacySdcpnFileSchema.safeParse(data);
  if (legacy.success) {
    return toImportResult(legacy.data);
  }

  return {
    ok: false,
    error: `Invalid SDCPN file: ${legacy.error.issues.map((i) => i.message).join(", ")}`,
  };
};

/**
 * Parses SDCPN document text — YAML or JSON, detected from the content — into
 * an SDCPN. The text-level counterpart to {@link parseSDCPNFile}, for use
 * when the caller holds a file's raw text rather than parsed data.
 */
export const parseSDCPNDocument = (text: string): ImportResult => {
  const document = parseDocumentText(text);
  return document.ok
    ? parseSDCPNFile(document.data)
    : { ok: false, error: `Invalid SDCPN file: ${document.error}` };
};
