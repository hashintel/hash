/**
 * What one net result shows of the net: a read of it, or a settled change that
 * carries the net read back. The context projection picks the latest such
 * result in a request as the view the model is shown (`shownNetViewOf`);
 * `query_basis` applies the same rule to canonical history.
 */

import {
  browserExecutedToolNames,
  browserToolFacts,
} from "../../../../petrinaut/browser-executed-tools";
import { parseClientToolResultMetadata } from "../../../../petrinaut/browser-metadata";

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
