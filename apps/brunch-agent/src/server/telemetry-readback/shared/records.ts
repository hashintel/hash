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

/** A logged tool call, reduced to the fields readback reads. */
export type LoggedToolCall = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly firstDeltaMs: number;
  readonly lastDeltaMs: number;
  readonly argumentChars: number;
};

/**
 * The per-step timing and cost fields a chronology line has carried since it
 * began recording reasoning blocks. A null inside means the step had none, or
 * the provider reported no number; it never means the line is older.
 */
export type LoggedStepTiming = {
  readonly reasoningBlocks: number;
  readonly reasoningMs: number;
  readonly firstTextDeltaMs: number | null;
  readonly lastTextDeltaMs: number | null;
  readonly cacheWriteTokens: number | null;
  readonly reasoningTokens: number | null;
  readonly costEstimateUsd: number | null;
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
  readonly outputTokens: number | null;
  /** Null when the line predates these fields. */
  readonly stepTiming: LoggedStepTiming | null;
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
  readonly startedAt: string;
  readonly endedAt: string;
  readonly durationMs: number;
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
  if (
    !isRecord(value) ||
    typeof value.toolCallId !== "string" ||
    typeof value.toolName !== "string"
  )
    return undefined;
  const firstDeltaMs = numberOrNull(value.firstDeltaMs);
  const lastDeltaMs = numberOrNull(value.lastDeltaMs);
  const argumentChars = numberOrNull(value.argumentChars);
  if (firstDeltaMs === null || lastDeltaMs === null || argumentChars === null)
    return undefined;
  return {
    toolCallId: value.toolCallId,
    toolName: value.toolName,
    firstDeltaMs,
    lastDeltaMs,
    argumentChars,
  } satisfies Partial<Record<keyof ToolCallChronology, unknown>>;
};

const toTurnError = (value: unknown): LoggedTurnChronology["error"] =>
  isRecord(value) && typeof value.type === "string"
    ? ({
        type: value.type,
        code: stringOrNull(value.code),
      } satisfies Partial<Record<keyof ClassifiedError, unknown>>)
    : null;

/**
 * A line records step timing when it carries the reasoning block count and
 * time, which the observer writes on every step since it began recording them.
 */
const toStepTiming = (
  value: Readonly<Record<string, unknown>>,
): LoggedStepTiming | null => {
  const reasoningBlocks = numberOrNull(value.reasoningBlocks);
  const reasoningMs = numberOrNull(value.reasoningMs);
  if (reasoningBlocks === null || reasoningMs === null) return null;
  return {
    reasoningBlocks,
    reasoningMs,
    firstTextDeltaMs: numberOrNull(value.firstTextDeltaMs),
    lastTextDeltaMs: numberOrNull(value.lastTextDeltaMs),
    cacheWriteTokens: numberOrNull(value.cacheWriteTokens),
    reasoningTokens: numberOrNull(value.reasoningTokens),
    costEstimateUsd: numberOrNull(value.costEstimateUsd),
  } satisfies Partial<Record<keyof TurnChronology, unknown>>;
};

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
  const fields = {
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
    outputTokens: numberOrNull(value.outputTokens),
    toolCalls,
  } satisfies Partial<Record<keyof TurnChronology, unknown>>;
  return { ...fields, stepTiming: toStepTiming(value) };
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
