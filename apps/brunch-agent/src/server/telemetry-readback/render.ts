import {
  requestedModelOf,
  turnErrorOf,
  type LoggedIdleTimeout,
  type LoggedOutputLimit,
  type LoggedSubmissionChronology,
  type LoggedTurnChronology,
  type SubmissionSpans,
  type ToolCallSpan,
} from "./shared/records.ts";

export const seconds = (ms: number | null | undefined): string =>
  ms === null || ms === undefined
    ? "–"
    : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;

/** Milliseconds below a second, seconds above. */
const duration = (ms: number): string => (ms < 1000 ? `${ms} ms` : seconds(ms));

/** A time within a step, to a tenth of a second however late in it. */
const offset = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

export const table = (
  header: readonly string[],
  rows: readonly (readonly string[])[],
): string =>
  [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");

const modelOf = (turn: LoggedTurnChronology): string =>
  requestedModelOf(turn) ?? "–";

const turnIdsOf = (
  chronology: LoggedSubmissionChronology | null,
): ReadonlySet<string> =>
  new Set(chronology?.turns.map((turn) => turn.turnId) ?? []);

/** A line that names its submission, its turn, or both. */
type TurnNote = {
  readonly submissionId: string | null;
  readonly turnId: string | null;
};

/** The lines logged under a submission or during one of its turns. */
export const notesOf = <Note extends TurnNote>(
  submissionId: string,
  chronology: LoggedSubmissionChronology | null,
  notes: readonly Note[],
): Note[] => {
  const turnIds = turnIdsOf(chronology);
  return notes.filter(
    (note) =>
      note.submissionId === submissionId ||
      (note.turnId !== null && turnIds.has(note.turnId)),
  );
};

const timeoutOutcome = (timeout: LoggedIdleTimeout): string =>
  timeout.acknowledged === false
    ? "cancellation not acknowledged"
    : timeout.retryClaimed === null
      ? "retry not logged"
      : timeout.retryClaimed
        ? "retry claimed"
        : "no retry";

/** A timeout beside the call it interrupted. */
const timeoutCell = (timeout: LoggedIdleTimeout): string =>
  `${timeout.phase ?? "?"} idle ${seconds(timeout.idleMs)}, ${timeoutOutcome(timeout)}`;

/** A timeout on its own line, naming its call. */
const timeoutText = (timeout: LoggedIdleTimeout): string =>
  [
    timeout.timestamp ?? "–",
    timeout.turnId ?? "(no turn id)",
    `${timeout.provider ?? "?"}/${timeout.model ?? "?"}:`,
    `${timeout.phase ?? "?"} idle for ${seconds(timeout.idleMs)}, last event ${timeout.lastEventType ?? "none"};`,
    timeoutOutcome(timeout),
  ].join(" ");

/** An output-limit stop beside the call it ended. */
const outputLimitCell = (limit: LoggedOutputLimit): string =>
  `output limit at ${limit.outputTokens ?? "?"} tokens`;

/** An output-limit stop on its own line, naming its call. */
const outputLimitText = (limit: LoggedOutputLimit): string =>
  [
    limit.timestamp ?? "–",
    limit.turnId ?? "(no turn id)",
    `${limit.provider ?? "?"}/${limit.model ?? "?"}:`,
    outputLimitCell(limit),
  ].join(" ");

export type SubmissionSummary = {
  readonly submissionId: string;
  readonly outcome: string;
  readonly loggedAt: string | null;
  readonly calls: number;
  readonly models: readonly string[];
  readonly maxTimeToFirstEventMs: number | null;
  readonly retries: number;
  readonly failed: number;
  readonly idleTimeouts: number;
  readonly outputLimits: number;
};

export const summarizeSubmission = (
  chronology: LoggedSubmissionChronology,
  idleTimeouts: readonly LoggedIdleTimeout[],
  outputLimits: readonly LoggedOutputLimit[],
): SubmissionSummary => {
  const firstEvents = chronology.turns.flatMap((turn) =>
    turn.timeToFirstEventMs === null ? [] : [turn.timeToFirstEventMs],
  );
  return {
    submissionId: chronology.submissionId,
    outcome: chronology.outcome,
    loggedAt: chronology.timestamp ?? null,
    calls: chronology.turns.length,
    models: [...new Set(chronology.turns.map(modelOf))],
    maxTimeToFirstEventMs:
      firstEvents.length === 0 ? null : Math.max(...firstEvents),
    retries: chronology.turns.filter((turn) => turn.retryOf).length,
    failed: chronology.turns.filter((turn) => turn.isError).length,
    idleTimeouts: notesOf(chronology.submissionId, chronology, idleTimeouts)
      .length,
    outputLimits: notesOf(chronology.submissionId, chronology, outputLimits)
      .length,
  };
};

export const renderSubmissionList = (
  summaries: readonly SubmissionSummary[],
): string =>
  summaries.length === 0
    ? "No settled submissions in this window."
    : table(
        [
          "Logged",
          "Submission",
          "Outcome",
          "Calls",
          "Models",
          "Slowest HTTP response",
          "Retries",
          "Failed",
          "Idle timeouts",
          "Output limits",
        ],
        summaries.map((summary) => [
          summary.loggedAt ?? "–",
          summary.submissionId,
          summary.outcome,
          String(summary.calls),
          summary.models.join(", "),
          seconds(summary.maxTimeToFirstEventMs),
          String(summary.retries),
          String(summary.failed),
          String(summary.idleTimeouts),
          String(summary.outputLimits),
        ]),
      );

export type SubmissionDetail = {
  readonly submissionId: string;
  /** Where the chronology was looked for, as a phrase: `in the last 24h`, `in server.log`. */
  readonly searched: string;
  /** Absent when the submission has not settled, or its line was not kept. */
  readonly chronology: LoggedSubmissionChronology | null;
  readonly idleTimeouts: readonly LoggedIdleTimeout[];
  readonly outputLimits: readonly LoggedOutputLimit[];
  /** Null when no trace source was read. */
  readonly spans: Pick<SubmissionSpans, "modelCalls" | "toolCalls"> | null;
};

/** Whether the line carries the per-step timing fields, so a missing value means none rather than unknown. */
const hasStepTiming = (turn: LoggedTurnChronology): boolean =>
  turn.reasoningMs !== null;

const reasoningCell = (turn: LoggedTurnChronology): string =>
  turn.reasoningMs === null || turn.reasoningBlocks === null
    ? "–"
    : turn.reasoningBlocks === 0
      ? "none"
      : `${seconds(turn.reasoningMs)} in ${plural(turn.reasoningBlocks, "block")}`;

/** From the step's start to the reply text's first and last delta. */
const replyTextCell = (turn: LoggedTurnChronology): string =>
  turn.firstTextDeltaMs === null || turn.lastTextDeltaMs === null
    ? hasStepTiming(turn)
      ? "none"
      : "–"
    : `${offset(turn.firstTextDeltaMs)} to ${offset(turn.lastTextDeltaMs)}`;

/** From the step's start to the first and last argument delta of any of its tool calls. */
const toolArgumentsCell = (turn: LoggedTurnChronology): string =>
  turn.toolCalls.length === 0
    ? "none"
    : `${offset(Math.min(...turn.toolCalls.map((call) => call.firstDeltaMs)))} to ${offset(
        Math.max(...turn.toolCalls.map((call) => call.lastDeltaMs)),
      )}, ${plural(turn.toolCalls.length, "call")}`;

const count = (value: number | null): string =>
  value === null ? "–" : String(value);

const tokensInCell = (turn: LoggedTurnChronology): string =>
  `${count(turn.inputTokens)} + ${count(turn.cacheReadTokens)} cache read + ${count(turn.cacheWriteTokens)} cache write`;

const tokensOutCell = (turn: LoggedTurnChronology): string =>
  turn.reasoningTokens === null
    ? count(turn.outputTokens)
    : `${count(turn.outputTokens)} (${turn.reasoningTokens} reasoning)`;

const costCell = (turn: LoggedTurnChronology): string =>
  turn.costEstimateUsd === null ? "–" : `$${turn.costEstimateUsd.toFixed(4)}`;

/** Calls of one step that ended together: a browser batch the panel returned at once, or one call. */
type ToolBatch = {
  readonly turnId: string | null;
  readonly toolNames: readonly (string | null)[];
  readonly startedAt: string;
  readonly durationMs: number;
};

const toolBatchesOf = (spans: readonly ToolCallSpan[]): ToolBatch[] => {
  const batches = new Map<string, ToolCallSpan[]>();
  for (const span of spans) {
    const key = `${span.turnId ?? ""} ${span.endedAt}`;
    batches.set(key, [...(batches.get(key) ?? []), span]);
  }
  return [...batches.values()]
    .flatMap(([first, ...rest]) => {
      if (!first) return [];
      const calls = [first, ...rest];
      const startedAt = Math.min(
        ...calls.map((call) => Date.parse(call.startedAt)),
      );
      return [
        {
          turnId: first.turnId,
          toolNames: calls.map((call) => call.toolName),
          startedAt: new Date(startedAt).toISOString(),
          durationMs: Date.parse(first.endedAt) - startedAt,
        },
      ];
    })
    .toSorted((left, right) => left.startedAt.localeCompare(right.startedAt));
};

/** Tool names in first-seen order, repeats counted: `addPlace ×2, addArc`. */
const toolNamesCell = (names: readonly (string | null)[]): string => {
  const counts = new Map<string, number>();
  for (const name of names) {
    const key = name ?? "?";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, calls]) => (calls === 1 ? name : `${name} ×${calls}`))
    .join(", ");
};

export const renderSubmissionDetail = (detail: SubmissionDetail): string => {
  const { chronology, idleTimeouts, outputLimits, spans } = detail;
  const turnIds = turnIdsOf(chronology);
  const outsideCalls = (note: TurnNote) =>
    note.turnId === null || !turnIds.has(note.turnId);
  const unmatched = idleTimeouts.filter(outsideCalls);
  const unmatchedLimits = outputLimits.filter(outsideCalls);
  const lines = [
    `# Submission ${detail.submissionId}`,
    "",
    chronology
      ? `${chronology.outcome}, logged ${chronology.timestamp ?? "at an unknown time"}.`
      : `No chronology line ${detail.searched}: the submission has not settled, or its log was not kept.`,
  ];
  if (chronology && chronology.turns.length > 0) {
    lines.push(
      "",
      "## Model calls",
      "",
      table(
        [
          "Turn",
          "Purpose",
          "Model",
          "Served by",
          "Started",
          "HTTP response",
          "Duration",
          "Retry of",
          "Error",
          "Idle timeout",
        ],
        chronology.turns.map((turn) => [
          turn.turnId,
          turn.purpose,
          modelOf(turn),
          turn.responseModel ?? "–",
          turn.startedAt ?? "–",
          seconds(turn.timeToFirstEventMs),
          `${seconds(turn.durationMs)}${turn.terminal === "settlement" ? " (unfinished)" : ""}`,
          turn.retryOf ?? "–",
          // The turn's own error names only an internal failure type.
          outputLimits
            .filter((limit) => limit.turnId === turn.turnId)
            .map(outputLimitCell)
            .join("; ") ||
            (turnErrorOf(turn) ?? "–"),
          idleTimeouts
            .filter((timeout) => timeout.turnId === turn.turnId)
            .map(timeoutCell)
            .join("; ") || "–",
        ]),
      ),
      "",
      "## Where each step's time went",
      "",
      "Times are from the step's start.",
      "",
      table(
        [
          "Turn",
          "Duration",
          "Reasoning",
          "Reply text",
          "Tool arguments",
          "Tokens in",
          "Tokens out",
          "Cost",
        ],
        chronology.turns.map((turn) => [
          turn.turnId,
          seconds(turn.durationMs),
          reasoningCell(turn),
          replyTextCell(turn),
          toolArgumentsCell(turn),
          tokensInCell(turn),
          tokensOutCell(turn),
          costCell(turn),
        ]),
      ),
    );
  }
  if (turnIds.size === 0 || unmatched.length > 0) {
    lines.push(
      "",
      turnIds.size === 0
        ? "## Idle timeouts"
        : "## Idle timeouts outside these calls",
      "",
      ...(unmatched.length === 0
        ? ["None."]
        : unmatched.map((timeout) => `- ${timeoutText(timeout)}`)),
    );
  }
  if (unmatchedLimits.length > 0) {
    lines.push(
      "",
      turnIds.size === 0
        ? "## Output limits"
        : "## Output limits outside these calls",
      "",
      ...unmatchedLimits.map((limit) => `- ${outputLimitText(limit)}`),
    );
  }
  if (spans !== null) {
    const { modelCalls, toolCalls } = spans;
    const traceIds = [
      ...new Set([...modelCalls, ...toolCalls].map((span) => span.traceId)),
    ];
    lines.push(
      "",
      `## Spans${traceIds.length === 0 ? "" : ` (trace ${traceIds.join(", ")})`}`,
      "",
      traceIds.length === 0
        ? "No spans for this submission: Tempo no longer holds them, or the server did not export them."
        : modelCalls.length === 0
          ? "No model-call spans found."
          : table(
              [
                "Turn",
                "Model",
                "Started",
                "Duration",
                "Status",
                "Finish",
                "HTTP requests",
              ],
              modelCalls.map((span) => [
                span.turnId ?? "–",
                `${span.provider ?? "?"}/${span.requestedModel ?? "?"}`,
                span.startedAt,
                seconds(span.durationMs),
                span.failed
                  ? `error${span.errorType ? ` ${span.errorType}` : ""}`
                  : "ok",
                span.finishReasons.join(", ") || "–",
                span.httpRequests
                  .map(
                    (request) =>
                      `${request.statusCode ?? "?"} (${seconds(request.durationMs)})`,
                  )
                  .join(", ") || "–",
              ]),
            ),
    );
    if (toolCalls.length > 0)
      lines.push(
        "",
        "## Tool execution",
        "",
        table(
          ["Turn", "Tools", "Calls", "Execution"],
          toolBatchesOf(toolCalls).map((batch) => [
            batch.turnId ?? "–",
            toolNamesCell(batch.toolNames),
            String(batch.toolNames.length),
            duration(batch.durationMs),
          ]),
        ),
      );
  }
  return lines.join("\n");
};
