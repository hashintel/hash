import type { ModelCallScope } from "../../model-call-scope.ts";
import type {
  chronologyLogMessage,
  SubmissionChronology,
} from "../../observe-turn-chronology.ts";
import type {
  ModelOutputLimit,
  ModelStreamIdleTimeout,
} from "../../provider-admission.ts";
import type {
  ClassifiedError,
  DiagnosticStage,
} from "../../runtime-diagnostics.ts";

/** Typed against the writers' messages, so renaming either fails to compile here. */
export const chronologyMarker: typeof chronologyLogMessage =
  "[brunch] flue.submission chronology";
export const idleTimeoutMarker = `[brunch] ${"provider.timeout" satisfies DiagnosticStage}`;
export const outputLimitMarker = `[brunch] ${"provider.output-limit" satisfies DiagnosticStage}`;

type TurnChronology = SubmissionChronology["turns"][number];
type ToolCallChronology = TurnChronology["toolCalls"][number];
type RequestShape = NonNullable<TurnChronology["requestShape"]>;
type ResponseShape = NonNullable<TurnChronology["responseShape"]>;

/** A logged tool call, reduced to the fields readback reads; null where the log predates one. */
export type LoggedToolCall = {
  readonly toolCallId: string;
  readonly toolName: string | null;
  readonly firstDeltaMs: number;
  readonly lastDeltaMs: number;
  readonly deltaCount: number | null;
  readonly argumentChars: number;
  readonly maxGapMs: number | null;
  readonly lastDeltaToTerminalMs: number | null;
};

/** The model-visible context's counts and character counts. */
export type LoggedRequestShape = {
  readonly [Key in keyof RequestShape]: number | null;
};

/** The response's part counts and character counts. */
export type LoggedResponseShape = {
  readonly [Key in Exclude<keyof ResponseShape, "finishReason">]: number | null;
};

/**
 * A logged turn, reduced to the fields readback reads so nothing else in a
 * log reaches its output. Null where the log predates the field.
 */
export type LoggedTurnChronology = {
  readonly turnId: string;
  /** A log may carry purposes newer than this reader. */
  readonly purpose: string;
  readonly provider: string | null;
  readonly requestedModel: string | null;
  readonly responseModel: string | null;
  readonly startedAt: string | null;
  readonly retryOf: string | null;
  readonly timeToFirstEventMs: number | null;
  readonly durationMs: number;
  readonly terminal: string;
  readonly isError: boolean | null;
  readonly error: {
    readonly type: string;
    readonly code: string | null;
  } | null;
  readonly inputTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly cacheWriteTokens: number | null;
  readonly outputTokens: number | null;
  readonly reasoningTokens: number | null;
  readonly costEstimateUsd: number | null;
  readonly reasoningBlocks: number | null;
  readonly reasoningMs: number | null;
  readonly firstTextDeltaMs: number | null;
  readonly lastTextDeltaMs: number | null;
  readonly requestShape: LoggedRequestShape | null;
  readonly responseShape: LoggedResponseShape | null;
  readonly toolCalls: readonly LoggedToolCall[];
};

/** `provider/model` as requested; null when the turn predates both. */
export const requestedModelOf = (turn: LoggedTurnChronology): string | null =>
  turn.provider && turn.requestedModel
    ? `${turn.provider}/${turn.requestedModel}`
    : null;

/** The failure's type, and its code where that differs; null when the turn did not fail. */
export const turnErrorOf = ({
  error,
  isError,
}: LoggedTurnChronology): string | null => {
  if (!error) return isError ? "failed" : null;
  return error.code !== null && error.code !== error.type
    ? `${error.type} ${error.code}`
    : error.type;
};

/** A chronology as read back from a log, which may predate later turn fields. */
export type LoggedSubmissionChronology = Omit<
  SubmissionChronology,
  "outcome" | "turns"
> & {
  /** A log may carry outcomes newer than this reader. */
  readonly outcome: string;
  readonly turns: readonly LoggedTurnChronology[];
  /** When the line was logged: the logger's timestamp, or the log store's. */
  readonly timestamp?: string;
};

/** A `provider.timeout` line; any field a log store dropped is null. */
export type LoggedIdleTimeout = {
  readonly timestamp: string | null;
  readonly submissionId: string | null;
  readonly turnId: string | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly phase: string | null;
  readonly idleMs: number | null;
  readonly lastEventType: string | null;
  readonly acknowledged: boolean | null;
  readonly retryClaimed: boolean | null;
};

/** A `provider.output-limit` line; any field a log store dropped is null. */
export type LoggedOutputLimit = {
  readonly timestamp: string | null;
  readonly submissionId: string | null;
  readonly turnId: string | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly outputTokens: number | null;
};

/** One model call's span, reduced to metadata. */
export type ModelCallSpan = {
  readonly traceId: string;
  readonly turnId: string | null;
  readonly provider: string | null;
  readonly requestedModel: string | null;
  readonly startedAt: string;
  readonly durationMs: number;
  readonly failed: boolean;
  readonly errorType: string | null;
  readonly finishReasons: readonly string[];
  /** HTTP requests beneath the call in start order; more than one means the client retried. */
  readonly httpRequests: readonly {
    readonly statusCode: number | null;
    readonly durationMs: number;
  }[];
};

/** One tool call's execute_tool span, reduced to metadata. */
export type ToolCallSpan = {
  readonly traceId: string;
  readonly turnId: string | null;
  readonly toolName: string | null;
  readonly toolCallId: string | null;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly durationMs: number;
  readonly failed: boolean;
};

/** Records read from one source, with what the read could not cover. */
export type ReadResult<Item> = {
  readonly records: readonly Item[];
  /** Lines that could not be read. */
  readonly skipped: number;
  /** The source returned its limit, so older records in the window are missing. */
  readonly truncated: boolean;
};

/** A submission's spans, read from the traces found for it, with what the read could not cover. */
export type SubmissionSpans = Omit<ReadResult<never>, "records"> & {
  readonly modelCalls: readonly ModelCallSpan[];
  readonly toolCalls: readonly ToolCallSpan[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stringOrNull = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

/** Log stores keep structured fields as strings; JSON lines keep their types. */
const numberOrNull = (value: unknown): number | null => {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
};

const booleanOrNull = (value: unknown): boolean | null =>
  value === true || value === "true"
    ? true
    : value === false || value === "false"
      ? false
      : null;

const parsedJson = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

/** Every value converted, or undefined when any one does not convert. */
const allOf = <Item>(
  values: readonly unknown[],
  convert: (value: unknown) => Item | undefined,
): Item[] | undefined => {
  const items: Item[] = [];
  for (const value of values) {
    const item = convert(value);
    if (item === undefined) return undefined;
    items.push(item);
  }
  return items;
};

const toToolCall = (value: unknown): LoggedToolCall | undefined => {
  if (!isRecord(value) || typeof value.toolCallId !== "string")
    return undefined;
  const firstDeltaMs = numberOrNull(value.firstDeltaMs);
  const lastDeltaMs = numberOrNull(value.lastDeltaMs);
  const argumentChars = numberOrNull(value.argumentChars);
  if (firstDeltaMs === null || lastDeltaMs === null || argumentChars === null)
    return undefined;
  return {
    toolCallId: value.toolCallId,
    toolName: stringOrNull(value.toolName),
    firstDeltaMs,
    lastDeltaMs,
    deltaCount: numberOrNull(value.deltaCount),
    argumentChars,
    maxGapMs: numberOrNull(value.maxGapMs),
    lastDeltaToTerminalMs: numberOrNull(value.lastDeltaToTerminalMs),
  } satisfies Record<keyof ToolCallChronology, unknown>;
};

const toRequestShape = (value: unknown): LoggedRequestShape | null =>
  isRecord(value)
    ? ({
        messages: numberOrNull(value.messages),
        userMessages: numberOrNull(value.userMessages),
        toolResults: numberOrNull(value.toolResults),
        firstUserTextChars: numberOrNull(value.firstUserTextChars),
      } satisfies Record<keyof RequestShape, unknown>)
    : null;

const toResponseShape = (value: unknown): LoggedResponseShape | null =>
  isRecord(value)
    ? ({
        textParts: numberOrNull(value.textParts),
        textChars: numberOrNull(value.textChars),
        thinkingParts: numberOrNull(value.thinkingParts),
        thinkingChars: numberOrNull(value.thinkingChars),
        toolCallParts: numberOrNull(value.toolCallParts),
      } satisfies Partial<Record<keyof ResponseShape, unknown>>)
    : null;

const toTurnError = (value: unknown): LoggedTurnChronology["error"] =>
  isRecord(value) && typeof value.type === "string"
    ? ({
        type: value.type,
        code: stringOrNull(value.code),
      } satisfies Partial<Record<keyof ClassifiedError, unknown>>)
    : null;

/** A logged turn's fields that readback reads, or undefined when one it relies on is missing. */
const toTurn = (value: unknown): LoggedTurnChronology | undefined => {
  if (!isRecord(value)) return undefined;
  const { turnId, purpose, terminal } = value;
  const durationMs = numberOrNull(value.durationMs);
  const toolCalls = Array.isArray(value.toolCalls)
    ? allOf(value.toolCalls, toToolCall)
    : undefined;
  if (
    typeof turnId !== "string" ||
    typeof purpose !== "string" ||
    typeof terminal !== "string" ||
    durationMs === null ||
    toolCalls === undefined
  )
    return undefined;
  return {
    turnId,
    purpose,
    provider: stringOrNull(value.provider),
    requestedModel: stringOrNull(value.requestedModel),
    responseModel: stringOrNull(value.responseModel),
    startedAt: stringOrNull(value.startedAt),
    retryOf: stringOrNull(value.retryOf),
    timeToFirstEventMs: numberOrNull(value.timeToFirstEventMs),
    durationMs,
    terminal,
    isError: booleanOrNull(value.isError),
    error: toTurnError(value.error),
    inputTokens: numberOrNull(value.inputTokens),
    cacheReadTokens: numberOrNull(value.cacheReadTokens),
    cacheWriteTokens: numberOrNull(value.cacheWriteTokens),
    outputTokens: numberOrNull(value.outputTokens),
    reasoningTokens: numberOrNull(value.reasoningTokens),
    costEstimateUsd: numberOrNull(value.costEstimateUsd),
    reasoningBlocks: numberOrNull(value.reasoningBlocks),
    reasoningMs: numberOrNull(value.reasoningMs),
    firstTextDeltaMs: numberOrNull(value.firstTextDeltaMs),
    lastTextDeltaMs: numberOrNull(value.lastTextDeltaMs),
    requestShape: toRequestShape(value.requestShape),
    responseShape: toResponseShape(value.responseShape),
    toolCalls,
  } satisfies Record<keyof TurnChronology, unknown>;
};

/** A chronology line's fields, or undefined when they are not a chronology. */
export const toChronology = (
  fields: Readonly<Record<string, unknown>>,
  timestamp: string | null,
): LoggedSubmissionChronology | undefined => {
  const { submissionId, outcome } = fields;
  const logged =
    typeof fields.turns === "string" ? parsedJson(fields.turns) : fields.turns;
  const turns = Array.isArray(logged) ? allOf(logged, toTurn) : undefined;
  if (
    typeof submissionId !== "string" ||
    typeof outcome !== "string" ||
    turns === undefined
  )
    return undefined;
  const loggedAt = stringOrNull(fields.timestamp) ?? timestamp;
  return {
    submissionId,
    outcome,
    turns,
    ...(loggedAt === null ? {} : { timestamp: loggedAt }),
  };
};

export const toIdleTimeout = (
  fields: Readonly<Record<string, unknown>>,
  timestamp: string | null,
): LoggedIdleTimeout =>
  ({
    timestamp: stringOrNull(fields.timestamp) ?? timestamp,
    submissionId: stringOrNull(fields.submissionId),
    turnId: stringOrNull(fields.turnId),
    provider: stringOrNull(fields.provider),
    model: stringOrNull(fields.model),
    phase: stringOrNull(fields.phase),
    idleMs: numberOrNull(fields.idleMs),
    lastEventType: stringOrNull(fields.lastEventType),
    acknowledged: booleanOrNull(fields.acknowledged),
    retryClaimed: booleanOrNull(fields.retryClaimed),
  }) satisfies Record<
    keyof ModelStreamIdleTimeout | keyof ModelCallScope | "timestamp",
    unknown
  >;

export const toOutputLimit = (
  fields: Readonly<Record<string, unknown>>,
  timestamp: string | null,
): LoggedOutputLimit =>
  ({
    timestamp: stringOrNull(fields.timestamp) ?? timestamp,
    submissionId: stringOrNull(fields.submissionId),
    turnId: stringOrNull(fields.turnId),
    provider: stringOrNull(fields.provider),
    model: stringOrNull(fields.model),
    outputTokens: numberOrNull(fields.outputTokens),
  }) satisfies Record<
    keyof ModelOutputLimit | keyof ModelCallScope | "timestamp",
    unknown
  >;
