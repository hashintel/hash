import type {
  ConversationCall,
  ConversationMessage,
  ConversationMessagePart,
  ConversationView,
} from "../../client/conversation/conversation-view";
import type { ThreadMessageLike } from "@assistant-ui/react";

type ThreadPart = Exclude<ThreadMessageLike["content"], string>[number];
type JsonObject = NonNullable<
  Extract<ThreadPart, { type: "tool-call" }>["args"]
>;
type PartStatus = NonNullable<Extract<ThreadPart, { type: "text" }>["status"]>;
type MessageStatus = NonNullable<ThreadMessageLike["status"]>;
type ToolPart = Extract<ConversationMessagePart, { toolCallId: string }>;

/** A tool part by its type, as the AI SDK tells one apart. */
const isToolPart = (part: ConversationMessagePart): part is ToolPart =>
  part.type === "dynamic-tool" || part.type.startsWith("tool-");

const toolNameOf = (part: ToolPart) =>
  part.type === "dynamic-tool"
    ? part.toolName
    : part.type.slice("tool-".length);

/** A message requires action exactly when one of its parts has an approval from here. */
const pendingApprovalOf = (
  message: ConversationMessage,
  part: ToolPart,
  calls: ConversationView["calls"],
) => {
  const call = calls[part.toolCallId];
  if (
    message.role !== "assistant" ||
    message.status.type !== "running" ||
    call?.status !== "awaiting-consent" ||
    part.state === "output-available" ||
    part.state === "output-error" ||
    part.state === "output-denied"
  ) {
    return undefined;
  }
  return call.approval;
};

const messageStatusOf = (
  message: ConversationMessage,
  calls: ConversationView["calls"],
): MessageStatus | undefined => {
  if (message.role === "user") {
    return undefined;
  }
  const { status } = message;
  switch (status.type) {
    case "running":
      return message.parts.some(
        (part) =>
          isToolPart(part) &&
          pendingApprovalOf(message, part, calls) !== undefined,
      )
        ? { type: "requires-action", reason: "tool-calls" }
        : { type: "running" };
    case "complete":
      return { type: "complete", reason: "stop" };
    case "incomplete":
      return { type: "incomplete", reason: status.reason };
  }
};

/**
 * A text or reasoning part with a later part after it is finished, however the
 * producer marks it; the last one takes its message's state. A message that
 * requires action is waiting on a call, not writing, so its text is complete,
 * which is also how assistant-ui draws it.
 */
const textStatusOf = (
  isLast: boolean,
  messageStatus: MessageStatus | undefined,
): PartStatus => {
  if (!isLast || messageStatus === undefined) {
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

const toThreadPart = (
  message: ConversationMessage,
  part: ConversationMessagePart,
  isLast: boolean,
  messageStatus: MessageStatus | undefined,
  calls: ConversationView["calls"],
): ThreadPart | undefined => {
  switch (part.type) {
    case "text":
    case "reasoning":
      return {
        type: part.type,
        text: part.text,
        status: textStatusOf(isLast, messageStatus),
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
      return {
        type: "file",
        data: part.url,
        mimeType: part.mediaType,
        ...(part.filename === undefined ? {} : { filename: part.filename }),
      };
    case "step-start":
      return undefined;
  }
  if (part.type.startsWith("data-") && "data" in part) {
    return {
      type: "data",
      name: part.type.slice("data-".length),
      data: part.data,
      ...("id" in part && part.id !== undefined ? { id: part.id } : {}),
    };
  }
  if (!isToolPart(part)) {
    return undefined;
  }
  const args = (part.input ?? {}) as JsonObject;
  const approval = pendingApprovalOf(message, part, calls);
  return {
    type: "tool-call",
    toolCallId: part.toolCallId,
    toolName: toolNameOf(part),
    // The AI SDK parts carry no raw input text while input streams, so
    // assistant-ui derives `argsText` from `args`.
    args,
    ...(part.state === "output-available" ? { result: part.output } : {}),
    ...(part.state === "output-error"
      ? { result: part.errorText, isError: true }
      : {}),
    ...(approval === undefined
      ? {}
      : {
          approval: {
            id: part.toolCallId,
            options: approval.options.map((kind) => ({
              id: kind,
              kind,
            })),
          },
        }),
  };
};

const toThreadMessage = (
  message: ConversationMessage,
  calls: ConversationView["calls"],
): ThreadMessageLike => {
  const status = messageStatusOf(message, calls);
  const content: ThreadPart[] = [];
  message.parts.forEach((part, index) => {
    const threadPart = toThreadPart(
      message,
      part,
      index === message.parts.length - 1,
      status,
      calls,
    );
    if (threadPart !== undefined) {
      content.push(threadPart);
    }
  });
  const custom: Record<string, unknown> = { ...message.metadata };
  if (message.role === "user" && message.sendState !== undefined) {
    custom.sendState = message.sendState;
  }
  if (
    message.role === "assistant" &&
    message.status.type === "complete" &&
    message.status.noReply
  ) {
    custom.noReply = true;
  }
  return {
    id: message.id,
    role: message.role,
    content,
    ...(status === undefined ? {} : { status }),
    metadata: { custom },
  };
};

const callsOf = (
  message: ConversationMessage,
  calls: ConversationView["calls"],
) =>
  message.parts.flatMap((part) =>
    isToolPart(part) ? [calls[part.toolCallId]] : [],
  );

const cache = new WeakMap<
  ConversationMessage,
  {
    calls: readonly (ConversationCall | undefined)[];
    result: ThreadMessageLike;
  }
>();

/**
 * Brunch's view as assistant-ui's messages, every status set here, since the
 * runtime otherwise guesses one from `isRunning`. A message is converted again
 * only when it or one of its calls' entries changes.
 */
export const toThreadMessages = (view: ConversationView): ThreadMessageLike[] =>
  view.messages.map((message) => {
    const callsOfMessage = callsOf(message, view.calls);
    const cached = cache.get(message);
    if (
      cached !== undefined &&
      cached.calls.length === callsOfMessage.length &&
      cached.calls.every((call, index) => call === callsOfMessage[index])
    ) {
      return cached.result;
    }
    const result = toThreadMessage(message, view.calls);
    cache.set(message, { calls: callsOfMessage, result });
    return result;
  });
