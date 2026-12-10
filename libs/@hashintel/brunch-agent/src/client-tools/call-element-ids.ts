/**
 * What each call's short element IDs resolved to, as the browser learns it:
 * from the issued call when this page claims one, and from the result's
 * envelope when a transcript is projected, live or from history. The model's
 * call keeps the IDs it wrote; everything the page reads an element from a
 * call by goes through `callInputAsAdmitted`.
 *
 * Process-local and keyed by tool call ID, which the provider makes unique:
 * the transcript, the approval card and the claim read the same entry
 * without a path between them.
 */

import {
  resolveElementReferences,
  resolvesElementReferences,
  storedIdIn,
} from "../petrinaut/element-references";
import {
  type BrowserToolEnvelope,
  browserToolEnvelopeOf,
} from "./browser-tool-result";

import type { ResolvedElementIds } from "../petrinaut/resolved-element-ids";

const resolvedByCall = new Map<string, ResolvedElementIds>();

/** Keeps what a call's short element IDs resolved to. */
export const recordCallElementIds = (
  toolCallId: string,
  resolvedElementIds: ResolvedElementIds | undefined,
): void => {
  if (resolvedElementIds !== undefined)
    resolvedByCall.set(toolCallId, resolvedElementIds);
};

/**
 * A call's input as admitted: each short element ID the model wrote read as
 * the stored ID it resolved to. A call with nothing recorded, or of a tool
 * whose positions are not known, reads as written.
 */
export const callInputAsAdmitted = ({
  toolCallId,
  toolName,
  input,
}: {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input: unknown;
}): unknown => {
  const resolved = resolvedByCall.get(toolCallId);
  return resolved === undefined || !resolvesElementReferences(toolName)
    ? input
    : resolveElementReferences({
        toolName,
        input,
        storedOf: storedIdIn(resolved),
      }).input;
};

/**
 * The browser's own output inside a settled result, as the transcript shows
 * it, keeping what the call's short element IDs resolved to. Any other output
 * is returned unchanged.
 */
export const transcriptToolOutput = (
  toolCallId: string,
  output: unknown,
): unknown => {
  const envelope: BrowserToolEnvelope | undefined =
    browserToolEnvelopeOf(output);
  if (!envelope) return output;
  recordCallElementIds(toolCallId, envelope.resolvedElementIds);
  return envelope.output;
};
