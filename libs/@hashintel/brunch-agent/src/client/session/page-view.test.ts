import { expect, test } from "vitest";

import { brunchTools } from "@hashintel/brunch-agent";

import { approvalOptionsFor } from "../tools/approval-policy";
import { createBrunchMutationApprovalCoordinator } from "../ui/cards/brunch-mutation-approval";
import { viewFromSessionState } from "./page-view";
import { initialSessionState } from "./transition";

import type { ApprovalGateReader } from "./approval-gate";
import type { RecordedMessage, RecordedSettlement } from "./server-record";
import type { SessionState, StartedCallStatus } from "./transition";

const message = (
  role: "user" | "assistant",
  submissionId: string,
): RecordedMessage => ({
  id: `${role}-${submissionId}`,
  role,
  purpose: role,
  display: "visible",
  submissionId,
  parts: [{ type: "text", text: "Hello.", state: "done" }],
});

/** Another page's submission, running until `settlements` settles it. */
const withRecord = (
  settlements: readonly RecordedSettlement[],
): SessionState => ({
  ...initialSessionState,
  observation: {
    phase: "live",
    record: {
      conversationId: "conversation-1",
      messages: [
        message("user", "submission-9"),
        message("assistant", "submission-9"),
      ],
      settlements,
    },
    error: undefined,
  },
});

test("Stop is offered while a submission another page started runs", () => {
  expect(viewFromSessionState(withRecord([]))).toMatchObject({
    isRunning: true,
    mayStop: true,
    stopPending: false,
  });
});

test("Stop is offered while this page's send is being admitted", () => {
  const view = viewFromSessionState({
    ...initialSessionState,
    sends: [
      {
        messageId: "page-1",
        text: "Hello.",
        context: undefined,
        state: "sending",
      },
    ],
  });
  expect(view).toMatchObject({ mayStop: true, stopPending: false });
});

test("Stop is not offered while one waits for the record, which shows it pending", () => {
  const view = viewFromSessionState({
    ...withRecord([]),
    stop: {
      id: 1,
      submissionIds: ["submission-9"],
      reason: "user",
      state: "requested",
    },
  });
  expect(view).toMatchObject({ mayStop: false, stopPending: true });
  expect(view.messages.at(-1)).toMatchObject({ status: { type: "running" } });
});

test("a failed Stop is not pending, and Stop is offered again", () => {
  const view = viewFromSessionState({
    ...withRecord([]),
    stop: {
      id: 1,
      submissionIds: ["submission-9"],
      reason: "user",
      state: "failed",
    },
  });
  expect(view).toMatchObject({ mayStop: true, stopPending: false });
});

test("the stopped ending comes from the settlement alone", () => {
  const view = viewFromSessionState(
    withRecord([{ submissionId: "submission-9", outcome: "aborted" }]),
  );
  expect(view).toMatchObject({
    isRunning: false,
    mayStop: false,
    stopPending: false,
  });
  expect(view.messages.at(-1)).toMatchObject({
    status: { type: "incomplete", reason: "cancelled" },
  });
});

test("nothing running offers no Stop", () => {
  expect(viewFromSessionState(initialSessionState)).toMatchObject({
    mayStop: false,
    stopPending: false,
  });
});

/**
 * An approval gate that holds `pending` and has refused `refused`, of which
 * the person denied `deniedByPerson`.
 */
const approvalsWith = ({
  pending = [],
  refused = [],
  deniedByPerson = [],
}: {
  readonly pending?: readonly string[];
  readonly refused?: readonly string[];
  readonly deniedByPerson?: readonly string[];
}): ApprovalGateReader => ({
  getPendingSnapshot: () => new Set(pending),
  approvalState: (toolCallId) =>
    pending.includes(toolCallId)
      ? "awaiting"
      : refused.includes(toolCallId)
        ? "refused"
        : null,
  refusedByPerson: (toolCallId) => deniedByPerson.includes(toolCallId),
  optionsFor: (toolName) =>
    toolName === "removePlace"
      ? ["allow-once", "allow-always", "reject-once"]
      : ["allow-once", "reject-once"],
});

const withCalls = (
  ...calls: readonly (readonly [string, string, StartedCallStatus])[]
): SessionState => ({
  ...withRecord([]),
  calls: new Map(
    calls.map(([toolCallId, toolName, status]) => [
      toolCallId,
      { toolCallId, toolName, submissionId: "submission-9", status },
    ]),
  ),
});

test("a call the approval gate holds awaits consent, with the options its policy offers for the tool", () => {
  const view = viewFromSessionState(
    withCalls(
      ["call-remove", "removePlace", "running"],
      ["call-save", "appSaveNet", "running"],
      ["call-read", "readNetOutline", "running"],
    ),
    approvalsWith({ pending: ["call-remove", "call-save"] }),
  );
  expect(view.calls).toEqual({
    "call-remove": {
      status: "awaiting-consent",
      approval: { options: ["allow-once", "allow-always", "reject-once"] },
    },
    "call-save": {
      status: "awaiting-consent",
      approval: { options: ["allow-once", "reject-once"] },
    },
    "call-read": { status: "running" },
  });
});

test("a call whose approval was refused or stopped is ended, whatever its runner reported, and only the person's Deny says they refused it", () => {
  const view = viewFromSessionState(
    withCalls(
      ["call-denied", "removePlace", "done"],
      ["call-stopped", "removePlace", "ended"],
      ["call-allowed", "removePlace", "done"],
    ),
    approvalsWith({
      refused: ["call-denied", "call-stopped"],
      deniedByPerson: ["call-denied"],
    }),
  );
  expect(view.calls).toStrictEqual({
    "call-denied": { status: "ended", approved: false },
    "call-stopped": { status: "ended" },
    "call-allowed": { status: "done" },
  });
});

test("without an approval gate, calls show their runner's status", () => {
  const view = viewFromSessionState(
    withCalls(["call-remove", "removePlace", "running"]),
  );
  expect(view.calls).toEqual({ "call-remove": { status: "running" } });
});

const browserTools = {
  runsInBrowser: (toolName: string) => toolName !== "serverLookup",
};

/** Submission `submission-9`, its reply holding these tool parts, settled by `settlements`. */
const withToolParts = (
  parts: readonly (readonly [
    string,
    string,
    "input-available" | "output-available",
  ])[],
  settlements: readonly RecordedSettlement[] = [],
): SessionState => ({
  ...initialSessionState,
  observation: {
    phase: "live",
    record: {
      conversationId: "conversation-1",
      messages: [
        message("user", "submission-9"),
        {
          ...message("assistant", "submission-9"),
          parts: parts.map(([toolCallId, toolName, state]) =>
            state === "input-available"
              ? { type: "dynamic-tool", toolCallId, toolName, state, input: {} }
              : {
                  type: "dynamic-tool",
                  toolCallId,
                  toolName,
                  state,
                  input: {},
                  output: {},
                },
          ),
        },
      ],
      settlements,
    },
    error: undefined,
  },
});

test("an issued browser call of a submission another page started is held elsewhere", () => {
  const view = viewFromSessionState(
    withToolParts([
      ["call-waiting", "removePlace", "input-available"],
      ["call-answered", "readNetOutline", "output-available"],
      ["call-server", "serverLookup", "input-available"],
    ]),
    undefined,
    browserTools,
  );
  expect(view.calls).toEqual({ "call-waiting": { status: "held-elsewhere" } });
});

test("no call is held elsewhere once its submission settled, nor in a submission this page started", () => {
  const settled = withToolParts(
    [["call-waiting", "removePlace", "input-available"]],
    [{ submissionId: "submission-9", outcome: "aborted" }],
  );
  expect(viewFromSessionState(settled, undefined, browserTools).calls).toEqual(
    {},
  );

  const startedHere = {
    ...withToolParts([["call-waiting", "removePlace", "input-available"]]),
    submissionsStartedHere: new Set(["submission-9"]),
  };
  expect(
    viewFromSessionState(startedHere, undefined, browserTools).calls,
  ).toEqual({});
});

test("no call is held elsewhere while this page's send is being admitted, as it may be that send's", () => {
  const state: SessionState = {
    ...withToolParts([["call-waiting", "removePlace", "input-available"]]),
    sends: [
      {
        messageId: "page-1",
        text: "Hello.",
        context: undefined,
        state: "sending",
      },
    ],
  };
  expect(viewFromSessionState(state, undefined, browserTools).calls).toEqual(
    {},
  );
});

test("without tools, no call is held elsewhere", () => {
  expect(
    viewFromSessionState(
      withToolParts([["call-waiting", "removePlace", "input-available"]]),
    ).calls,
  ).toEqual({});
});

test("a send keeps its message object while the send is unchanged", () => {
  const send = {
    messageId: "page-1",
    text: "Hello.",
    context: undefined,
    state: "sending" as const,
  };
  const state: SessionState = {
    ...withRecord([{ submissionId: "submission-9", outcome: "completed" }]),
    sends: [send],
  };
  const first = viewFromSessionState(state);
  const second = viewFromSessionState({ ...state });
  expect(second.messages.at(-1)).toBe(first.messages.at(-1));
  expect(second.messages[0]).toBe(first.messages[0]);

  const unconfirmed = viewFromSessionState({
    ...state,
    sends: [{ ...send, state: "unconfirmed" }],
  });
  expect(unconfirmed.messages.at(-1)).not.toBe(first.messages.at(-1));
  expect(unconfirmed.messages.at(-1)).toMatchObject({
    sendState: "unconfirmed",
  });
});

test("a save awaiting consent never offers always allow under Brunch's approval gate, and both settle ended once stopped", () => {
  const coordinator = createBrunchMutationApprovalCoordinator();
  const approvals: ApprovalGateReader = {
    ...coordinator,
    optionsFor: approvalOptionsFor,
  };
  const controller = new AbortController();
  const state = withCalls(
    ["save-1", brunchTools.appSaveNet, "running"],
    ["remove-1", "removePlace", "running"],
  );
  for (const [toolCallId, toolName] of [
    ["save-1", brunchTools.appSaveNet],
    ["remove-1", "removePlace"],
  ] as const) {
    void coordinator.request({
      toolCallId,
      toolName,
      signal: controller.signal,
      confirmLease: async () => {},
    });
  }
  expect(viewFromSessionState(state, approvals).calls).toEqual({
    "save-1": {
      status: "awaiting-consent",
      approval: { options: ["allow-once", "reject-once"] },
    },
    "remove-1": {
      status: "awaiting-consent",
      approval: { options: ["allow-once", "allow-always", "reject-once"] },
    },
  });

  controller.abort();
  expect(viewFromSessionState(state, approvals).calls).toEqual({
    "save-1": { status: "ended" },
    "remove-1": { status: "ended" },
  });
});

/** A completed turn whose step after its read wrote nothing. */
const withUnansweredRead = (): SessionState => ({
  ...initialSessionState,
  observation: {
    phase: "live",
    record: {
      conversationId: "conversation-1",
      messages: [
        message("user", "submission-9"),
        {
          ...message("assistant", "submission-9"),
          parts: [
            {
              type: "dynamic-tool",
              toolName: "getLatestNetDefinition",
              toolCallId: "read-1",
              state: "output-available",
              input: {},
              output: {},
            },
          ],
        },
      ],
      settlements: [{ submissionId: "submission-9", outcome: "completed" }],
    },
    error: undefined,
  },
});

test("a turn with no reply shows it until this page sends again, whatever became of the send", () => {
  const state = withUnansweredRead();
  expect(viewFromSessionState(state).messages.at(-1)).toMatchObject({
    status: { type: "complete", noReply: true },
  });
  for (const sendState of ["sending", "unconfirmed"] as const) {
    const view = viewFromSessionState({
      ...state,
      sends: [
        {
          messageId: "page-1",
          text: "Please reply now.",
          context: undefined,
          state: sendState,
        },
      ],
    });
    expect(view.messages.map(({ id }) => id)).toEqual([
      "user-submission-9",
      "assistant-submission-9",
      "page-1",
    ]);
    expect(view.messages[1]).toMatchObject({ status: { type: "complete" } });
    expect(view.messages[1]).not.toHaveProperty("status.noReply");
  }
});

test.each([
  ["no send", undefined, false],
  ["a send still being admitted", "sending", false],
  ["an unconfirmed send", "unconfirmed", false],
  ["an admitted send", "admitted", "unreceived"],
] as const)(
  "a conversation that failed before any record, with %s, is out of date only once a send of this page was admitted",
  (_case, sendState, outOfDate) => {
    const view = viewFromSessionState({
      ...initialSessionState,
      observation: {
        phase: "error",
        record: undefined,
        error: new Error("Cut off"),
      },
      sends:
        sendState === undefined
          ? []
          : [
              {
                messageId: "page-1",
                text: "Hello.",
                context: undefined,
                state: sendState,
              },
            ],
    });
    expect(view.outOfDate).toBe(outOfDate);
    expect(view.messages.map(({ id }) => id)).toEqual(
      sendState === undefined ? [] : ["page-1"],
    );
  },
);
