/**
 * @layerRoot core.file-format
 * @role Reads a document of any age from file text or from a host object, writes the file format, and converts a document for export
 */

import { canonicalizePetrinautIds } from "../document/petrinaut-id";
import {
  describeDangerousSdcpnKeys,
  findDangerousSdcpnKeys,
} from "../validation/record-keys";
import { parseDocumentText } from "./document-text";
import { migrateLegacyComponentKeys } from "./legacy/migrate-legacy-component-keys";
import { migrateLegacyDynamics } from "./legacy/migrate-legacy-dynamics";
import { migrateLegacyNameKeys } from "./legacy/migrate-legacy-name-keys";
import { readNamedReferences } from "./named-references";
import {
  normalizeEntityNames,
  type EntityNameChanges,
} from "./normalize-entity-names";
import {
  legacySdcpnFileSchema,
  SDCPN_FILE_FORMAT_VERSION,
  sdcpnFileSchema,
} from "./types";

import type { SDCPN } from "../types/sdcpn";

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
       * The entities that took another name to follow the rule of their
       * kind, and the code that could not follow. Null where every name of
       * the file stood.
       */
      nameChanges: EntityNameChanges | null;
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
 * any string as an id or element name, but downstream these strings key
 * records and appear in compiled code, so names colliding with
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

/**
 * Refuses a file in which two visualizers have one id, in one net or in two.
 * An edit finds a visualizer by its id, and so does the check of its code:
 * one removed would take the other with it.
 */
const checkVisualizerIds = (sdcpn: SDCPN): ImportResult | null => {
  const seen = new Set<string>();
  for (const net of [sdcpn, ...(sdcpn.components ?? [])]) {
    for (const { id, name } of net.visualizers ?? []) {
      if (seen.has(id)) {
        return {
          ok: false,
          error: `Invalid SDCPN file: the ID of the visualizer \`${name}\` is the ID of another visualizer. Every visualizer has its own ID.`,
        };
      }
      seen.add(id);
    }
  }
  return null;
};

/** Successful parse of either format: migrate legacy fields, fill visual
 * info, convert entity ids to Petrinaut ids, then apply the boundary checks
 * of record keys and of visualizer ids. */
const toImportResult = (
  parsedData: Parameters<typeof fillMissingVisualInfo>[0],
): ImportResult => {
  const sdcpnData = migrateLegacyDynamics(parsedData);
  const sdcpn = canonicalizePetrinautIds(fillMissingVisualInfo(sdcpnData));
  return (
    checkRecordKeys(sdcpn) ??
    checkVisualizerIds(sdcpn) ?? {
      ok: true,
      sdcpn,
      hadMissingPositions: hasMissingPositions(sdcpnData),
      nameChanges: null,
    }
  );
};

/** The data of a file with an id on every object, through the schemas. */
const parseDocumentData = (data: unknown): ImportResult => {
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
 * Parses the data of a document a program wrote from one that was already
 * loaded, in any of the formats {@link parseSDCPNFile} reads, and leaves
 * every name as written. What is stored beside such a snapshot can refer to
 * its entities by name, as the bindings of an optimization name the
 * parameters of its scenario, so a name that changed here would no longer be
 * found. A file a person can have written goes through
 * {@link parseSDCPNFile}.
 */
export const parseSDCPNSnapshot = (rawData: unknown): ImportResult => {
  // Before the schemas, which drop the keys they do not know and expect an
  // id on every object.
  const { document, unresolved } = readNamedReferences(
    migrateLegacyNameKeys(migrateLegacyComponentKeys(rawData)),
  );
  const parsed = parseDocumentData(document);
  return parsed.ok && unresolved.length > 0
    ? {
        ok: false,
        error: `Invalid SDCPN file: these references name nothing in the file: ${[
          ...new Set(unresolved),
        ]
          .map((reference) => `\`${reference}\``)
          .join(", ")}`,
      }
    : parsed;
};

/**
 * Parses raw JSON data into an SDCPN, handling versioned, legacy, and old
 * pre-2025-11-28 formats, and brings every name to the rule of its kind
 * ({@link normalizeEntityNames}). Pure — no DOM, no I/O. Callers (e.g. the
 * `/ui` file-picker wrapper) are responsible for sourcing the data.
 */
export const parseSDCPNFile = (rawData: unknown): ImportResult => {
  const parsed = parseSDCPNSnapshot(rawData);
  if (!parsed.ok) {
    return parsed;
  }
  const { sdcpn, nameChanges } = normalizeEntityNames(parsed.sdcpn);
  return { ...parsed, sdcpn, nameChanges };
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
