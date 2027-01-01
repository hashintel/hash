/**
 * How the entries a HASH conversation stores read back: a placed send's kind and context, an assistant entry's visible
 * text and tool calls, and a recorded `ledger_commit` result. The agent folds the Ledger and builds its prompt from
 * them, the server shows them to the client, and the storage derives its entry flags by the same predicates.
 */
import {
  type EntryRecord,
  type JsonObject,
  ToolResultEntry,
} from "@earendil-works/pi-durable";
import * as v from "valibot";

import {
  brunchTools,
  type PetrinautSubmissionContext,
} from "@hashintel/brunch-agent";

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A tool call's public ID, its row's and, for a commit, its identity: its native tool task's, never a provider's call
 * ID.
 */
export const toolCallIdOf = (taskId: number) => `tool:${taskId}`;

/** Whether a placed send holds Ledger comments rather than spoken text. */
export const isCommentSend = (entry: EntryRecord): boolean =>
  isObject(entry.data) && Array.isArray(entry.data.comments);

/** The context a placed send was made with, if it holds one. */
export const sendContextOf = (
  entry: EntryRecord | undefined,
): PetrinautSubmissionContext | undefined =>
  isObject(entry?.data) && isObject(entry.data.context)
    ? (entry.data.context as unknown as PetrinautSubmissionContext)
    : undefined;

/** Whether a placed send's context holds a `versionLoad` object. */
export const holdsVersionLoad = (entry: EntryRecord): boolean =>
  isObject(sendContextOf(entry)?.versionLoad);

/** The message of a task's `ledger_commit` result not marked an error, its details unchecked; else `undefined`. */
export const recordedCommitMessageOf = (
  entry: EntryRecord,
): JsonObject | undefined => {
  const message: unknown = entry.model?.[0];
  return ToolResultEntry.is(entry) &&
    entry.byTaskId !== undefined &&
    isObject(message) &&
    message.toolName === brunchTools.ledgerCommit &&
    message.isError !== true
    ? message
    : undefined;
};

/**
 * What the Ledger's fold needs of a recorded receipt. A stored receipt outlives the code that wrote it, so three schemas
 * read one: `ledger_commit` checks each receipt against the shared `ledgerAppendOutputSchema` before it is stored; the
 * fold needs only these fields of a stored one, so a change to any other cannot make a Ledger unreadable; and a public
 * row shows only the fields its own list names.
 */
const foldedReceiptSchema = v.object({
  status: v.literal("recorded"),
  commitId: v.string(),
  ids: v.array(v.string()),
});

/**
 * A stored `ledger_commit` result's details: the input the call ran with and its receipt, as stored. Details without
 * both, or a recorded receipt without what the fold needs, are broken storage: skipping a recorded commit would lose
 * its records and could issue their IDs again. A receipt of any other status records nothing, whatever it holds.
 */
export const readCommitDetails = (
  details: unknown,
  where: string,
): { readonly input: JsonObject; readonly output: JsonObject } => {
  if (
    !isObject(details) ||
    !isObject(details.input) ||
    !isObject(details.output) ||
    (details.output.status === "recorded" &&
      !v.is(foldedReceiptSchema, details.output))
  ) {
    throw new Error(`${where} holds no ledger commit input and receipt.`);
  }
  return { input: details.input, output: details.output };
};

/** An assistant message's text blocks, joined; reasoning and anything else stay private. */
export const assistantTextOf = (message: unknown): string => {
  const content = isObject(message) ? message.content : undefined;
  return Array.isArray(content)
    ? content
        .flatMap((block: unknown) =>
          isObject(block) &&
          block.type === "text" &&
          typeof block.text === "string"
            ? [block.text]
            : [],
        )
        .join("")
    : "";
};

/** Non-error, non-aborted visible assistant prose, or `undefined` when blank. */
export const visibleReplyOf = (entry: EntryRecord): string | undefined => {
  const message: unknown = entry.model?.[0];
  if (
    !isObject(message) ||
    message.role !== "assistant" ||
    message.stopReason === "error" ||
    message.stopReason === "aborted"
  ) {
    return undefined;
  }
  const text = assistantTextOf(message);
  return text.trim() === "" ? undefined : text;
};

/** The first toolCall block for `callId` in the message of `assistant`. */
export const toolCallBlockOf = (
  assistant: EntryRecord | undefined,
  callId: unknown,
): JsonObject | undefined => {
  const message: unknown = assistant?.model?.[0];
  const content = isObject(message) ? message.content : undefined;
  return Array.isArray(content)
    ? content.find(
        (block): block is JsonObject =>
          isObject(block) && block.type === "toolCall" && block.id === callId,
      )
    : undefined;
};
