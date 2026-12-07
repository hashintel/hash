import type { LiveToolInput } from "./live-tool-input";
import type { FlueUiProjectionOptions } from "./ui-stream";
import type {
  FlueConversationMessage,
  FlueConversationPart,
  FlueConversationSettlement,
  FlueConversationState,
} from "@flue/sdk";
import type { UIMessage } from "ai";

type UiMessagePart = UIMessage["parts"][number];

/** A live tool call's input as far as it parses, beside its raw text. */
export type ParsedLiveToolInput = LiveToolInput & {
  /** The partial input parsed from `inputText`, or `undefined` before any of it parses. */
  readonly input: unknown;
};

/**
 * One message of a live conversation: every message the record holds, hidden
 * and system messages included, with its parts in the AI SDK's shapes.
 */
export type LiveConversationMessage = {
  readonly id: string;
  readonly role: FlueConversationMessage["role"];
  readonly purpose: FlueConversationMessage["purpose"];
  readonly display: FlueConversationMessage["display"];
  readonly submissionId?: string;
  readonly turnId?: string;
  readonly signal?: { readonly tagName?: string };
  /** The agent's metadata as the record holds it. */
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly parts: readonly UiMessagePart[];
};

export type LiveConversationSettlement = Pick<
  FlueConversationSettlement,
  "submissionId" | "outcome" | "answeredBySubmissionId"
>;

/** A Flue conversation as the AI SDK's parts, with live tool input laid in. */
export type LiveConversation = {
  readonly conversationId: string;
  readonly messages: readonly LiveConversationMessage[];
  readonly settlements: readonly LiveConversationSettlement[];
};

/** How tool parts project, as in the history projection; metadata is left as the record holds it. */
export type LiveConversationProjectionOptions = Pick<
  FlueUiProjectionOptions,
  | "clientToolNames"
  | "dynamicClientToolNames"
  | "mapClientToolInput"
  | "mapToolOutput"
>;

const unhandledConversationPart = (part: never): never => {
  throw new Error(`Unhandled Flue conversation part: ${JSON.stringify(part)}`);
};

const isFlueDataPart = (
  part: FlueConversationPart,
): part is Extract<FlueConversationPart, { type: `data-${string}` }> =>
  part.type.startsWith("data-");

const toolIdentityOf = (
  toolName: string,
  options: LiveConversationProjectionOptions,
) =>
  options.dynamicClientToolNames?.has(toolName) === true
    ? ({ type: "dynamic-tool", toolName } as const)
    : ({ type: `tool-${toolName}` } as const);

const toolPartFrom = (
  part: Extract<FlueConversationPart, { type: "dynamic-tool" }>,
  options: LiveConversationProjectionOptions,
): UiMessagePart => {
  const identity = toolIdentityOf(part.toolName, options);
  const input =
    options.clientToolNames.has(part.toolName) &&
    options.mapClientToolInput !== undefined
      ? options.mapClientToolInput({
          input: part.input,
          toolName: part.toolName,
          toolCallId: part.toolCallId,
        })
      : part.input;
  const base = {
    ...identity,
    toolCallId: part.toolCallId,
    input,
    providerExecuted: true,
  };
  switch (part.state) {
    case "output-error":
      return { ...base, state: "output-error", errorText: part.errorText };
    case "output-available":
      return {
        ...base,
        state: "output-available",
        output:
          options.mapToolOutput === undefined
            ? part.output
            : options.mapToolOutput(part.output),
      };
    case "input-available":
      return { ...base, state: "input-available" };
    default:
      return unhandledConversationPart(part);
  }
};

/** Text and reasoning keep their `streaming` state; a waiting call stays `input-available`. */
const partFrom = (
  part: FlueConversationPart,
  options: LiveConversationProjectionOptions,
): UiMessagePart => {
  if (part.type === "text" || part.type === "reasoning") {
    return { type: part.type, text: part.text, state: part.state };
  }
  if (part.type === "dynamic-tool") {
    return toolPartFrom(part, options);
  }
  if (part.type === "file") {
    return {
      type: "file",
      mediaType: part.mediaType,
      url: part.url ?? "",
      ...(part.filename === undefined ? {} : { filename: part.filename }),
    };
  }
  if (isFlueDataPart(part)) {
    return { type: part.type, data: part.data };
  }
  return unhandledConversationPart(part);
};

const liveToolPartFrom = (
  input: ParsedLiveToolInput,
  options: LiveConversationProjectionOptions,
): UiMessagePart => ({
  ...toolIdentityOf(input.toolName, options),
  toolCallId: input.toolCallId,
  state: "input-streaming",
  input: input.input,
});

const messageFrom = (
  message: FlueConversationMessage,
  options: LiveConversationProjectionOptions,
): LiveConversationMessage => ({
  id: message.id,
  role: message.role,
  purpose: message.purpose,
  display: message.display,
  ...(message.submissionId === undefined
    ? {}
    : { submissionId: message.submissionId }),
  ...(message.turnId === undefined ? {} : { turnId: message.turnId }),
  ...(message.signal === undefined
    ? {}
    : {
        signal:
          message.signal.tagName === undefined
            ? {}
            : { tagName: message.signal.tagName },
      }),
  ...(message.metadata === undefined ? {} : { metadata: message.metadata }),
  parts: message.parts.map((part) => partFrom(part, options)),
});

/** The id of the message that holds a submission's live input before the record has a response for it. */
export const liveResponseMessageId = (submissionId: string) =>
  `live-response:${submissionId}`;

/**
 * Projects an observed Flue conversation into the AI SDK's parts, keeping
 * every message it holds. Text and reasoning keep `streaming`; live tool input
 * the record does not hold yet is laid in as an `input-streaming` tool part
 * after the parts of its submission's last assistant message (Flue keeps one
 * response message for a submission's turns), or in a message of its own at
 * the end while the record has no response for that submission.
 */
export const projectLiveConversation = (
  state: Pick<
    FlueConversationState,
    "conversationId" | "messages" | "settlements"
  >,
  liveToolInputs: readonly ParsedLiveToolInput[],
  options: LiveConversationProjectionOptions,
): LiveConversation => {
  const recordedToolCallIds = new Set(
    state.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "dynamic-tool" ? [part.toolCallId] : [],
      ),
    ),
  );
  const inputsBySubmission = new Map<string, ParsedLiveToolInput[]>();
  for (const input of liveToolInputs) {
    if (recordedToolCallIds.has(input.toolCallId)) continue;
    const submissionInputs = inputsBySubmission.get(input.submissionId) ?? [];
    submissionInputs.push(input);
    inputsBySubmission.set(input.submissionId, submissionInputs);
  }
  const lastResponseIndexBySubmission = new Map<string, number>();
  state.messages.forEach((message, index) => {
    if (message.role === "assistant" && message.submissionId !== undefined) {
      lastResponseIndexBySubmission.set(message.submissionId, index);
    }
  });

  const messages = state.messages.map((message, index) => {
    const projected = messageFrom(message, options);
    const { submissionId } = message;
    if (
      submissionId === undefined ||
      lastResponseIndexBySubmission.get(submissionId) !== index
    ) {
      return projected;
    }
    const submissionInputs = inputsBySubmission.get(submissionId);
    if (submissionInputs === undefined) return projected;
    inputsBySubmission.delete(submissionId);
    return {
      ...projected,
      parts: [
        ...projected.parts,
        ...submissionInputs.map((input) => liveToolPartFrom(input, options)),
      ],
    };
  });
  for (const [submissionId, submissionInputs] of inputsBySubmission) {
    messages.push({
      id: liveResponseMessageId(submissionId),
      role: "assistant",
      purpose: "assistant",
      display: "visible",
      submissionId,
      parts: submissionInputs.map((input) => liveToolPartFrom(input, options)),
    });
  }

  return {
    conversationId: state.conversationId,
    messages,
    settlements: state.settlements.map(
      ({ submissionId, outcome, answeredBySubmissionId }) => ({
        submissionId,
        outcome,
        ...(answeredBySubmissionId === undefined
          ? {}
          : { answeredBySubmissionId }),
      }),
    ),
  };
};
