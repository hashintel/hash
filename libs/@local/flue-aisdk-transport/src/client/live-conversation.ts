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

/** A projected message with live input laid in, and the input it was laid from. */
type WithLiveInput = {
  readonly inputs: readonly ParsedLiveToolInput[];
  readonly message: LiveConversationMessage;
};

/** What a projection keeps from one call to the next, per projection options. */
type ProjectionCache = {
  /** Each Flue message's projection, without live input. */
  readonly messages: WeakMap<FlueConversationMessage, LiveConversationMessage>;
  /** Each Flue message's projection with the live input last laid after it. */
  readonly withLiveInput: WeakMap<FlueConversationMessage, WithLiveInput>;
  /** Each submission's own live-input message, from the last projection. */
  liveResponses: ReadonlyMap<string, WithLiveInput>;
};

const projectionCaches = new WeakMap<
  LiveConversationProjectionOptions,
  ProjectionCache
>();

const projectionCacheFor = (options: LiveConversationProjectionOptions) => {
  const existing = projectionCaches.get(options);
  if (existing !== undefined) return existing;
  const cache: ProjectionCache = {
    messages: new WeakMap(),
    withLiveInput: new WeakMap(),
    liveResponses: new Map(),
  };
  projectionCaches.set(options, cache);
  return cache;
};

/** Whether two lists of live input lay in the same parts. */
const sameLiveInputs = (
  left: readonly ParsedLiveToolInput[],
  right: readonly ParsedLiveToolInput[],
) =>
  left.length === right.length &&
  left.every((input, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      input.toolCallId === other.toolCallId &&
      input.toolName === other.toolName &&
      input.inputText === other.inputText &&
      Object.is(input.input, other.input)
    );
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
 *
 * A message keeps its projected object while its Flue message keeps its
 * object (Flue's observed state replaces only a message that changed) and
 * the live input laid after it is unchanged, so a view can compare messages
 * by reference. The cache is held per `options` object: pass the same one
 * on every call, and leave it unchanged.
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

  const cache = projectionCacheFor(options);
  const projectedOf = (message: FlueConversationMessage) => {
    const cached = cache.messages.get(message);
    if (cached !== undefined) return cached;
    const projected = messageFrom(message, options);
    cache.messages.set(message, projected);
    return projected;
  };

  const messages = state.messages.map((message, index) => {
    const projected = projectedOf(message);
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
    const cached = cache.withLiveInput.get(message);
    if (
      cached !== undefined &&
      sameLiveInputs(cached.inputs, submissionInputs)
    ) {
      return cached.message;
    }
    const withInput: LiveConversationMessage = {
      ...projected,
      parts: [
        ...projected.parts,
        ...submissionInputs.map((input) => liveToolPartFrom(input, options)),
      ],
    };
    cache.withLiveInput.set(message, {
      inputs: submissionInputs,
      message: withInput,
    });
    return withInput;
  });
  const liveResponses = new Map<string, WithLiveInput>();
  for (const [submissionId, submissionInputs] of inputsBySubmission) {
    const cached = cache.liveResponses.get(submissionId);
    const liveResponse =
      cached !== undefined && sameLiveInputs(cached.inputs, submissionInputs)
        ? cached
        : {
            inputs: submissionInputs,
            message: {
              id: liveResponseMessageId(submissionId),
              role: "assistant" as const,
              purpose: "assistant" as const,
              display: "visible" as const,
              submissionId,
              parts: submissionInputs.map((input) =>
                liveToolPartFrom(input, options),
              ),
            },
          };
    liveResponses.set(submissionId, liveResponse);
    messages.push(liveResponse.message);
  }
  cache.liveResponses = liveResponses;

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
