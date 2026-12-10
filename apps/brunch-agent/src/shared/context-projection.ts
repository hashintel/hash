import {
  browserExecutedToolNames,
  browserToolEnvelopeOf,
  browserToolFacts,
  brunchSignals,
  brunchTools,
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
import type {
  BrowserToolEnvelope,
  ShortElementIds,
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

/** The text parts of a tool result, each mapped by `mapText`. */
const withToolResultText = (
  entry: ContextProjectionEntry,
  mapText: (text: string) => string,
): ContextProjectionEntry => {
  const { message } = entry;
  if (message.role !== "toolResult") return entry;
  const content = message.content.map((part) => {
    if (part.type !== "text") return part;
    const text = mapText(part.text);
    return text === part.text ? part : { ...part, text };
  });
  return content.every((part, index) => part === message.content[index])
    ? entry
    : { ...entry, message: { ...message, content } };
};

/**
 * What a commit's short element IDs resolved to is host data: the model sees
 * its receipt without it.
 */
const projectCommitReceipt = (
  entry: ContextProjectionEntry,
): ContextProjectionEntry => {
  const { message } = entry;
  if (
    message.role !== "toolResult" ||
    message.toolName !== brunchTools.ledgerCommit
  )
    return entry;
  return withToolResultText(entry, (text) => {
    let receipt: unknown;
    try {
      receipt = JSON.parse(text);
    } catch {
      return text;
    }
    if (
      typeof receipt !== "object" ||
      receipt === null ||
      !("resolvedElementIds" in receipt)
    )
      return text;
    const { resolvedElementIds: _resolved, ...shown } = receipt;
    return JSON.stringify(shown);
  });
};

const storedIdPattern =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu;

/**
 * Every tool result's text with each stored element ID shown as its short
 * ID; a UUID that is not an element ID is left. An entry shows only the short
 * IDs assigned by net results at or before it, or before the request's
 * entries begin, so its text is the same on every later request: a provider
 * caches the prompt's prefix only while it is unchanged. The model's own
 * calls are left as it wrote them.
 */
const showShortElementIds = (
  entries: readonly ContextProjectionEntry[],
  assigned: ShortElementIds,
): readonly ContextProjectionEntry[] => {
  const resultIndex = new Map<string, number>();
  for (const [index, { message }] of entries.entries())
    if (message.role === "toolResult")
      resultIndex.set(message.toolCallId, index);
  return entries.map((entry, index) =>
    withToolResultText(entry, (text) =>
      text.replace(storedIdPattern, (storedId) => {
        const short = assigned.shortOf(storedId);
        const source = assigned.sourceOf(storedId);
        const assignedAt =
          source === undefined ? undefined : resultIndex.get(source);
        return short === undefined ||
          (assignedAt !== undefined && assignedAt > index)
          ? storedId
          : short;
      }),
    ),
  );
};

export type BrunchContextProjectionOptions = {
  /** Receives exactly the canonical entries of the model's next request. */
  observe?: (entries: readonly ContextProjectionEntry[]) => void;
  /**
   * The conversation's short element IDs for the model's next request, from
   * exactly its canonical entries. When given, every tool result shows each
   * stored element ID as its short ID.
   */
  shortElementIds?: (
    entries: readonly ContextProjectionEntry[],
  ) => ShortElementIds;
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
    const projected = entries.map((entry, entryIndex) => {
      switch (entry.message.role) {
        case "user":
          return projectUserBody(entry);
        case "signal":
          return projectCommentSignal(entry);
        default:
          return projectCommitReceipt(
            projectInBandBrowserResult(entry, entryIndex === readBackIndex),
          );
      }
    });
    return options.shortElementIds
      ? showShortElementIds(projected, options.shortElementIds(entries))
      : projected;
  };

export const projectBrunchContext = createBrunchContextProjection();
