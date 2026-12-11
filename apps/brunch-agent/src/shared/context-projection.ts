import {
  browserExecutedToolNames,
  browserToolEnvelopeOf,
  browserToolFacts,
  brunchSignals,
  parsePetrinautUserMessageBody,
  petrinautContextualUserMessageBody,
  withoutLedgerCommentsVersionLoad,
} from "@hashintel/brunch-agent";

import { netResultView, type NetResultView } from "./conversation/net-view.ts";

import type { Api, Model } from "@earendil-works/pi-ai";
import type {
  ContextProjection,
  ContextProjectionEntry,
  ContextProjectionMessage,
} from "@flue/runtime";
import type {
  BrowserToolEnvelope,
  NetStructure,
} from "@hashintel/brunch-agent";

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

/** The net result whose view of the net the model is shown. */
export type ShownNetView = {
  readonly toolCallId: string;
  /** Its position in the request's entries. */
  readonly entryIndex: number;
  readonly view: NetResultView;
  /**
   * The revision a change is expected at: this view's, or, for a read that
   * reported none, that of the latest earlier net result that has one.
   */
  readonly revision: string | undefined;
};

/**
 * The one decision of which view of the net a request shows the model: its
 * latest net result, a read of the net or a change carrying the net read back.
 * A read shows the net in its own result; a change shows its read-back in
 * the trailing block or on its own result. Earlier read-backs stay host-only.
 */
export const shownNetView = (
  entries: readonly ContextProjectionEntry[],
): ShownNetView | undefined => {
  let shown: ShownNetView | undefined;
  for (const [entryIndex, { message }] of entries.entries()) {
    if (message.role !== "toolResult") continue;
    const envelope = browserEnvelope(message);
    const view = envelope && netResultView(message.toolName, envelope.metadata);
    if (view)
      shown = {
        toolCallId: message.toolCallId,
        entryIndex,
        view,
        revision: view.revision ?? shown?.revision,
      };
  }
  return shown;
};

/** Pi's name for the system-prompt section that carries the trailing block. */
export const netSectionName = "net";

/**
 * The trailing block's text: the net read back after the latest change,
 * byte-identical for the same read-back.
 */
export const netBlockText = (readBack: NetStructure): string =>
  [
    "<net_after_changes>",
    "netAfterChanges: the net as it stands after your latest change.",
    JSON.stringify(readBack),
    "</net_after_changes>",
  ].join("\n");

/**
 * Where a change's read-back reaches the model: in one block at the end of
 * every request, replaced each time, or on the change's own result. The
 * block needs a model that accepts system messages mid-conversation; on any
 * other model Pi folds it into the leading message and rewrites the prompt.
 */
export type NetCarrier = "trailingBlock" | "toolResult";

/** The carrier a model's Pi catalogue entry allows. */
export const netCarrierOf = ({ compat }: Model<Api>): NetCarrier =>
  compat !== undefined &&
  "supportsMidConvoSystemMessages" in compat &&
  compat.supportsMidConvoSystemMessages === true
    ? "trailingBlock"
    : "toolResult";

/** What a request shows the model of the net, and the trailing block's text when it carries the view. */
export type NetShown = {
  readonly shown: ShownNetView | undefined;
  readonly block: string | undefined;
};

/**
 * Flue retains the verified sidecar, but the provider sees only Petrinaut's
 * exact canonical result, plus, when given, the net's structure after the
 * change.
 */
const projectInBandBrowserResult = (
  entry: ContextProjectionEntry,
  readBack: NetStructure | undefined,
): ContextProjectionEntry => {
  const envelope = browserEnvelope(entry.message);
  if (!envelope || entry.message.role !== "toolResult") return entry;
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
  /**
   * Where a change's read-back reaches the model, asked on each projection
   * (the model resolves only once providers are registered); `toolResult`
   * when absent.
   */
  netCarrier?: () => NetCarrier;
  /** Receives exactly the canonical entries of the model's next request, and what it shows of the net. */
  observe?: (entries: readonly ContextProjectionEntry[], net: NetShown) => void;
};

/**
 * Build Brunch's model-only projection. Every invocation decides from exactly
 * the entries it receives; canonical history is unchanged.
 */
export const createBrunchContextProjection =
  ({
    netCarrier,
    observe,
  }: BrunchContextProjectionOptions = {}): ContextProjection =>
  (entries) => {
    const shown = shownNetView(entries);
    const readBack =
      shown?.view.kind === "change" ? shown.view.readBack : undefined;
    const inBlock = netCarrier?.() === "trailingBlock";
    observe?.(entries, {
      shown,
      block:
        inBlock && readBack !== undefined ? netBlockText(readBack) : undefined,
    });
    return entries.map((entry, entryIndex) => {
      switch (entry.message.role) {
        case "user":
          return projectUserBody(entry);
        case "signal":
          return projectCommentSignal(entry);
        default:
          return projectInBandBrowserResult(
            entry,
            !inBlock && entryIndex === shown?.entryIndex ? readBack : undefined,
          );
      }
    });
  };

export const projectBrunchContext = createBrunchContextProjection();
