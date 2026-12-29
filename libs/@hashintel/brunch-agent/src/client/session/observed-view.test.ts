import { expect, test } from "vitest";

import {
  ledgerCommentsMessage,
  petrinautContextualUserMessageBody,
} from "@hashintel/brunch-agent";

import { viewFromObservation } from "./observed-view";

import type {
  ServerRecord,
  RecordedMessage,
  RecordedSettlement,
  ObservationSnapshot,
} from "./server-record";

const user = (
  id: string,
  submissionId: string,
  text = "Hello.",
): RecordedMessage => ({
  id,
  role: "user",
  purpose: "user",
  display: "visible",
  submissionId,
  parts: [{ type: "text", text, state: "done" }],
});

const assistant = (
  id: string,
  submissionId: string,
  parts: RecordedMessage["parts"] = [
    { type: "text", text: "Hi.", state: "done" },
  ],
): RecordedMessage => ({
  id,
  role: "assistant",
  purpose: "assistant",
  display: "visible",
  submissionId,
  parts,
});

const observed = (
  record: Partial<ServerRecord> | undefined,
  phase: ObservationSnapshot["phase"] = "live",
): ObservationSnapshot => ({
  phase,
  record:
    record === undefined
      ? undefined
      : {
          conversationId: "conversation-1",
          messages: [],
          settlements: [],
          ...record,
        },
  error: undefined,
});

const statuses = (view: ReturnType<typeof viewFromObservation>) =>
  view.messages.map((message) =>
    message.role === "assistant" ? [message.id, message.status] : [message.id],
  );

test("an unsettled submission runs on its last assistant message only", () => {
  const view = viewFromObservation(
    observed({
      messages: [
        user("u1", "s1"),
        assistant("a1", "s1"),
        assistant("a2", "s1", [
          { type: "text", text: "Still writ", state: "streaming" },
        ]),
      ],
    }),
  );
  expect(statuses(view)).toEqual([
    ["u1"],
    ["a1", { type: "complete" }],
    ["a2", { type: "running" }],
  ]);
  expect(view.isRunning).toBe(true);
  expect(view.messages[2]?.parts).toEqual([
    { type: "text", text: "Still writ", state: "streaming" },
  ]);
});

test("a settlement gives the submission's last assistant message its ending", () => {
  const view = viewFromObservation(
    observed({
      messages: [
        user("u1", "s1"),
        assistant("a1", "s1"),
        user("u2", "s2"),
        assistant("a2", "s2"),
        user("u3", "s3"),
        assistant("a3", "s3"),
      ],
      settlements: [
        { submissionId: "s1", outcome: "completed" },
        { submissionId: "s2", outcome: "aborted" },
        { submissionId: "s3", outcome: "failed" },
      ],
    }),
  );
  expect(statuses(view)).toEqual([
    ["u1"],
    ["a1", { type: "complete" }],
    ["u2"],
    ["a2", { type: "incomplete", reason: "cancelled" }],
    ["u3"],
    ["a3", { type: "incomplete", reason: "error" }],
  ]);
  expect(view.isRunning).toBe(false);
});

// As the bridge reopens history: transcript.ts keeps only visible user and
// assistant messages (transcript.ts:163-165), and brunch-flue-adapter.ts shows a
// user turn's human text (brunch-flue-adapter.ts:43-54, its test "reopens
// contextual user turns as human text, never as host framing").
test("shows visible user and assistant messages with the human's text, as the bridge reopens them", () => {
  const body = petrinautContextualUserMessageBody({
    userText: "Add a place.",
    diagnosticsContext: "",
    submissionContext: { hostKey: { asked: 1 }, words: ["RelayDesk"] },
  });
  const view = viewFromObservation(
    observed({
      messages: [
        { ...user("hidden", "s1"), display: "hidden" },
        {
          id: "dispatch",
          role: "user",
          purpose: "dispatch",
          display: "visible",
          parts: [{ type: "text", text: "Dispatched.", state: "done" }],
        },
        {
          id: "other-signal",
          role: "system",
          purpose: "dispatch",
          display: "diagnostic",
          signal: { tagName: "host.stale" },
          parts: [{ type: "text", text: "Stale.", state: "done" }],
        },
        user("u1", "s1", body),
        assistant("a1", "s1"),
      ],
      settlements: [{ submissionId: "s1", outcome: "completed" }],
    }),
  );
  expect(view.messages).toEqual([
    {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Add a place.", state: "done" }],
    },
    {
      id: "a1",
      role: "assistant",
      parts: [{ type: "text", text: "Hi.", state: "done" }],
      status: { type: "complete" },
    },
  ]);
});

// As the bridge reopens a comment turn: transcript.ts shows a signal of a
// user tag as the user's turn (transcript.ts:149-162) and the adapter marks it
// as comments (brunch-flue-adapter.ts:73-92, its test "a reopened turn of
// Ledger comments reads as the user's message, marked as comments as it was
// sent"); the host's display then shows the comments.
test("shows a Ledger comments signal as the person's turn, marked as comments, as the bridge reopens it", () => {
  const { body, tagName } = ledgerCommentsMessage([
    { id: "n1", records: ["e1"], text: "There are two crews." },
  ]);
  expect(
    viewFromObservation(
      observed({
        messages: [
          {
            id: "comments-1",
            role: "system",
            purpose: "dispatch",
            display: "diagnostic",
            ...(tagName === undefined ? {} : { signal: { tagName } }),
            parts: [{ type: "text", text: body, state: "done" }],
          },
        ],
      }),
    ).messages,
  ).toEqual([
    {
      id: "comments-1",
      role: "user",
      metadata: { ledgerComments: true },
      parts: [{ type: "text", text: body, state: "done" }],
    },
  ]);
});

// assistant-ui takes text, file and data parts on a user message and throws on
// any other, so the view keeps only those.
test("a user turn keeps its text, file and data parts and leaves out any other", () => {
  const parts: RecordedMessage["parts"] = [
    { type: "step-start" },
    { type: "text", text: "Hello.", state: "done" },
    { type: "reasoning", text: "Thinking.", state: "done" },
    { type: "file", mediaType: "text/plain", url: "data:,note" },
    { type: "data-note", data: { note: "A note." } },
  ];
  expect(
    viewFromObservation(
      observed({ messages: [{ ...user("u1", "s1"), parts }] }),
    ).messages[0]?.parts,
  ).toEqual([
    { type: "text", text: "Hello.", state: "done" },
    { type: "file", mediaType: "text/plain", url: "data:,note" },
    { type: "data-note", data: { note: "A note." } },
  ]);
});

const emptyEnding = (outcome: RecordedSettlement["outcome"] | undefined) =>
  statuses(
    viewFromObservation(
      observed({
        messages: [user("u1", "s1"), assistant("a1", "s1", [])],
        settlements:
          outcome === undefined ? [] : [{ submissionId: "s1", outcome }],
      }),
    ),
  );

// The bridge's live view runs its last message while a reply runs
// (conversation-source.ts:93).
test("keeps an empty assistant message while it runs, as the bridge's live view does", () => {
  expect(emptyEnding(undefined)).toEqual([["u1"], ["a1", { type: "running" }]]);
});

// transcript.ts:171-174 keeps an empty response its submission stopped, and
// the live view marks it stopped (conversation-source.ts:87).
test("keeps an empty stopped assistant message, so its stop shows, as the bridge does", () => {
  expect(emptyEnding("aborted")).toEqual([
    ["u1"],
    ["a1", { type: "incomplete", reason: "cancelled" }],
  ]);
});

// The bridge's live view keeps the empty message a failed response started
// and marks it failed (brunch-flue-adapter.test.ts "a failed response is
// failed, live and after reopen"; conversation-source.ts:90).
test("keeps an empty failed assistant message, so its failure shows from the settlement, as the bridge's live view does", () => {
  expect(emptyEnding("failed")).toEqual([
    ["u1"],
    ["a1", { type: "incomplete", reason: "error" }],
  ]);
});

// transcript.ts:171-174 and its test "keeps an empty assistant response only
// when its submission was aborted".
test("leaves out an empty completed assistant message, as the bridge reopens it", () => {
  expect(emptyEnding("completed")).toEqual([["u1"]]);
});

test("is out of date while reconnecting, and empty before any record", () => {
  expect(viewFromObservation(observed({}, "connecting")).outOfDate).toBe(
    "reconnecting",
  );
  expect(viewFromObservation(observed(undefined, "absent"))).toEqual({
    messages: [],
    isRunning: false,
    stopPending: false,
    mayStop: false,
    calls: {},
    outOfDate: false,
    notice: undefined,
  });
});

test("is out of date once the observation failed while it keeps a record, and not without one", () => {
  expect(viewFromObservation(observed({}, "error")).outOfDate).toBe("failed");
  expect(viewFromObservation(observed(undefined, "error")).outOfDate).toBe(
    false,
  );
  expect(viewFromObservation(observed({}, "live")).outOfDate).toBe(false);
});

test("a record message that keeps its object keeps its view message, until its ending changes", () => {
  const question = user("u1", "s1");
  const reply = assistant("a1", "s1");
  const running = viewFromObservation(
    observed({ messages: [question, reply] }),
  );
  const again = viewFromObservation(observed({ messages: [question, reply] }));
  expect(again.messages[0]).toBe(running.messages[0]);
  expect(again.messages[1]).toBe(running.messages[1]);

  const settled = viewFromObservation(
    observed({
      messages: [question, reply],
      settlements: [{ submissionId: "s1", outcome: "completed" }],
    }),
  );
  expect(settled.messages[0]).toBe(running.messages[0]);
  expect(settled.messages[1]).not.toBe(running.messages[1]);
  expect(settled.messages[1]).toMatchObject({ status: { type: "complete" } });

  // A record message rebuilt with the same content is a new message.
  const rebuilt = viewFromObservation(
    observed({ messages: [user("u1", "s1"), reply] }),
  );
  expect(rebuilt.messages[0]).not.toBe(running.messages[0]);
  expect(rebuilt.messages[0]).toEqual(running.messages[0]);
});

// --- Endings without a reply -------------------------------------------------
//
// Ported from the retired panel's end-of-turn clauses (`panel.test.tsx`, "ends
// the turn when the follow-up to a completed browser tool …", "… the server's
// follow-up to its own tool result has …", "recognizes … as a reply", and the
// Ledger commit cases), on the record Flue keeps: one assistant message per
// turn, every tool part ended in it, and no step markers. The server closes a
// turn on a tool only through a recorded `ledger_commit` with `endTurn` once
// the turn has replied (`ledger-tools.ts` `closesWithCommit`); any other ended
// tool is followed by a model step, so a turn whose last content is an ended
// tool wrote nothing in its last step.

const readTool = (
  state:
    | "input-available"
    | "output-available"
    | "output-error" = "output-available",
  toolCallId = "read-1",
): RecordedMessage["parts"][number] =>
  ({
    type: "dynamic-tool",
    toolName: "getLatestNetDefinition",
    toolCallId,
    state,
    input: {},
    providerExecuted: true,
    ...(state === "output-available"
      ? { output: { places: 1 } }
      : state === "output-error"
        ? { errorText: "Refused." }
        : {}),
  }) as RecordedMessage["parts"][number];

const commitTool = (
  result: "recorded" | "refused" = "recorded",
  toolCallId = "commit-1",
): RecordedMessage["parts"][number] =>
  ({
    type: "dynamic-tool",
    toolName: "ledger_commit",
    toolCallId,
    input: { entries: [], endTurn: true },
    providerExecuted: true,
    ...(result === "recorded"
      ? {
          state: "output-available",
          output: { status: "recorded", commitId: toolCallId, revision: 1 },
        }
      : { state: "output-error", errorText: "The batch was refused." }),
  }) as RecordedMessage["parts"][number];

const text = (value: string): RecordedMessage["parts"][number] => ({
  type: "text",
  text: value,
  state: "done",
});
const reasoning = (value: string): RecordedMessage["parts"][number] => ({
  type: "reasoning",
  text: value,
  state: "done",
});

const endingOfTurn = (
  parts: RecordedMessage["parts"],
  outcome: RecordedSettlement["outcome"] | "running" = "completed",
) =>
  statuses(
    viewFromObservation(
      observed({
        messages: [user("u1", "s1"), assistant("a1", "s1", parts)],
        settlements:
          outcome === "running" ? [] : [{ submissionId: "s1", outcome }],
      }),
    ),
  ).at(-1);

const noReply = ["a1", { type: "complete", noReply: true }];
const replied = ["a1", { type: "complete" }];

test.each([
  ["nothing", []],
  ["empty text", [text("")]],
  ["blank text", [text(" \n ")]],
  ["empty reasoning", [reasoning("")]],
  ["blank reasoning", [reasoning(" \n ")]],
] as const)(
  "a completed turn whose step after an ended tool wrote %s has no reply",
  (_label, followUp) => {
    expect(endingOfTurn([readTool(), ...followUp])).toEqual(noReply);
  },
);

test.each([
  ["text", [text("The net has one place.")]],
  ["meaningful reasoning", [reasoning("Nothing to add.")]],
  ["a data part", [text(""), { type: "data-brief", data: { summary: "One" } }]],
] as const)(
  "a completed turn that wrote %s after an ended tool replied",
  (_label, followUp) => {
    expect(
      endingOfTurn([readTool(), ...(followUp as RecordedMessage["parts"])]),
    ).toEqual(replied);
  },
);

test("a turn whose only text precedes a tool it then followed with nothing has no reply", () => {
  expect(endingOfTurn([text("Checking the net."), readTool()])).toEqual(
    noReply,
  );
});

test("a turn whose last ended tool failed and was followed with nothing has no reply", () => {
  expect(endingOfTurn([readTool("output-error")])).toEqual(noReply);
});

test("a turn closed by a recorded commit beside its reply text replied", () => {
  expect(endingOfTurn([text("Recorded the reservoir."), commitTool()])).toEqual(
    replied,
  );
});

test("a turn closed by a commit repaired after a refusal counts the reply beside the refused one", () => {
  expect(
    endingOfTurn([
      text("Recorded the reservoir."),
      commitTool("refused", "commit-1"),
      commitTool("recorded", "commit-2"),
    ]),
  ).toEqual(replied);
});

test("a recorded commit with no reply text beside it did not close the turn, so it has no reply", () => {
  expect(endingOfTurn([commitTool()])).toEqual(noReply);
});

test("a refused commit after reply text did not close the turn, so it has no reply", () => {
  expect(
    endingOfTurn([text("Recorded the reservoir."), commitTool("refused")]),
  ).toEqual(noReply);
});

// Flue ends a batch only when every call in it terminates: `ledger_compile`
// never does, and `offer_answers` only once its message holds a closing commit. Recorded tails
// from the built server (reliable-chat-endings "a Ledger batch …" cases):
//   [text, commit, compile]            2 model calls, follow-up empty
//   [text, commit, compile, " \n "]    2 model calls, follow-up blank
//   [text, compile, commit, " \n "]    2 model calls, follow-up blank
//   [text, compile, commit]            2 model calls, EITHER one batch whose
//                                      follow-up was empty OR text+compile
//                                      then a closing commit: the record
//                                      cannot tell them apart, so, by the
//                                      owner's decision, it reads as replied.
const compileTool = (toolCallId = "compile-1") =>
  ({
    type: "dynamic-tool",
    toolName: "ledger_compile",
    toolCallId,
    state: "output-available",
    input: {},
    output: { revision: 1, map: "", rejected: [] },
    providerExecuted: true,
  }) as RecordedMessage["parts"][number];
const offerTool = (toolCallId = "offer-1") =>
  ({
    type: "dynamic-tool",
    toolName: "offer_answers",
    toolCallId,
    state: "output-available",
    input: { questions: [] },
    output: { offered: 1 },
    providerExecuted: true,
  }) as RecordedMessage["parts"][number];
const failedOffer = {
  type: "dynamic-tool",
  toolName: "offer_answers",
  toolCallId: "offer-failed",
  state: "output-error",
  input: { questions: [] },
  errorText: "Offer at least one question.",
  providerExecuted: true,
} as RecordedMessage["parts"][number];
const nonclosingCommit = {
  type: "dynamic-tool",
  toolName: "ledger_commit",
  toolCallId: "commit-open",
  state: "output-available",
  input: { entries: [] },
  output: { status: "recorded", commitId: "commit-open", revision: 2 },
  providerExecuted: true,
} as RecordedMessage["parts"][number];
const refusedCommit = {
  type: "dynamic-tool",
  toolName: "ledger_commit",
  toolCallId: "commit-refused",
  state: "output-available",
  input: { entries: [], endTurn: true },
  output: { status: "refused", applied: false, revision: 1 },
  providerExecuted: true,
} as RecordedMessage["parts"][number];
const reply = text("Recorded the reservoir.");

test.each([
  [
    "a nonterminating call after the commit",
    [reply, commitTool(), compileTool()],
  ],
  [
    "a blank step after the commit and a nonterminating call",
    [reply, commitTool(), compileTool(), text(" \n ")],
  ],
  [
    "a blank step after a nonterminating call and the commit",
    [reply, compileTool(), commitTool(), text(" \n ")],
  ],
  ["a blank step after a closing commit", [reply, commitTool(), reasoning("")]],
  [
    "a commit and offered answers with no reply text",
    [commitTool(), offerTool()],
  ],
  [
    "a refused commit after the closing one",
    [reply, commitTool(), refusedCommit],
  ],
  [
    "a failed commit after the closing one",
    [reply, commitTool(), commitTool("refused", "commit-2")],
  ],
  [
    "a commit without endTurn after the closing one",
    [reply, commitTool(), nonclosingCommit],
  ],
  [
    "a failed offer after the closing commit",
    [reply, commitTool(), failedOffer],
  ],
  ["an offer and no commit", [reply, offerTool()]],
  ["an offer after a refused commit", [reply, refusedCommit, offerTool()]],
  [
    "an offer after a commit without endTurn",
    [reply, nonclosingCommit, offerTool()],
  ],
  [
    "a blank step after a commit, reply text and an offer",
    [commitTool(), reply, offerTool(), text(" \n ")],
  ],
  [
    "a nonterminating call after a commit, reply text and an offer",
    [commitTool(), reply, offerTool(), compileTool()],
  ],
] as const)(
  "a Ledger batch with %s did not end the turn, so it has no reply",
  (_label, parts) => {
    expect(endingOfTurn([...parts])).toEqual(noReply);
  },
);

test.each([
  [
    "offered answers after the closing commit",
    [reply, commitTool(), offerTool()],
  ],
  [
    "offered answers before the closing commit",
    [reply, offerTool(), commitTool()],
  ],
  [
    "offered answers after a closing commit and then the reply text",
    [commitTool(), reply, offerTool()],
  ],
  ["a closing commit after a failed offer", [reply, failedOffer, commitTool()]],
  // Indistinguishable from the same parts whose one batch was followed by an
  // empty step; read as the turn closing.
  [
    "a nonterminating call before the closing commit",
    [reply, compileTool(), commitTool()],
  ],
  [
    "a nonterminating call between the closing commit and offered answers",
    [reply, commitTool(), compileTool(), offerTool()],
  ],
  [
    "a refused commit between the closing one and offered answers",
    [reply, commitTool(), refusedCommit, offerTool()],
  ],
] as const)("a turn ending on %s replied", (_label, parts) => {
  expect(endingOfTurn([...parts])).toEqual(replied);
});

test("a plain reply, and a turn whose call is still pending, are no missing reply", () => {
  expect(endingOfTurn([text("Hi.")])).toEqual(replied);
  expect(endingOfTurn([readTool("input-available")])).toEqual(replied);
});

test("a turn stopped or failed after an ended tool, or still running, is no missing reply", () => {
  expect(endingOfTurn([readTool()], "aborted")).toEqual([
    "a1",
    { type: "incomplete", reason: "cancelled" },
  ]);
  expect(endingOfTurn([readTool()], "failed")).toEqual([
    "a1",
    { type: "incomplete", reason: "error" },
  ]);
  expect(endingOfTurn([readTool()], "running")).toEqual([
    "a1",
    { type: "running" },
  ]);
});

test("a missing reply shows only while its turn is the last, and not once a later person's turn or local send follows", () => {
  const question = user("u1", "s1");
  const empty = assistant("a1", "s1", [readTool()]);
  const settledFirst = { submissionId: "s1", outcome: "completed" } as const;
  const alone = viewFromObservation(
    observed({ messages: [question, empty], settlements: [settledFirst] }),
  );
  expect(statuses(alone).at(-1)).toEqual(noReply);
  // The same record again keeps the same message.
  const again = viewFromObservation(
    observed({ messages: [question, empty], settlements: [settledFirst] }),
  );
  expect(again.messages[1]).toBe(alone.messages[1]);

  // Another tab's turn, still running, follows it in the record.
  const followed = viewFromObservation(
    observed({
      messages: [question, empty, user("u2", "s2")],
      settlements: [settledFirst],
    }),
  );
  expect(statuses(followed)).toEqual([
    ["u1"],
    ["a1", { type: "complete" }],
    ["u2"],
  ]);
  expect(followed.messages[0]).toBe(alone.messages[0]);

  // This page's own send follows it before the record shows the send.
  expect(
    statuses(
      viewFromObservation(
        observed({ messages: [question, empty], settlements: [settledFirst] }),
        { followedByLocalTurn: true },
      ),
    ).at(-1),
  ).toEqual(replied);
});

// --- A failed turn with no assistant message ---------------------------------

test("a failed submission with no assistant message ends in a failed ending after its person's message, leaving the record's messages as they are", () => {
  const question = user("u1", "s1");
  const record = {
    messages: [question],
    settlements: [{ submissionId: "s1", outcome: "failed" }],
  } as const;
  const view = viewFromObservation(observed(record));
  expect(view.messages).toEqual([
    {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Hello.", state: "done" }],
    },
    {
      id: "s1:ending",
      role: "assistant",
      parts: [],
      status: { type: "incomplete", reason: "error" },
    },
  ]);
  expect(record.messages).toEqual([question]);
  // A repeated observation keeps both messages.
  const again = viewFromObservation(observed(record));
  expect(again.messages[0]).toBe(view.messages[0]);
  expect(again.messages[1]).toBe(view.messages[1]);
  // A later turn leaves it with its own turn.
  expect(
    statuses(
      viewFromObservation(
        observed({
          messages: [question, user("u2", "s2"), assistant("a2", "s2")],
          settlements: [
            { submissionId: "s1", outcome: "failed" },
            { submissionId: "s2", outcome: "completed" },
          ],
        }),
      ),
    ),
  ).toEqual([
    ["u1"],
    ["s1:ending", { type: "incomplete", reason: "error" }],
    ["u2"],
    ["a2", { type: "complete" }],
  ]);
});

test("a failed submission ends only once: on its own assistant message when it has one", () => {
  expect(
    statuses(
      viewFromObservation(
        observed({
          messages: [user("u1", "s1"), assistant("a1", "s1", [])],
          settlements: [{ submissionId: "s1", outcome: "failed" }],
        }),
      ),
    ),
  ).toEqual([["u1"], ["a1", { type: "incomplete", reason: "error" }]]);
});

test.each([
  ["running", undefined],
  ["stopped", "aborted"],
  ["completed", "completed"],
] as const)(
  "a %s submission with no assistant message shows no failed ending",
  (_label, outcome) => {
    expect(
      statuses(
        viewFromObservation(
          observed({
            messages: [user("u1", "s1")],
            settlements:
              outcome === undefined ? [] : [{ submissionId: "s1", outcome }],
          }),
        ),
      ),
    ).toEqual([["u1"]]);
  },
);

test("a failed submission whose person's message is not shown shows no failed ending under another message", () => {
  expect(
    statuses(
      viewFromObservation(
        observed({
          messages: [
            user("u1", "s1"),
            assistant("a1", "s1"),
            { ...user("hidden", "s2"), display: "hidden" },
          ],
          settlements: [
            { submissionId: "s1", outcome: "completed" },
            { submissionId: "s2", outcome: "failed" },
          ],
        }),
      ),
    ),
  ).toEqual([["u1"], ["a1", { type: "complete" }]]);
});

test("a multi-message submission whose reply text is in an earlier assistant message and closes on ledger_commit(endTurn: true) shows no missing-reply notice", () => {
  const closingCommit: RecordedMessage["parts"][number] = {
    type: "dynamic-tool",
    toolName: "ledger_commit",
    toolCallId: "commit-1",
    state: "output-available",
    input: { endTurn: true },
    output: { status: "recorded" },
  };
  expect(
    statuses(
      viewFromObservation(
        observed({
          messages: [
            user("u1", "s1"),
            assistant("a1-step-1", "s1", [
              { type: "text", text: "Recorded the queue claim." },
              {
                type: "dynamic-tool",
                toolName: "readNetOutline",
                toolCallId: "read-1",
                state: "output-available",
                input: {},
                output: {},
              },
            ]),
            assistant("a1-step-2", "s1", [closingCommit]),
          ],
          settlements: [{ submissionId: "s1", outcome: "completed" }],
        }),
      ),
    ),
  ).toEqual([
    ["u1"],
    ["a1-step-1", { type: "complete" }],
    ["a1-step-2", { type: "complete" }],
  ]);
});

test("a closing commit in an earlier assistant message does not close a turn on a later message's offer", () => {
  expect(
    statuses(
      viewFromObservation(
        observed({
          messages: [
            user("u1", "s1"),
            assistant("a1-step-1", "s1", [commitTool()]),
            assistant("a1-step-2", "s1", [reply, offerTool()]),
          ],
          settlements: [{ submissionId: "s1", outcome: "completed" }],
        }),
      ),
    ).at(-1),
  ).toEqual(["a1-step-2", { type: "complete", noReply: true }]);
});

test("negative control: reply text in an earlier unrelated submission does not satisfy a later submission closing on ledger_commit without its own reply text", () => {
  const closingCommit: RecordedMessage["parts"][number] = {
    type: "dynamic-tool",
    toolName: "ledger_commit",
    toolCallId: "commit-2",
    state: "output-available",
    input: { endTurn: true },
    output: { status: "recorded" },
  };
  expect(
    statuses(
      viewFromObservation(
        observed({
          messages: [
            user("u1", "s1"),
            assistant("a1", "s1", [
              { type: "text", text: "Reply for submission 1." },
            ]),
            user("u2", "s2"),
            assistant("a2", "s2", [closingCommit]),
          ],
          settlements: [
            { submissionId: "s1", outcome: "completed" },
            { submissionId: "s2", outcome: "completed" },
          ],
        }),
      ),
    ),
  ).toEqual([
    ["u1"],
    ["a1", { type: "complete" }],
    ["u2"],
    ["a2", { type: "complete", noReply: true }],
  ]);
});
