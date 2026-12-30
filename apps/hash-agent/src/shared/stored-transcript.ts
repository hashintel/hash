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
  ledgerAppendOutputSchema,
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
 * A stored `ledger_commit` result's details: exactly the input the call ran with and its receipt. The public row's size
 * is computed from the details' stored length on that shape, so any other shape is broken storage.
 */
export const readCommitDetails = (
  details: unknown,
  where: string,
): { readonly input: JsonObject; readonly output: JsonObject } => {
  if (
    !isObject(details) ||
    Object.keys(details).length !== 2 ||
    !isObject(details.input) ||
    !isObject(details.output) ||
    !v.is(ledgerAppendOutputSchema, details.output)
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

/** The first toolCall block for `callId` in `assistant`, as Pi reads it. */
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
