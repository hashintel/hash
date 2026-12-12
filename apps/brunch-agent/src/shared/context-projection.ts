import {
  browserExecutedToolNames,
  browserToolEnvelopeOf,
  browserToolFacts,
  brunchSignals,
  parsePetrinautUserMessageBody,
  petrinautContextualUserMessageBody,
  withoutLedgerCommentsVersionLoad,
} from "@hashintel/brunch-agent";

import { netResultView } from "./conversation/net-view.ts";

import type {
  ContextProjection,
  ContextProjectionEntry,
  ContextProjectionMessage,
} from "@flue/runtime";
import type { BrowserToolEnvelope } from "@hashintel/brunch-agent";

const browserEnvelope = (
  message: ContextProjectionMessage,
): BrowserToolEnvelope | undefined => {
  if (
    message.role !== "toolResult" ||
    message.isError ||
    !browserExecutedToolNames.has(message.toolName)
  )
    return undefined;
  const text = message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");
  let envelope: unknown;
  try {
    envelope = JSON.parse(text);
  } catch {
    return undefined;
  }
  return browserToolEnvelopeOf(envelope);
};

/**
 * The latest document change carrying the browser's read-back, unless a later
 * net read already shows the model the net. Earlier read-backs stay host-only.
 */
const readBackEntryIndex = (
  entries: readonly ContextProjectionEntry[],
): number | undefined => {
  let candidate: number | undefined;
  for (const [index, { message }] of entries.entries()) {
    if (message.role !== "toolResult") continue;
    const envelope = browserEnvelope(message);
    if (!envelope) continue;
    const view = netResultView(message.toolName, envelope.metadata);
    if (view?.kind === "read") candidate = undefined;
    else if (view?.kind === "change") candidate = index;
  }
  return candidate;
};

/**
 * Flue retains the verified sidecar, but the provider sees only Petrinaut's
 * exact canonical result, plus the net's structure after the latest change.
 */
const projectInBandBrowserResult = (
  entry: ContextProjectionEntry,
  withReadBack: boolean,
): ContextProjectionEntry => {
  const envelope = browserEnvelope(entry.message);
  if (!envelope || entry.message.role !== "toolResult") return entry;
  const view = withReadBack
    ? netResultView(entry.message.toolName, envelope.metadata)
    : undefined;
  const readBack = view?.kind === "change" ? view.readBack : undefined;
  return {
    ...entry,
    message: {
      ...entry.message,
      content: [
        {
          type: "text",
          // A tool whose result is rendered as text for the model reaches it
          // as that text, not as a JSON string. Its failure, `{ error, note }`,
          // is not rendered and is shown as JSON like any other output.
          text:
            browserToolFacts(entry.message.toolName).textResult &&
            typeof envelope.output === "string"
              ? envelope.output
              : JSON.stringify(
                  readBack === undefined
                    ? envelope.output
                    : { output: envelope.output, netAfterChanges: readBack },
                ),
        },
      ],
    },
  };
};

/**
 * Submission context is host data the agent reads from the delivery and
 * restates in its instructions. The model sees the body the turn would have
 * had without it: the user's text, or the diagnostics envelope.
 */
const withoutSubmissionContext = (text: string): string => {
  const body = parsePetrinautUserMessageBody(text);
  if (body.kind !== "contextual" || body.submissionContext === undefined)
    return text;
  return body.diagnosticsContext === ""
    ? body.userText
    : petrinautContextualUserMessageBody({
        userText: body.userText,
        diagnosticsContext: body.diagnosticsContext,
      });
};

const projectUserBody = (
  entry: ContextProjectionEntry,
): ContextProjectionEntry => {
  const message = entry.message;
  if (message.role !== "user") return entry;
  return {
    ...entry,
    message:
      typeof message.content === "string"
        ? { ...message, content: withoutSubmissionContext(message.content) }
        : {
            ...message,
            content: message.content.map((part) =>
              part.type === "text"
                ? { ...part, text: withoutSubmissionContext(part.text) }
                : part,
            ),
          },
  };
};

/** A comment turn's version load is host data as well; the model sees the comments. */
const projectCommentSignal = (
  entry: ContextProjectionEntry,
): ContextProjectionEntry => {
  const { message } = entry;
  if (
    message.role !== "signal" ||
    message.type !== brunchSignals.ledgerComments ||
    message.attributes === undefined
  )
    return entry;
  const { attributes: _attributes, ...rest } = message;
  const attributes = withoutLedgerCommentsVersionLoad(message.attributes);
  return {
    ...entry,
    message: attributes === undefined ? rest : { ...rest, attributes },
  };
};

/** A signal whose attributes are the host's own record; the model reads its body alone. */
const withoutSignalAttributes = (
  entry: ContextProjectionEntry,
): ContextProjectionEntry => {
  if (entry.message.role !== "signal" || entry.message.attributes === undefined)
    return entry;
  const { attributes: _attributes, ...message } = entry.message;
  return { ...entry, message };
};

export type BrunchContextProjectionOptions = {
  /** Receives exactly the canonical entries of the model's next request. */
  observe?: (entries: readonly ContextProjectionEntry[]) => void;
  /**
   * Signal types whose attributes record how the host made the signal.
   * History keeps them; the model's request leaves them out.
   */
  hostRecordSignalTypes?: ReadonlySet<string>;
};

/**
 * Build Brunch's model-only projection. Every invocation decides from exactly
 * the entries it receives; canonical history is unchanged.
 */
export const createBrunchContextProjection =
  (options: BrunchContextProjectionOptions = {}): ContextProjection =>
  (entries) => {
    options.observe?.(entries);
    const readBackIndex = readBackEntryIndex(entries);
    return entries.map((entry, entryIndex) => {
      switch (entry.message.role) {
        case "user":
          return projectUserBody(entry);
        case "signal":
          return options.hostRecordSignalTypes?.has(entry.message.type)
            ? withoutSignalAttributes(entry)
            : projectCommentSignal(entry);
        default:
          return projectInBandBrowserResult(
            entry,
            entryIndex === readBackIndex,
          );
      }
    });
  };

export const projectBrunchContext = createBrunchContextProjection();
