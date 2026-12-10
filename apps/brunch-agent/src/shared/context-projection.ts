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

/** A user message or a delivered turn of Ledger comments starts a turn; other signals arrive during one. */
const startsTurn = (message: ContextProjectionMessage): boolean =>
  message.role === "user" ||
  (message.role === "signal" && message.type === brunchSignals.ledgerComments);

/**
 * The entries whose change result shows the model the net read back. A step is
 * a run of consecutive tool results; its carrier is its last net result, when
 * that is a change. Every carrier of the current turn shows its read-back. An
 * earlier turn keeps only its last net result's, and none if that is a read.
 *
 * An entry's projected text must not change between the requests of a turn,
 * or the provider's prompt cache misses from that entry on; so a later read
 * never strips a read-back within its turn, and a turn's other carriers are
 * stripped once, when the next turn starts.
 */
const readBackEntryIndices = (
  entries: readonly ContextProjectionEntry[],
): ReadonlySet<number> => {
  const shown = new Set<number>();
  type NetResult = { readonly index: number; readonly kind: "read" | "change" };
  let stepLast: NetResult | undefined;
  let turnLast: NetResult | undefined;
  let turnCarriers: number[] = [];
  const endStep = () => {
    if (stepLast?.kind === "change") turnCarriers.push(stepLast.index);
    stepLast = undefined;
  };
  for (const [index, { message }] of entries.entries()) {
    if (message.role === "toolResult") {
      const envelope = browserEnvelope(message);
      const view =
        envelope && netResultView(message.toolName, envelope.metadata);
      if (view) {
        stepLast = { index, kind: view.kind };
        turnLast = stepLast;
      }
      continue;
    }
    endStep();
    if (!startsTurn(message)) continue;
    if (turnLast?.kind === "change") shown.add(turnLast.index);
    turnLast = undefined;
    turnCarriers = [];
  }
  endStep();
  for (const index of turnCarriers) shown.add(index);
  return shown;
};

/**
 * Flue retains the verified sidecar, but the provider sees only Petrinaut's
 * exact canonical result, plus, when `withReadBack`, the net's structure after
 * the change.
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

export type BrunchContextProjectionOptions = {
  /** Receives exactly the canonical entries of the model's next request. */
  observe?: (entries: readonly ContextProjectionEntry[]) => void;
};

/**
 * Build Brunch's model-only projection. Every invocation decides from exactly
 * the entries it receives; canonical history is unchanged.
 */
export const createBrunchContextProjection =
  (options: BrunchContextProjectionOptions = {}): ContextProjection =>
  (entries) => {
    options.observe?.(entries);
    const readBackIndices = readBackEntryIndices(entries);
    return entries.map((entry, entryIndex) => {
      switch (entry.message.role) {
        case "user":
          return projectUserBody(entry);
        case "signal":
          return projectCommentSignal(entry);
        default:
          return projectInBandBrowserResult(
            entry,
            readBackIndices.has(entryIndex),
          );
      }
    });
  };

export const projectBrunchContext = createBrunchContextProjection();
