import { checkEntityNames } from "../validation/check-entity-names";
import { serializeDocument } from "./document-text";
import { writeNamedReferences } from "./named-references";
import { removeVisualInformation } from "./remove-visual-info";
import { SDCPN_FILE_FORMAT_VERSION } from "./types";

import type { Component, SDCPN } from "../types/sdcpn";
import type { DocumentFormat } from "./document-text";

type SDCPNDocumentKey = keyof SDCPN | "version" | "meta" | "title";

/**
 * Exported documents write their keys in this order: format metadata first,
 * then the net sections in dependency order — each section references only
 * sections above it (code strings are opaque and can mention anything).
 * Import accepts any key order; this exists for human readers and diffs.
 */
const DOCUMENT_KEY_ORDER = [
  "version",
  "meta",
  "title",
  "description",
  "metadata",
  "parameters",
  "types",
  "differentialEquations",
  "imports",
  "components",
  "implementations",
  "places",
  "componentInstances",
  "fusions",
  "transitions",
  "metrics",
  "constraints",
  "scenarios",
] as const satisfies readonly SDCPNDocumentKey[];

const COMPONENT_KEY_ORDER = [
  "id",
  "name",
  "title",
  "description",
  "metadata",
  "interface",
  "implements",
  "parameters",
  "types",
  "differentialEquations",
  "places",
  "componentInstances",
  "fusions",
  "transitions",
  "displayColor",
  "iconSvg",
] as const satisfies readonly (keyof Component)[];

/** Compiles only when `T` is `never` — see the checks below. */
type AssertNever<T extends never> = T;
/**
 * These fail to compile when `SDCPN` or `Component` gains a field without a
 * position in the export orders above, so a new field cannot be silently
 * dropped from exports.
 */
type _EverySdcpnKeyOrdered = AssertNever<
  Exclude<SDCPNDocumentKey, (typeof DOCUMENT_KEY_ORDER)[number]>
>;
type _EveryComponentKeyOrdered = AssertNever<
  Exclude<keyof Component, (typeof COMPONENT_KEY_ORDER)[number]>
>;

/**
 * The lists a file leaves out when they are empty. The editor keeps the list
 * once the last item is removed, and a file does not tell the two apart.
 */
const leftOutWhenEmpty: ReadonlySet<string> = new Set<
  keyof SDCPN | keyof Component
>(["imports", "implementations", "fusions", "constraints"]);

const isLeftOut = (key: string, value: unknown): boolean =>
  leftOutWhenEmpty.has(key) && Array.isArray(value) && value.length === 0;

const pickInOrder = (
  value: Record<string, unknown>,
  order: readonly string[],
): Record<string, unknown> => {
  const ordered: Record<string, unknown> = {};
  for (const key of order) {
    if (Object.hasOwn(value, key) && !isLeftOut(key, value[key])) {
      ordered[key] = value[key];
    }
  }
  return ordered;
};

/**
 * Serialize an SDCPN to the canonical file format string — YAML by default,
 * JSON on request. Both encodings carry the same structure and re-import
 * identically.
 *
 * The output includes format metadata (`version`, `meta.generator`) and the
 * editor-supplied `title`.
 *
 * The file names its objects: none has an `id`, and an arc or any other
 * reference holds the name of what it refers to ({@link writeNamedReferences}).
 * A net with a name that cannot stand, or one that two of its objects share,
 * is written with its ids instead, because a name would not say which object
 * is meant. Both forms import.
 *
 * `keepIds` writes the ids whatever the names are. An object read from a file
 * that names it takes a new id, so a copy that something outside the file
 * points into by id has to keep them: a share link carries the id of what
 * is selected, and a host can hold ids in what it stores beside the net.
 *
 * When `removeVisualInfo` is true, places/transitions
 * lose their `x`/`y`, types lose their `displayColor`/`iconSlug` and components
 * their `displayColor`/`iconSvg` — useful
 * when sharing the structural definition without baking in a particular
 * layout / palette.
 *
 * Pure — no DOM, no I/O. Callers are responsible for delivering the result
 * (browser download, clipboard, server upload, …).
 */
export function serializeSDCPN({
  petriNetDefinition,
  title,
  removeVisualInfo,
  keepIds = false,
  format = "yaml",
}: {
  petriNetDefinition: SDCPN;
  title: string;
  removeVisualInfo?: boolean;
  keepIds?: boolean;
  format?: DocumentFormat;
}): string {
  const sdcpnToExport = removeVisualInfo
    ? removeVisualInformation(petriNetDefinition)
    : petriNetDefinition;
  const document: Record<string, unknown> =
    !keepIds && checkEntityNames(petriNetDefinition).length === 0
      ? writeNamedReferences(sdcpnToExport)
      : sdcpnToExport;

  const payload = pickInOrder(
    {
      ...document,
      version: SDCPN_FILE_FORMAT_VERSION,
      meta: {
        generator: "Petrinaut",
      },
      title,
      components: Array.isArray(document.components)
        ? document.components.map((component: Record<string, unknown>) =>
            pickInOrder(component, COMPONENT_KEY_ORDER),
          )
        : undefined,
    },
    DOCUMENT_KEY_ORDER,
  );

  return serializeDocument(payload, format);
}
