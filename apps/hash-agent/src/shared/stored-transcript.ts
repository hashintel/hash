/**
 * How the entries a HASH conversation stores read back: an assistant entry's visible text and tool calls, and a
 * recorded `ledger_commit` result. The agent folds the Ledger from them and the server shows them to the client.
 */
import * as v from "valibot";

import { ledgerAppendOutputSchema } from "@hashintel/brunch-agent";

import type { EntryRecord, JsonObject } from "@earendil-works/pi-durable";

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A tool call's public ID, its row's and, for a commit, its identity: its native tool task's, never a provider's call
 * ID.
 */
export const toolCallIdOf = (taskId: number) => `tool:${taskId}`;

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
