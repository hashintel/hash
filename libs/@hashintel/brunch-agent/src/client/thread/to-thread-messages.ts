import { getToolName, isDataUIPart, isToolUIPart } from "ai";

import { browserToolEnvelopeOf } from "../../contracts/conversation/client-tools/browser-tool-result";
import { hasPendingApproval } from "./approval";
import { latestReplyOf } from "./reading";

import type {
  ApprovalOptionKind,
  ViewAssistantMessage,
  ViewCall,
  ViewMessage,
  ViewMessagePart,
  ViewSystemMessage,
  ViewUserPart,
  ThreadView,
} from "./view";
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
type ToolPart = Extract<ViewMessagePart, { toolCallId: string }>;
type FilePart = Extract<ViewMessagePart, { type: "file" }>;
type DataPart = Extract<ViewMessagePart, { type: `data-${string}` }>;
type ReasoningPart = Extract<ViewMessagePart, { type: "reasoning" }>;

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

/** A settled call's result. */
const settlementOf = (part: ToolPart) => {
  switch (part.state) {
    case "output-available":
      return resultOf(part.output);
    case "output-error":
      return { result: part.errorText, isError: true };
    default:
      return undefined;
  }
};

/**
 * Whether a browser call held for the person's consent still waits on them:
 * its message runs, the thread shows the call, and it has no result.
 */
const awaitsConsent = (
  message: ViewAssistantMessage,
  part: ToolPart,
  options: ToThreadMessagesOptions,
) =>
  message.status.type === "running" &&
  !isHidden(part, options) &&
  settlementOf(part) === undefined;

/**
 * A call's approval, from its entry: a browser call held for the person's
 * consent is pending while it `awaitsConsent`; an entry that says how the
 * person answered gives a settled one.
 */
const approvalOf = (
  message: ViewAssistantMessage,
  part: ToolPart,
  call: ViewCall | undefined,
  options: ToThreadMessagesOptions,
): ThreadApproval | undefined => {
  if (call === undefined) {
    return undefined;
  }
  if (call.status === "awaiting-consent") {
    return awaitsConsent(message, part, options)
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

/**
 * The answers a call whose approval has this id offers while that approval is
 * pending, as the thread converts it, read from the call's entry and its part
 * on its current message without converting the thread.
 */
export const pendingApprovalOptionsOf = (
  view: ThreadView,
  approvalId: string,
  options: ToThreadMessagesOptions = noOptions,
): readonly ApprovalOptionKind[] | undefined => {
  const call = view.calls[approvalId];
  if (call?.status !== "awaiting-consent") {
    return undefined;
  }
  for (const message of view.messages) {
    if (message.role !== "assistant") {
      continue;
    }
    const part = message.parts.find(
      (candidate): candidate is ToolPart =>
        isToolUIPart(candidate) && candidate.toolCallId === approvalId,
    );
    if (part !== undefined) {
      return awaitsConsent(message, part, options)
        ? call.approval.options
        : undefined;
    }
  }
  return undefined;
};

/** Whether a message's last part is text or reasoning still being written. */
const isWriting = (message: ViewAssistantMessage) => {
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
  message: ViewAssistantMessage,
  isLatestReply: boolean,
  calls: ThreadView["calls"],
  options: ToThreadMessagesOptions,
): MessageStatus => {
  const { status } = message;
  const hasPending = message.parts.some(
    (part) =>
      isToolUIPart(part) &&
      !isHidden(part, options) &&
      hasPendingApproval({
        approval: approvalOf(message, part, calls[part.toolCallId], options),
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
  part: Extract<ViewMessagePart, { type: "text" | "reasoning" }>,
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
 * A call's arguments: the input so far while it streams, and its finished
 * input as raw text once the AI SDK says it is available, which assistant-ui
 * parses and marks complete, so `useToolArgsStatus` can tell a finished input
 * from one still being written while the call runs.
 */
const argsOf = (part: ToolPart) =>
  part.state === "input-streaming"
    ? { args: (part.input ?? {}) as JsonObject }
    : { argsText: JSON.stringify(part.input ?? {}) };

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
  part: ViewUserPart,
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
  message: ViewAssistantMessage,
  part: ViewMessagePart,
  isLast: boolean,
  messageStatus: MessageStatus,
  calls: ThreadView["calls"],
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
  const approval = approvalOf(message, part, calls[part.toolCallId], options);
  return {
    type: "tool-call",
    toolCallId: part.toolCallId,
    toolName: getToolName(part),
    // The AI SDK parts carry no raw input text while input streams, so
    // assistant-ui derives `argsText` from `args`.
    ...argsOf(part),
    ...settlementOf(part),
    ...(approval === undefined ? {} : { approval }),
  };
};

const toAssistantThreadParts = (
  message: ViewAssistantMessage,
  status: MessageStatus,
  calls: ThreadView["calls"],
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
  message: ViewSystemMessage,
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
  message: ViewMessage,
  isLatestReply: boolean,
  calls: ThreadView["calls"],
  options: ToThreadMessagesOptions,
): ThreadMessageLike => {
  const custom: Record<string, unknown> = { ...message.metadata };
  if (message.role === "user") {
    // Only an unconfirmed send is drawn differently: it offers its retry.
    if (message.sendState === "unconfirmed") custom.unconfirmed = true;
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

const callsOf = (message: ViewMessage, calls: ThreadView["calls"]) =>
  message.parts.flatMap((part) =>
    isToolUIPart(part) ? [calls[part.toolCallId]] : [],
  );

const cache = new WeakMap<
  ViewMessage,
  {
    calls: readonly (ViewCall | undefined)[];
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
  view: ThreadView,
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
