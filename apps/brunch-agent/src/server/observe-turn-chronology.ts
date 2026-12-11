/**
 * Per-submission chronology of model requests: time in reasoning blocks, reply
 * text and argument streaming, tokens and the catalogue cost of each step. One
 * structured log line per settled submission tells a provider stall (no
 * observed progress) from reasoning or slow generation.
 *
 * Content policy: ids, counts, durations, turn start times, provider and model
 * ids, and error classifications only — never argument text or error messages.
 */

import { classifyError, type ClassifiedError } from "./runtime-diagnostics.ts";

import type {
  FlueEventContext,
  FlueObservation,
  FlueObservationSubscriber,
  LlmTurnPurpose,
} from "@flue/runtime";

type ToolCallChronology = {
  readonly toolCallId: string;
  readonly toolName: string;
  /** Milliseconds from the turn's start to the first/last argument delta. */
  readonly firstDeltaMs: number;
  readonly lastDeltaMs: number;
  readonly deltaCount: number;
  readonly argumentChars: number;
  readonly maxGapMs: number;
  /** Silence after the last delta until the turn ended or the submission settled. */
  readonly lastDeltaToTerminalMs: number;
};

type RequestShape = {
  readonly messages: number;
  readonly userMessages: number;
  readonly toolResults: number;
  readonly firstUserTextChars: number | null;
};

type ResponseShape = {
  readonly finishReason: string | null;
  readonly textParts: number;
  readonly textChars: number;
  readonly thinkingParts: number;
  readonly thinkingChars: number;
  readonly toolCallParts: number;
};

type TurnChronology = {
  readonly turnId: string;
  readonly purpose: LlmTurnPurpose;
  /** Provider and model from `turn_request`; null when no request was observed. */
  readonly provider: string | null;
  readonly requestedModel: string | null;
  /** The model the provider reported serving, when it reported one. */
  readonly responseModel: string | null;
  /** ISO-8601 time of `turn_start`, the origin of this turn's millisecond offsets. */
  readonly startedAt: string;
  /**
   * The failed agent turn this agent turn re-attempts: Flue continues a
   * submission past a failed turn only to retry it.
   */
  readonly retryOf: string | null;
  /**
   * Milliseconds from `turn_start` to the first model event; null when none
   * arrived. Not the HTTP response: most of Pi's providers emit their start
   * event when the response arrives, but Bedrock's waits for the first stream
   * event, and a request that fails before streaming has its first event only
   * when the failure settles it. The model-call span's HTTP requests time the
   * response itself.
   */
  readonly timeToFirstEventMs: number | null;
  /** Milliseconds from `turn_start` to `turn`, or to settlement when no `turn` arrived. */
  readonly durationMs: number;
  readonly terminal: "turn" | "settlement";
  readonly isError: boolean | null;
  /** Type, code and name of a failed turn's error; never its message. */
  readonly error: ClassifiedError | null;
  readonly inputTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly cacheWriteTokens: number | null;
  readonly outputTokens: number | null;
  /** Reasoning tokens within `outputTokens`; null when the provider reports no count. */
  readonly reasoningTokens: number | null;
  /** Pi's catalogue estimate for the step (USD for built-in models), not an invoiced amount. */
  readonly costEstimateUsd: number | null;
  /** Reasoning blocks in the step and their time, measured by {@link reasoningMsWithin}. */
  readonly reasoningBlocks: number;
  readonly reasoningMs: number;
  /** Milliseconds from `turn_start` to the reply text's first and last delta; null without text. */
  readonly firstTextDeltaMs: number | null;
  readonly lastTextDeltaMs: number | null;
  /** Model-visible context and normalized output, without their contents. */
  readonly requestShape: RequestShape | null;
  readonly responseShape: ResponseShape | null;
  readonly toolCalls: readonly ToolCallChronology[];
};

/** The message a submission's chronology is logged under; telemetry readback finds it by this. */
export const chronologyLogMessage = "[brunch] flue.submission chronology";

export type SubmissionChronology = {
  readonly submissionId: string;
  readonly outcome: Extract<
    FlueObservation,
    { type: "submission_settled" }
  >["outcome"];
  readonly turns: readonly TurnChronology[];
};

/** A reasoning block's start and, once it completed, its end. */
type ReasoningBlock = {
  readonly startedAt: number;
  readonly completedAt: number | null;
};

/**
 * Time inside reasoning blocks between `from` and `until`, both within one
 * step. A block that never completed counts as running until the step ended,
 * so inside any window that ends by then it runs to `until`. Every report of
 * reasoning time measures through this one rule: the server's chronology line,
 * and the run packet's whole-step and before-output figures. A step's blocks
 * are sequential, so the sum never exceeds the window.
 */
export const reasoningMsWithin = (
  blocks: readonly ReasoningBlock[],
  from: number,
  until: number,
): number =>
  Math.min(
    until - from,
    blocks.reduce(
      (total, block) =>
        total +
        Math.max(
          0,
          Math.min(until, block.completedAt ?? until) -
            Math.max(from, block.startedAt),
        ),
      0,
    ),
  );

type ToolCallState = {
  toolCallId: string;
  toolName: string;
  firstDeltaAt: number;
  lastDeltaAt: number;
  deltaCount: number;
  argumentChars: number;
  maxGapMs: number;
};

type TurnState = {
  turnId: string;
  purpose: LlmTurnPurpose;
  provider: string | null;
  requestedModel: string | null;
  responseModel: string | null;
  startedAt: number;
  retryOf: string | null;
  firstEventAt: number | null;
  endedAt: number | null;
  isError: boolean | null;
  error: ClassifiedError | null;
  inputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  costEstimateUsd: number | null;
  /** Reasoning blocks in start order, with the content index that ends each. */
  reasoningBlocks: {
    contentIndex: number | undefined;
    startedAt: number;
    completedAt: number | null;
  }[];
  firstTextAt: number | null;
  lastTextAt: number | null;
  requestShape: RequestShape | null;
  responseShape: ResponseShape | null;
  toolCalls: Map<string, ToolCallState>;
};

const eventTime = (event: FlueObservation): number =>
  Date.parse(event.timestamp);

const submissionOf = (
  event: FlueObservation,
  context: FlueEventContext,
  agentName: string,
): string | undefined =>
  (event.agentName ?? context.agentName) === agentName
    ? event.submissionId
    : undefined;

const finishTurn = (turn: TurnState, terminalAt: number): TurnChronology => {
  const endedAt = turn.endedAt ?? terminalAt;
  const offset = (time: number | null) =>
    time === null ? null : time - turn.startedAt;
  return {
    turnId: turn.turnId,
    purpose: turn.purpose,
    provider: turn.provider,
    requestedModel: turn.requestedModel,
    responseModel: turn.responseModel,
    startedAt: new Date(turn.startedAt).toISOString(),
    retryOf: turn.retryOf,
    timeToFirstEventMs:
      turn.firstEventAt === null ? null : turn.firstEventAt - turn.startedAt,
    durationMs: endedAt - turn.startedAt,
    terminal: turn.endedAt === null ? "settlement" : "turn",
    isError: turn.isError,
    error: turn.error,
    inputTokens: turn.inputTokens,
    cacheReadTokens: turn.cacheReadTokens,
    cacheWriteTokens: turn.cacheWriteTokens,
    outputTokens: turn.outputTokens,
    reasoningTokens: turn.reasoningTokens,
    costEstimateUsd: turn.costEstimateUsd,
    reasoningBlocks: turn.reasoningBlocks.length,
    reasoningMs: reasoningMsWithin(
      turn.reasoningBlocks,
      turn.startedAt,
      endedAt,
    ),
    firstTextDeltaMs: offset(turn.firstTextAt),
    lastTextDeltaMs: offset(turn.lastTextAt),
    requestShape: turn.requestShape,
    responseShape: turn.responseShape,
    toolCalls: [...turn.toolCalls.values()].map((call) => ({
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      firstDeltaMs: call.firstDeltaAt - turn.startedAt,
      lastDeltaMs: call.lastDeltaAt - turn.startedAt,
      deltaCount: call.deltaCount,
      argumentChars: call.argumentChars,
      maxGapMs: call.maxGapMs,
      lastDeltaToTerminalMs: endedAt - call.lastDeltaAt,
    })),
  };
};

export const createTurnChronologyObserver = (
  agentName: string,
  sink: (chronology: SubmissionChronology) => void,
): {
  readonly dispose: () => void;
  readonly observe: FlueObservationSubscriber;
} => {
  const submissions = new Map<string, Map<string, TurnState>>();

  /** Only `turn_start` opens a submission's state; a late event finds nothing and leaves nothing. */
  const turnOf = (
    submissionId: string,
    turnId: string | undefined,
  ): TurnState | undefined =>
    turnId === undefined
      ? undefined
      : submissions.get(submissionId)?.get(turnId);

  const markFirstEvent = (
    submissionId: string,
    turnId: string | undefined,
    at: number,
  ): TurnState | undefined => {
    const turn = turnOf(submissionId, turnId);
    if (turn && turn.firstEventAt === null) turn.firstEventAt = at;
    return turn;
  };

  return {
    dispose: () => submissions.clear(),
    observe: (event, context) => {
      const submissionId = submissionOf(event, context, agentName);
      if (submissionId === undefined) return;
      const at = eventTime(event);

      switch (event.type) {
        case "turn_start": {
          const turns =
            submissions.get(submissionId) ?? new Map<string, TurnState>();
          submissions.set(submissionId, turns);
          if (!turns.has(event.turnId)) {
            const previousAgentTurn =
              event.purpose === "agent"
                ? [...turns.values()].findLast(
                    (turn) => turn.purpose === "agent",
                  )
                : undefined;
            turns.set(event.turnId, {
              turnId: event.turnId,
              purpose: event.purpose,
              provider: null,
              requestedModel: null,
              responseModel: null,
              startedAt: at,
              retryOf:
                previousAgentTurn?.isError === true
                  ? previousAgentTurn.turnId
                  : null,
              firstEventAt: null,
              endedAt: null,
              isError: null,
              error: null,
              inputTokens: null,
              cacheReadTokens: null,
              cacheWriteTokens: null,
              outputTokens: null,
              reasoningTokens: null,
              costEstimateUsd: null,
              reasoningBlocks: [],
              firstTextAt: null,
              lastTextAt: null,
              requestShape: null,
              responseShape: null,
              toolCalls: new Map(),
            });
          }
          return;
        }
        case "turn_request": {
          const turn = turnOf(submissionId, event.turnId);
          if (!turn) return;
          turn.provider = event.request.providerId;
          turn.requestedModel = event.request.requestedModel;
          const messages = event.request.input.messages;
          const firstUser = messages.find((message) => message.role === "user");
          turn.requestShape = {
            messages: messages.length,
            userMessages: messages.filter((message) => message.role === "user")
              .length,
            toolResults: messages.filter(
              (message) => message.role === "toolResult",
            ).length,
            firstUserTextChars:
              firstUser === undefined
                ? null
                : typeof firstUser.content === "string"
                  ? firstUser.content.length
                  : firstUser.content.reduce(
                      (chars, part) =>
                        chars + (part.type === "text" ? part.text.length : 0),
                      0,
                    ),
          };
          return;
        }
        case "message_start":
          markFirstEvent(submissionId, event.turnId, at);
          return;
        case "thinking_start": {
          const turn = markFirstEvent(submissionId, event.turnId, at);
          turn?.reasoningBlocks.push({
            contentIndex: event.contentIndex,
            startedAt: at,
            completedAt: null,
          });
          return;
        }
        case "thinking_end": {
          const turn = markFirstEvent(submissionId, event.turnId, at);
          const block = turn?.reasoningBlocks.findLast(
            (candidate) =>
              candidate.contentIndex === event.contentIndex &&
              candidate.completedAt === null,
          );
          if (block) block.completedAt = at;
          return;
        }
        case "text_delta": {
          const turn = markFirstEvent(submissionId, event.turnId, at);
          if (!turn) return;
          turn.firstTextAt ??= at;
          turn.lastTextAt = at;
          return;
        }
        case "toolcall_delta": {
          const turn = markFirstEvent(submissionId, event.turnId, at);
          if (!turn) return;
          const chars = event.argumentTextDelta.length;
          const call = turn.toolCalls.get(event.toolCallId);
          if (!call) {
            turn.toolCalls.set(event.toolCallId, {
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              firstDeltaAt: at,
              lastDeltaAt: at,
              deltaCount: 1,
              argumentChars: chars,
              maxGapMs: 0,
            });
            return;
          }
          call.maxGapMs = Math.max(call.maxGapMs, at - call.lastDeltaAt);
          call.lastDeltaAt = at;
          call.deltaCount += 1;
          call.argumentChars += chars;
          return;
        }
        case "turn": {
          const turn = turnOf(submissionId, event.turnId);
          if (!turn) return;
          turn.endedAt = at;
          turn.isError = event.isError;
          turn.responseModel = event.response.responseModel ?? null;
          const cause = event.response.error ?? event.errorInfo;
          turn.error =
            event.isError && cause !== undefined
              ? classifyError(cause, false)
              : null;
          const content = event.response.output?.content ?? [];
          turn.responseShape = {
            finishReason: event.response.finishReason ?? null,
            textParts: content.filter((part) => part.type === "text").length,
            textChars: content.reduce(
              (chars, part) =>
                chars + (part.type === "text" ? part.text.length : 0),
              0,
            ),
            thinkingParts: content.filter((part) => part.type === "thinking")
              .length,
            thinkingChars: content.reduce(
              (chars, part) =>
                chars + (part.type === "thinking" ? part.thinking.length : 0),
              0,
            ),
            toolCallParts: content.filter((part) => part.type === "toolCall")
              .length,
          };
          const usage = event.response.usage;
          if (usage) {
            turn.inputTokens = usage.input;
            turn.cacheReadTokens = usage.cacheRead;
            turn.cacheWriteTokens = usage.cacheWrite;
            turn.outputTokens = usage.output;
            turn.costEstimateUsd = usage.cost.total;
          }
          return;
        }
        // Flue's `turn` usage drops Pi's reasoning count; the message it
        // settles from still carries it.
        case "message_end": {
          if (event.message.role !== "assistant") return;
          const turn = turnOf(submissionId, event.turnId);
          if (turn)
            turn.reasoningTokens = event.message.usage.reasoning ?? null;
          return;
        }
        case "submission_settled": {
          const turns = submissions.get(submissionId);
          submissions.delete(submissionId);
          sink({
            submissionId,
            outcome: event.outcome,
            turns: [...(turns?.values() ?? [])]
              .toSorted((left, right) => left.startedAt - right.startedAt)
              .map((turn) => finishTurn(turn, at)),
          });
          return;
        }
        default:
          return;
      }
    },
  };
};
