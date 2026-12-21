/**
 * What one net result shows of the net: a read of it, or a settled change that
 * carries the net read back. The context projection picks the latest such
 * result in a request as the view the model is shown (`shownNetViewOf`);
 * `query_basis` applies the same rule to canonical history.
 */

// Runtime values come through the package's root entry, which a host bundle
// loads once, rather than a second copy of the tool catalogue and metadata
// parser. Types come from their modules, so the built declarations do not
// reach the root entry's sources.
import {
  browserExecutedToolNames,
  browserToolFacts,
  parseClientToolResultMetadata,
} from "@hashintel/brunch-agent";

import type { NetStructure } from "../../../../petrinaut/net-readers";

/** Whether a settled result of this tool can show the model the net. */
export const mayShowNet = (toolName: string): boolean => {
  if (!browserExecutedToolNames.has(toolName)) return false;
  const { observesNet, documentRevision } = browserToolFacts(toolName);
  return observesNet || documentRevision === "change";
};

export type NetResultView =
  | {
      readonly kind: "read";
      /** The revision the read observed, when the browser reported one. */
      readonly revision: string | undefined;
    }
  | {
      readonly kind: "change";
      /** The revision the change produced. */
      readonly revision: string;
      /** The net's structure after the change. */
      readonly readBack: NetStructure;
    };

/**
 * What a successful browser result shows of the net: a read shows it at the
 * revision it observed; a change shows it only when it changed the document
 * and carries the read-back. Anything else shows nothing.
 */
export const netResultView = (
  toolName: string,
  metadata: unknown,
): NetResultView | undefined => {
  if (!mayShowNet(toolName)) return undefined;
  const parsed = parseClientToolResultMetadata(metadata);
  if (browserToolFacts(toolName).observesNet)
    return { kind: "read", revision: parsed?.documentRevision.before };
  const revision = parsed?.documentRevision.after;
  const readBack = parsed?.readBack;
  return revision === undefined || readBack === undefined
    ? undefined
    : { kind: "change", revision, readBack };
};

/** What a host records of one settled browser result, as `netResultView` reads it. */
export interface NetResultCall {
  readonly toolName: string;
  /** The tool's own output, which for a read carries the net's `definition`. */
  readonly output: unknown;
  /** The browser's host-only metadata, as recorded. */
  readonly metadata: unknown;
}

/** The net as one result shows it, with that result as the host recorded it. */
export interface LatestNetDefinition<Call extends NetResultCall> {
  readonly definition: NetStructure;
  readonly call: Call;
  /**
   * For a read, the revision it observed, when the browser reported one; for a
   * change, the revision it produced.
   */
  readonly revision: string | undefined;
}

/**
 * The net as the latest of the settled results, in the order given, that shows
 * it: a read, or a change that carries the net read back. When that latest
 * result is a read without a definition there is no view, not an older one.
 */
export const latestNetDefinition = <Call extends NetResultCall>(
  calls: readonly Call[],
): LatestNetDefinition<Call> | undefined => {
  for (let index = calls.length - 1; index >= 0; index--) {
    const call = calls[index];
    if (call === undefined) continue;
    const view = netResultView(call.toolName, call.metadata);
    if (view === undefined) continue;
    if (view.kind === "change")
      return { definition: view.readBack, call, revision: view.revision };
    return typeof call.output === "object" &&
      call.output !== null &&
      "definition" in call.output
      ? {
          definition: call.output.definition as NetStructure,
          call,
          revision: view.revision,
        }
      : undefined;
  }
  return undefined;
};
