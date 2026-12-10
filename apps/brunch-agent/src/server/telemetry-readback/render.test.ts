import { expect, test } from "vitest";

import {
  notesOf,
  renderSubmissionDetail,
  renderSubmissionList,
  summarizeSubmission,
} from "./render.ts";

import type {
  LoggedIdleTimeout,
  LoggedOutputLimit,
  LoggedSubmissionChronology,
  LoggedTurnChronology,
} from "./shared/records.ts";

const turn = (
  turnId: string,
  overrides: Partial<LoggedTurnChronology> = {},
): LoggedTurnChronology => ({
  turnId,
  purpose: "agent",
  provider: "anthropic",
  requestedModel: "claude-sonnet-4-6",
  responseModel: "claude-sonnet-4-6-20260101",
  retryOf: null,
  error: null,
  startedAt: "2026-11-03T10:00:00.000Z",
  timeToFirstEventMs: 800,
  durationMs: 3_000,
  terminal: "turn",
  isError: false,
  inputTokens: 100,
  cacheReadTokens: 40_000,
  outputTokens: 20,
  stepTiming: {
    reasoningBlocks: 0,
    reasoningMs: 0,
    firstTextDeltaMs: null,
    lastTextDeltaMs: null,
    cacheWriteTokens: 0,
    reasoningTokens: null,
    costEstimateUsd: 0.0123,
  },
  toolCalls: [],
  ...overrides,
});

const chronology: LoggedSubmissionChronology = {
  submissionId: "sub-1",
  outcome: "completed",
  timestamp: "2026-11-03T10:00:30.000Z",
  turns: [
    turn("turn-1", {
      timeToFirstEventMs: null,
      isError: true,
      error: { type: "model_stream_idle", code: "model_stream_idle" },
    }),
    turn("turn-2", { retryOf: "turn-1", timeToFirstEventMs: 12_000 }),
  ],
};

/** Written before timeout lines carried their submission, so only its turn joins it. */
const idleTimeout: LoggedIdleTimeout = {
  timestamp: "2026-11-03T10:00:20.000Z",
  submissionId: null,
  turnId: "turn-1",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  phase: "request_dispatch",
  idleMs: 60_000,
  lastEventType: null,
  acknowledged: true,
  retryClaimed: true,
};

const outputLimit: LoggedOutputLimit = {
  timestamp: "2026-11-03T10:00:25.000Z",
  submissionId: "sub-1",
  turnId: "turn-2",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  outputTokens: 8_192,
};

test("a submission's idle timeouts are those logged under it or during one of its turns", () => {
  const underSubmission = {
    ...idleTimeout,
    submissionId: "sub-1",
    turnId: null,
  };
  const elsewhere = { ...idleTimeout, submissionId: "sub-2", turnId: "turn-9" };
  const logged = [idleTimeout, underSubmission, elsewhere];

  expect(notesOf("sub-1", chronology, logged)).toEqual([
    idleTimeout,
    underSubmission,
  ]);
  // Without a chronology there are no turns to match by.
  expect(notesOf("sub-1", null, logged)).toEqual([underSubmission]);
});

test("a submission summary counts its calls, retries, failures and the idle timeouts and output-limit stops logged under it or during its turns", () => {
  expect(
    summarizeSubmission(
      chronology,
      [
        idleTimeout,
        { ...idleTimeout, submissionId: "sub-1", turnId: null },
        { ...idleTimeout, submissionId: "sub-2", turnId: "turn-9" },
      ],
      [outputLimit, { ...outputLimit, submissionId: "sub-2", turnId: null }],
    ),
  ).toEqual({
    submissionId: "sub-1",
    outcome: "completed",
    loggedAt: "2026-11-03T10:00:30.000Z",
    calls: 2,
    models: ["anthropic/claude-sonnet-4-6"],
    maxTimeToFirstEventMs: 12_000,
    retries: 1,
    failed: 1,
    idleTimeouts: 2,
    outputLimits: 1,
  });
  expect(renderSubmissionList([])).toBe(
    "No settled submissions in this window.",
  );
});

test("a submission's detail lists each call with who served it, its retry, its error and the idle timeout that interrupted it", () => {
  const markdown = renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 24h",
    chronology,
    idleTimeouts: [idleTimeout],
    outputLimits: [],
    spans: null,
  });

  expect(markdown).toContain(
    "| Turn | Purpose | Model | Served by | Started | First event | Duration | Retry of | Error | Idle timeout |",
  );
  expect(markdown).toContain(
    "| turn-1 | agent | anthropic/claude-sonnet-4-6 | claude-sonnet-4-6-20260101 | 2026-11-03T10:00:00.000Z | – | 3.0 s | – | model_stream_idle | request_dispatch idle 60 s, retry claimed |",
  );
  expect(markdown).toContain("| 12 s | 3.0 s | turn-1 | – | – |");
  // Every timeout sits beside its call, so there is no separate list.
  expect(markdown).not.toContain("## Idle timeouts");
  // No trace source was read, so there is no spans section.
  expect(markdown).not.toContain("## Spans");
});

test("an idle timeout whose turn is not among the calls is listed on its own", () => {
  const markdown = renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 24h",
    chronology,
    idleTimeouts: [{ ...idleTimeout, turnId: "turn-9" }],
    outputLimits: [],
    spans: null,
  });

  expect(markdown).toContain(
    "## Idle timeouts outside these calls\n\n- 2026-11-03T10:00:20.000Z turn-9 anthropic/claude-sonnet-4-6: request_dispatch idle for 60 s, last event none; retry claimed",
  );
});

test("an idle timeout whose line dropped its retry field says so rather than reporting no retry", () => {
  const markdown = renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 24h",
    chronology,
    idleTimeouts: [
      { ...idleTimeout, retryClaimed: null },
      { ...idleTimeout, turnId: "turn-2", retryClaimed: false },
    ],
    outputLimits: [],
    spans: null,
  });

  expect(markdown).toContain("request_dispatch idle 60 s, retry not logged");
  expect(markdown).toContain("request_dispatch idle 60 s, no retry");
});

test("an unsettled submission says where its chronology was looked for", () => {
  const markdown = renderSubmissionDetail({
    submissionId: "sub-2",
    searched: "in the last 24h",
    chronology: null,
    idleTimeouts: [],
    outputLimits: [],
    spans: { modelCalls: [], toolCalls: [] },
  });

  expect(markdown).toContain("No chronology line in the last 24h");
  expect(markdown).toContain("## Idle timeouts\n\nNone.");
  expect(markdown).not.toContain("## Output limits");
});

test("an output-limit stop names its call's error, which the turn reports only as an internal failure type", () => {
  const limited: LoggedSubmissionChronology = {
    ...chronology,
    outcome: "failed",
    turns: [
      turn("turn-2", { isError: true, error: { type: "_OTHER", code: null } }),
    ],
  };
  const markdown = renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 24h",
    chronology: limited,
    idleTimeouts: [],
    outputLimits: [outputLimit, { ...outputLimit, turnId: "turn-9" }],
    spans: null,
  });

  expect(markdown).toContain("| – | output limit at 8192 tokens | – |");
  expect(markdown).not.toContain("_OTHER");
  expect(markdown).toContain(
    "## Output limits outside these calls\n\n- 2026-11-03T10:00:25.000Z turn-9 anthropic/claude-sonnet-4-6: output limit at 8192 tokens",
  );
});

test("each step shows its reasoning, reply-text timing, tool-argument streaming with the tools called, tokens with cache read and write apart, and its cost", () => {
  const markdown = renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 24h",
    chronology: {
      ...chronology,
      turns: [
        turn("turn-1", {
          durationMs: 11_268,
          outputTokens: 436,
          stepTiming: {
            reasoningBlocks: 1,
            reasoningMs: 9_789,
            firstTextDeltaMs: 10_100,
            lastTextDeltaMs: 11_000,
            cacheWriteTokens: 0,
            reasoningTokens: 96,
            costEstimateUsd: 0.0123,
          },
          toolCalls: [
            {
              toolCallId: "call-1",
              toolName: "ledger_commit",
              firstDeltaMs: 11_100,
              lastDeltaMs: 11_140,
              argumentChars: 29,
            },
          ],
        }),
        turn("turn-2", {
          stepTiming: {
            reasoningBlocks: 2,
            reasoningMs: 4_000,
            firstTextDeltaMs: null,
            lastTextDeltaMs: null,
            cacheWriteTokens: 0,
            reasoningTokens: null,
            costEstimateUsd: 0.0123,
          },
        }),
        turn("turn-3", {
          toolCalls: (
            [
              ["call-2", "addPlace", 1_000],
              ["call-3", "addArc", 1_100],
              ["call-4", "addPlace", 1_200],
            ] as const
          ).map(([toolCallId, toolName, at]) => ({
            toolCallId,
            toolName,
            firstDeltaMs: at,
            lastDeltaMs: at,
            argumentChars: 40,
          })),
        }),
      ],
    },
    idleTimeouts: [],
    outputLimits: [],
    spans: null,
  });

  expect(markdown).toContain(
    "| Turn | Duration | Reasoning | Reply text | Tool arguments | Tokens in | Tokens out | Cost |",
  );
  expect(markdown).toContain(
    "| turn-1 | 11 s | 9.8 s in 1 block | 10.1 s to 11.0 s | 11.1 s to 11.1 s: ledger_commit | 100 + 40000 cache read + 0 cache write | 436 (reasoning 96) | $0.0123 |",
  );
  expect(markdown).toContain(
    "| turn-2 | 3.0 s | 4.0 s in 2 blocks | none | none | 100 + 40000 cache read + 0 cache write | 20 (reasoning not reported) | $0.0123 |",
  );
  expect(markdown).toContain(
    "| turn-3 | 3.0 s | none | none | 1.0 s to 1.2 s: addPlace ×2, addArc |",
  );
});

const stepRowOf = (loggedTurn: LoggedTurnChronology): string | undefined =>
  renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 24h",
    chronology: { ...chronology, turns: [loggedTurn] },
    idleTimeouts: [],
    outputLimits: [],
    spans: null,
  })
    .split("## Where each step's time went")[1]
    ?.split("\n")
    .find((line) => line.startsWith("| turn-1 |"));

test("a step logged before the timing fields shows every one of them as unknown, not as none or unreported", () => {
  expect(stepRowOf(turn("turn-1", { stepTiming: null }))).toBe(
    "| turn-1 | 3.0 s | – | – | none | 100 + 40000 cache read + – cache write | 20 (reasoning –) | – |",
  );
});

test("a step whose provider reported no usage or cost says so, apart from a step logged before those fields", () => {
  expect(
    stepRowOf(
      turn("turn-1", {
        inputTokens: null,
        cacheReadTokens: null,
        outputTokens: null,
        stepTiming: {
          reasoningBlocks: 0,
          reasoningMs: 0,
          firstTextDeltaMs: null,
          lastTextDeltaMs: null,
          cacheWriteTokens: null,
          reasoningTokens: null,
          costEstimateUsd: null,
        },
      }),
    ),
  ).toBe(
    "| turn-1 | 3.0 s | none | none | none | not reported + not reported cache read + not reported cache write | not reported (reasoning not reported) | not reported |",
  );
});

const toolSpan = (
  turnId: string,
  toolName: string,
  startedAt: string,
  endedAt: string,
) => ({
  traceId: "trace-1",
  turnId,
  toolName,
  startedAt,
  endedAt,
  durationMs: Date.parse(endedAt) - Date.parse(startedAt),
});

const toolExecutionOf = (
  toolCalls: readonly ReturnType<typeof toolSpan>[],
): string =>
  renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 24h",
    chronology,
    idleTimeouts: [],
    outputLimits: [],
    spans: { modelCalls: [], toolCalls },
  }).split("## Tool execution\n\n")[1] ?? "";

const toolTableHead =
  "Wall time runs from the step's first call starting to its last call ending.\n\n| Turn | Calls | Wall time | Each call |\n| --- | --- | --- | --- |\n";

test("tool execution shows each step's wall time from its first call's start to its last call's end, and each call's own duration in start order", () => {
  expect(
    toolExecutionOf([
      toolSpan(
        "turn-1",
        "addArc",
        "2026-11-03T10:00:03.601Z",
        "2026-11-03T10:00:04.046Z",
      ),
      toolSpan(
        "turn-1",
        "addPlace",
        "2026-11-03T10:00:03.600Z",
        "2026-11-03T10:00:04.046Z",
      ),
      toolSpan(
        "turn-2",
        "ledger_commit",
        "2026-11-03T10:00:10.000Z",
        "2026-11-03T10:00:10.010Z",
      ),
    ]),
  ).toBe(
    `${toolTableHead}| turn-1 | 2 | 446 ms | addPlace 446 ms, addArc 445 ms |\n| turn-2 | 1 | 10 ms | ledger_commit 10 ms |`,
  );
});

test("calls of one step that ran one after the other are not merged: the wall time spans both and each keeps its own duration", () => {
  expect(
    toolExecutionOf([
      toolSpan(
        "turn-2",
        "ledger_commit",
        "2026-11-03T10:00:10.010Z",
        "2026-11-03T10:00:10.030Z",
      ),
      toolSpan(
        "turn-2",
        "ledger_read",
        "2026-11-03T10:00:10.000Z",
        "2026-11-03T10:00:10.010Z",
      ),
    ]),
  ).toBe(
    `${toolTableHead}| turn-2 | 2 | 30 ms | ledger_read 10 ms, ledger_commit 20 ms |`,
  );
});

const modelSpan = (turnId: string) => ({
  traceId: "trace-1",
  turnId,
  provider: "anthropic",
  requestedModel: "claude-sonnet-4-6",
  startedAt: "2026-11-03T10:00:00.000Z",
  durationMs: 3_000,
  failed: false,
  errorType: null,
  finishReasons: ["stop"],
  httpRequests: [],
});

test("steps the chronology lists without a chat span are counted and named under the spans", () => {
  const markdown = renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 24h",
    chronology: {
      ...chronology,
      turns: [turn("turn-1"), turn("turn-2"), turn("turn-3")],
    },
    idleTimeouts: [],
    outputLimits: [],
    spans: { modelCalls: [modelSpan("turn-1")], toolCalls: [] },
  });

  expect(markdown).toContain(
    "2 of 3 steps have no `chat` span in Tempo: turn-2, turn-3.",
  );
});

test("when every step lacks a chat span, all are counted and named", () => {
  const markdown = renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 24h",
    chronology,
    idleTimeouts: [],
    outputLimits: [],
    spans: {
      modelCalls: [],
      toolCalls: [
        toolSpan(
          "turn-2",
          "ledger_commit",
          "2026-11-03T10:00:10.000Z",
          "2026-11-03T10:00:10.010Z",
        ),
      ],
    },
  });

  expect(markdown).toContain(
    "No model-call spans found.\n\n2 of 2 steps have no `chat` span in Tempo: turn-1, turn-2.",
  );
});

test("a step list whose every step has its chat span says nothing about missing spans", () => {
  const markdown = renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 24h",
    chronology,
    idleTimeouts: [],
    outputLimits: [],
    spans: {
      modelCalls: [modelSpan("turn-1"), modelSpan("turn-2")],
      toolCalls: [],
    },
  });

  expect(markdown).not.toContain("no `chat` span");
});

test("a submission whose spans Tempo no longer holds still shows its chronology and says the spans are out of reach", () => {
  const markdown = renderSubmissionDetail({
    submissionId: "sub-1",
    searched: "in the last 14d",
    chronology,
    idleTimeouts: [],
    outputLimits: [],
    spans: { modelCalls: [], toolCalls: [] },
  });

  expect(markdown).toContain("## Model calls");
  expect(markdown).toContain(
    "## Spans\n\nNo spans for this submission: Tempo no longer holds them, or the server did not export them.",
  );
  expect(markdown).not.toContain("## Tool execution");
});

test("the submission list names its slowest provider response as such", () => {
  expect(
    renderSubmissionList([summarizeSubmission(chronology, [], [])]),
  ).toContain("Slowest first event");
});
