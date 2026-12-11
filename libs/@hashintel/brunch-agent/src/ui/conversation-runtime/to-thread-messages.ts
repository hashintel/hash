import { getToolName, isDataUIPart, isToolUIPart } from "ai";
import { parsePartialJsonObject } from "assistant-stream/utils";

import { browserToolEnvelopeOf } from "../../client-tools/browser-tool-result";
import { latestReplyOf } from "./latest-reply";

import type {
  ConversationAssistantMessage,
  ConversationCall,
  ConversationMessage,
  ConversationMessagePart,
  ConversationSystemMessage,
  ConversationUserMessagePart,
  ConversationView,
} from "../../client/conversation/conversation-view";
import type {
  ThreadMessageLike,
  ThreadSystemMessage,
  ThreadUserMessagePart,
} from "@assistant-ui/react";

type ThreadPart = Exclude<ThreadMessageLike["content"], string>[number];
type ThreadToolCallPart = Extract<ThreadPart, { type: "tool-call" }>;
type ThreadApproval = NonNullable<ThreadToolCallPart["approval"]>;
type JsonObject = NonNullable<ThreadToolCallPart["args"]>;
type PartStatus = NonNullable<Extract<ThreadPart, { type: "text" }>["status"]>;
type MessageStatus = NonNullable<ThreadMessageLike["status"]>;
type ToolPart = Extract<ConversationMessagePart, { toolCallId: string }>;
type FilePart = Extract<ConversationMessagePart, { type: "file" }>;
type DataPart = Extract<ConversationMessagePart, { type: `data-${string}` }>;
type ReasoningPart = Extract<ConversationMessagePart, { type: "reasoning" }>;

/** How the host's chat reads some calls, which the conversation can't say. */
export type ToThreadMessagesOptions = {
  /** Tools whose calls the chat leaves out: nothing draws or counts them. */
  readonly hiddenToolNames?: ReadonlySet<string>;
  /**
   * Whether a call with its input complete and no result waits on the person
   * answering it in the host, as a work tool's decision does. Only the
   * conversation's latest reply asks this.
   */
  readonly awaitsPerson?: (
    call: Required<Pick<ToolPart, "toolCallId" | "input">> & {
      readonly toolName: string;
    },
  ) => boolean;
};

const noOptions: ToThreadMessagesOptions = {};

const isHidden = (part: ToolPart, options: ToThreadMessagesOptions) =>
  options.hiddenToolNames?.has(getToolName(part)) === true;

const awaitsPersonIn = (part: ToolPart, options: ToThreadMessagesOptions) =>
  part.state === "input-available" &&
  !isHidden(part, options) &&
  options.awaitsPerson?.({
    toolName: getToolName(part),
    toolCallId: part.toolCallId,
    input: part.input,
  }) === true;

/**
 * Whether a tool-call part waits on the person's answer, as assistant-ui's core
 * reads it: an approval with no decision and no resolution. The core accepts
 * an answer through a part only then, and a message requires action when one
 * of its parts does, unless it is still writing.
 */
export const hasPendingApproval = ({
  approval,
}: Pick<ThreadToolCallPart, "approval">) =>
  approval !== undefined &&
  approval.approved === undefined &&
  approval.resolution === undefined;

/**
 * A settled call's result. A denied call's result is its reason as text, the
 * shape an errored call's has, where upstream's adapter gives `{ error }`.
 */
const settlementOf = (part: ToolPart) => {
  switch (part.state) {
    case "output-available":
      return resultOf(part.output);
    case "output-error":
      return { result: part.errorText, isError: true };
    case "output-denied":
      return {
        result: part.approval.reason ?? "Tool approval denied",
        isError: true,
      };
    default:
      return undefined;
  }
};

/**
 * The part's own approval wins, taken as assistant-ui's AI SDK v6 adapter takes
 * it. Otherwise the call's entry speaks: a browser call held for the person's
 * consent is pending while its message runs and it has no result, the one
 * approval that does not originate on the part; an entry that says how the
 * person answered gives a settled one.
 */
const approvalOf = (
  message: ConversationAssistantMessage,
  part: ToolPart,
  call: ConversationCall | undefined,
): ThreadApproval | undefined => {
  if (part.approval !== undefined) {
    const { id, approved, reason } = part.approval;
    return {
      id,
      ...(approved === undefined ? {} : { approved }),
      ...(reason === undefined ? {} : { reason }),
    };
  }
  if (call === undefined) {
    return undefined;
  }
  if (call.status === "awaiting-consent") {
    return message.status.type === "running" && settlementOf(part) === undefined
      ? {
          id: part.toolCallId,
          options: call.approval.options.map((kind) => ({ id: kind, kind })),
        }
      : undefined;
  }
  return call.approved === undefined
    ? undefined
    : { id: part.toolCallId, approved: call.approved };
};

/** Whether a message's last part is text or reasoning still being written. */
const isWriting = (message: ConversationAssistantMessage) => {
  const last = message.parts.at(-1);
  return (
    (last?.type === "text" || last?.type === "reasoning") &&
    last.state !== "done"
  );
};

/**
 * A message requires action while a call the thread shows in it has a pending
 * approval, and the conversation's latest reply, which no user message
 * follows, while a call in it awaits the person's answer in the host. A
 * running message still writing text or reasoning stays running until it
 * stops, since assistant-ui reads every text part of a message that requires
 * action as complete.
 */
const messageStatusOf = (
  message: ConversationAssistantMessage,
  isLatestReply: boolean,
  calls: ConversationView["calls"],
  options: ToThreadMessagesOptions,
): MessageStatus => {
  const { status } = message;
  const hasPending = message.parts.some(
    (part) =>
      isToolUIPart(part) &&
      !isHidden(part, options) &&
      hasPendingApproval({
        approval: approvalOf(message, part, calls[part.toolCallId]),
      }),
  );
  const awaitsPerson =
    isLatestReply &&
    message.parts.some(
      (part) => isToolUIPart(part) && awaitsPersonIn(part, options),
    );
  switch (status.type) {
    case "running":
      return (hasPending || awaitsPerson) && !isWriting(message)
        ? { type: "requires-action", reason: "tool-calls" }
        : { type: "running" };
    case "complete":
      return hasPending || awaitsPerson
        ? { type: "requires-action", reason: "tool-calls" }
        : { type: "complete", reason: "stop" };
    case "incomplete":
      return hasPending
        ? { type: "requires-action", reason: "tool-calls" }
        : { type: "incomplete", reason: status.reason };
  }
};

/**
 * A text or reasoning part is finished once the AI SDK marks it done, or a
 * later part follows it, however the producer marks it; otherwise it takes its
 * message's state. A message that requires action is waiting on a call, not
 * writing, so its text is complete, which is also how assistant-ui draws it.
 */
const textStatusOf = (
  part: Extract<ConversationMessagePart, { type: "text" | "reasoning" }>,
  isLast: boolean,
  messageStatus: MessageStatus,
): PartStatus => {
  if (!isLast || part.state === "done") {
    return { type: "complete" };
  }
  switch (messageStatus.type) {
    case "running":
      return { type: "running" };
    case "requires-action":
    case "complete":
      return { type: "complete" };
    case "incomplete":
      return messageStatus.reason === "cancelled"
        ? { type: "incomplete", reason: "cancelled" }
        : { type: "incomplete", reason: "error" };
  }
};

/** A browser result's metadata is the part's UI-only `artifact`, never its `result`. */
const resultOf = (output: unknown) => {
  const envelope = browserToolEnvelopeOf(output);
  if (envelope === undefined) {
    return { result: output };
  }
  return envelope.metadata === undefined
    ? { result: envelope.output }
    : { result: envelope.output, artifact: envelope.metadata };
};

/**
 * A call's arguments, marked complete once the AI SDK says its input is
 * available, so `useToolArgsStatus` can tell a finished input from one still
 * being written while the call runs.
 */
const argsOf = (part: ToolPart): JsonObject => {
  const input = (part.input ?? {}) as JsonObject;
  return part.state === "input-streaming"
    ? input
    : (parsePartialJsonObject(JSON.stringify(input)) ?? input);
};

/** The times Brunch's server stamps on a reasoning part, as assistant-ui's timing. */
const reasoningTimingOf = (part: ReasoningPart) => {
  const stamps = part.providerMetadata?.petrinaut;
  const startedAt = stamps?.startedAt;
  if (typeof startedAt !== "number") {
    return {};
  }
  const finishedAt = stamps?.finishedAt;
  return {
    timing:
      typeof finishedAt === "number"
        ? { startedAt, completedAt: finishedAt }
        : { startedAt },
  };
};

const filePartOf = (part: FilePart) => ({
  type: "file" as const,
  data: part.url,
  mimeType: part.mediaType,
  ...(part.filename === undefined ? {} : { filename: part.filename }),
});

const dataPartOf = (part: DataPart) => ({
  type: "data" as const,
  name: part.type.slice("data-".length),
  data: part.data,
  ...(part.id === undefined ? {} : { id: part.id }),
});

const toUserThreadPart = (
  part: ConversationUserMessagePart,
): Extract<ThreadPart, { type: ThreadUserMessagePart["type"] }> => {
  switch (part.type) {
    case "text":
      return { type: "text", text: part.text, status: { type: "complete" } };
    case "file":
      return filePartOf(part);
    default:
      return dataPartOf(part);
  }
};

const toAssistantThreadPart = (
  message: ConversationAssistantMessage,
  part: ConversationMessagePart,
  isLast: boolean,
  messageStatus: MessageStatus,
  calls: ConversationView["calls"],
  options: ToThreadMessagesOptions,
): ThreadPart | undefined => {
  switch (part.type) {
    case "text":
      return {
        type: part.type,
        text: part.text,
        status: textStatusOf(part, isLast, messageStatus),
      };
    case "reasoning":
      // Reasoning with nothing to read yet draws nothing; while it streams the
      // thread's indicator says the reply is working.
      if (part.text.trim() === "") return undefined;
      return {
        type: part.type,
        text: part.text,
        status: textStatusOf(part, isLast, messageStatus),
        ...reasoningTimingOf(part),
      };
    case "source-url":
      return {
        type: "source",
        sourceType: "url",
        id: part.sourceId,
        url: part.url,
        ...(part.title === undefined ? {} : { title: part.title }),
      };
    case "source-document":
      return {
        type: "source",
        sourceType: "document",
        id: part.sourceId,
        title: part.title,
        mediaType: part.mediaType,
        ...(part.filename === undefined ? {} : { filename: part.filename }),
      };
    case "file":
      return filePartOf(part);
    case "step-start":
      return undefined;
  }
  if (isDataUIPart(part)) {
    return dataPartOf(part);
  }
  if (!isToolUIPart(part) || isHidden(part, options)) {
    return undefined;
  }
  const approval = approvalOf(message, part, calls[part.toolCallId]);
  return {
    type: "tool-call",
    toolCallId: part.toolCallId,
    toolName: getToolName(part),
    // The AI SDK parts carry no raw input text while input streams, so
    // assistant-ui derives `argsText` from `args`.
    args: argsOf(part),
    ...settlementOf(part),
    ...(approval === undefined ? {} : { approval }),
  };
};

const toAssistantThreadParts = (
  message: ConversationAssistantMessage,
  status: MessageStatus,
  calls: ConversationView["calls"],
  options: ToThreadMessagesOptions,
) => {
  const content: ThreadPart[] = [];
  message.parts.forEach((part, index) => {
    const threadPart = toAssistantThreadPart(
      message,
      part,
      index === message.parts.length - 1,
      status,
      calls,
      options,
    );
    if (threadPart !== undefined) {
      content.push(threadPart);
    }
  });
  return content;
};

const systemContentOf = (
  message: ConversationSystemMessage,
): ThreadSystemMessage["content"] => [
  {
    type: "text",
    // A line apart, not a paragraph as `messageTextOf` joins: the thread draws
    // a note's text pre-line, one line per part.
    text: message.parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n"),
  },
];

const toThreadMessage = (
  message: ConversationMessage,
  isLatestReply: boolean,
  calls: ConversationView["calls"],
  options: ToThreadMessagesOptions,
): ThreadMessageLike => {
  const custom: Record<string, unknown> = { ...message.metadata };
  if (message.role === "user") {
    if (message.sendState !== undefined) {
      custom.sendState = message.sendState;
    }
    return {
      id: message.id,
      role: message.role,
      content: message.parts.map(toUserThreadPart),
      metadata: { custom },
    };
  }
  if (message.role === "system") {
    return {
      id: message.id,
      role: message.role,
      content: systemContentOf(message),
      metadata: { custom },
    };
  }
  const status = messageStatusOf(message, isLatestReply, calls, options);
  if (message.status.type === "complete" && message.status.noReply) {
    custom.noReply = true;
  }
  return {
    id: message.id,
    role: message.role,
    content: toAssistantThreadParts(message, status, calls, options),
    status,
    metadata: { custom },
  };
};

const callsOf = (
  message: ConversationMessage,
  calls: ConversationView["calls"],
) =>
  message.parts.flatMap((part) =>
    isToolUIPart(part) ? [calls[part.toolCallId]] : [],
  );

const cache = new WeakMap<
  ConversationMessage,
  {
    calls: readonly (ConversationCall | undefined)[];
    /** Whether it was the latest reply, kept only when a call in it awaits the person. */
    isLatestReply: boolean | undefined;
    options: ToThreadMessagesOptions;
    result: ThreadMessageLike;
  }
>();

/**
 * Brunch's view as assistant-ui's messages, every status set here, since the
 * runtime otherwise guesses one from `isRunning`. A message is converted again
 * only when it, one of its calls' entries, whether it is the latest reply or
 * an option changes; keep each option's identity stable.
 */
export const toThreadMessages = (
  view: ConversationView,
  options: ToThreadMessagesOptions = noOptions,
): ThreadMessageLike[] => {
  const latestReply = new Set(latestReplyOf(view.messages));
  return view.messages.map((message) => {
    const isLatestReply = latestReply.has(message);
    const callsOfMessage = callsOf(message, view.calls);
    const cached = cache.get(message);
    if (
      cached !== undefined &&
      (cached.isLatestReply === undefined ||
        cached.isLatestReply === isLatestReply) &&
      cached.options.hiddenToolNames === options.hiddenToolNames &&
      cached.options.awaitsPerson === options.awaitsPerson &&
      cached.calls.length === callsOfMessage.length &&
      cached.calls.every((call, index) => call === callsOfMessage[index])
    ) {
      return cached.result;
    }
    const result = toThreadMessage(message, isLatestReply, view.calls, options);
    const asksPerson =
      message.role === "assistant" &&
      message.parts.some(
        (part) => isToolUIPart(part) && awaitsPersonIn(part, options),
      );
    cache.set(message, {
      calls: callsOfMessage,
      isLatestReply: asksPerson ? isLatestReply : undefined,
      options,
      result,
    });
    return result;
  });
};
