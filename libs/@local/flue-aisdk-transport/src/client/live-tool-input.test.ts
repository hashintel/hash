import { expect, test } from "vitest";

import {
  acceptLiveToolEvent,
  admitLiveToolInputs,
  beginLiveToolConnection,
  emptyLiveToolInputs,
} from "./live-tool-input";

import type { LiveToolEvent } from "../shared/live-tool-event";
import type { LiveToolInputs } from "./live-tool-input";

const correlation = { instanceId: "instance-1", v: 1 } as const;

const start = (
  sequence: number,
  toolCallId: string,
  turnId = "turn-1",
  submissionId = "submission-1",
): LiveToolEvent => ({
  ...correlation,
  kind: "tool-input-start",
  sequence,
  submissionId,
  turnId,
  toolCallId,
  toolName: "readNetOutline",
});

const delta = (
  sequence: number,
  toolCallId: string,
  inputTextDelta: string,
  turnId = "turn-1",
  submissionId = "submission-1",
): LiveToolEvent => ({
  ...correlation,
  kind: "tool-input-delta",
  sequence,
  submissionId,
  turnId,
  toolCallId,
  toolName: "readNetOutline",
  inputTextDelta,
});

const accept = (events: readonly LiveToolEvent[], from = emptyLiveToolInputs) =>
  events.reduce<LiveToolInputs>(acceptLiveToolEvent, from);

const inputTexts = (inputs: LiveToolInputs) =>
  Object.fromEntries(
    [...inputs.pending.values()].map((input) => [
      input.toolCallId,
      input.inputText,
    ]),
  );

test("gathers a call's input in order and drops a replayed event", () => {
  const inputs = accept([
    start(0, "call-1"),
    delta(1, "call-1", '{"ti'),
    delta(2, "call-1", 'tle":'),
    delta(1, "call-1", '{"ti'),
  ]);
  expect(inputTexts(inputs)).toEqual({ "call-1": '{"title":' });
  expect(inputs.pending.get("call-1")).toMatchObject({
    submissionId: "submission-1",
    turnId: "turn-1",
    toolName: "readNetOutline",
  });
});

test("expires a call's input once the record holds it, and ignores its later input", () => {
  const streaming = accept([start(0, "call-1"), delta(1, "call-1", "{")]);
  const admitted = admitLiveToolInputs(streaming, {
    toolCallIds: new Set(["call-1"]),
    settledSubmissionIds: new Set(),
  });
  expect(inputTexts(admitted)).toEqual({});
  expect(inputTexts(accept([delta(2, "call-1", "}")], admitted))).toEqual({});
});

const turnFinished = (sequence: number, turnId = "turn-1"): LiveToolEvent => ({
  ...correlation,
  kind: "turn-finished",
  sequence,
  submissionId: "submission-1",
  turnId,
});

const holding = (...toolCallIds: string[]) => ({
  toolCallIds: new Set(toolCallIds),
  settledSubmissionIds: new Set<string>(),
});

test("keeps a finished turn's input until the record holds its call", () => {
  const finished = admitLiveToolInputs(
    accept([start(0, "call-1"), delta(1, "call-1", "{}"), turnFinished(2)]),
    holding(),
  );
  expect(inputTexts(finished)).toEqual({ "call-1": "{}" });
  expect(inputTexts(admitLiveToolInputs(finished, holding("call-1")))).toEqual(
    {},
  );
});

test("drops a superseded attempt's input once the record holds a call started after its turn finished", () => {
  const retried = accept([
    start(0, "superseded"),
    delta(1, "superseded", "{"),
    turnFinished(2),
    start(3, "replacement", "turn-2"),
  ]);
  expect(inputTexts(admitLiveToolInputs(retried, holding()))).toEqual({
    superseded: "{",
    replacement: "",
  });
  expect(
    inputTexts(admitLiveToolInputs(retried, holding("replacement"))),
  ).toEqual({});
});

test("drops a superseded attempt's input when the record holds the replacement before the live channel starts it", () => {
  const finished = accept([
    start(0, "superseded"),
    delta(1, "superseded", "{"),
    turnFinished(2),
  ]);
  const recordAhead = admitLiveToolInputs(finished, holding("replacement"));
  expect(inputTexts(recordAhead)).toEqual({ superseded: "{" });
  expect(
    inputTexts(accept([start(3, "replacement", "turn-2")], recordAhead)),
  ).toEqual({});
});

test("keeps a finished turn's input when the record holds only a call started before the turn finished", () => {
  const finished = accept([
    start(0, "call-a"),
    start(1, "call-b"),
    delta(2, "call-b", "{"),
    turnFinished(3),
  ]);
  expect(inputTexts(admitLiveToolInputs(finished, holding("call-a")))).toEqual({
    "call-b": "{",
  });
});

test("drops a submission's input once it settles, by the record or the live stream", () => {
  const streaming = accept([start(0, "call-1"), delta(1, "call-1", "{")]);
  expect(
    inputTexts(
      admitLiveToolInputs(streaming, {
        toolCallIds: new Set(),
        settledSubmissionIds: new Set(["submission-1"]),
      }),
    ),
  ).toEqual({});
  const finished = accept(
    [
      {
        ...correlation,
        kind: "submission-finished",
        sequence: 2,
        submissionId: "submission-1",
        outcome: "aborted",
      },
      delta(3, "call-1", "}"),
    ],
    streaming,
  );
  expect(inputTexts(finished)).toEqual({});
});

test("keeps its identity when the record changes nothing", () => {
  const streaming = accept([start(0, "call-1")]);
  const facts = {
    toolCallIds: new Set<string>(),
    settledSubmissionIds: new Set<string>(),
  };
  expect(admitLiveToolInputs(streaming, facts)).toBe(streaming);
});

test("shows no input for a call whose start the connection never gave, and shows a call it starts later", () => {
  // A first attach mid-call: the server no longer keeps the call's start.
  const attached = accept([
    delta(40, "call-1", '"Queue"}'),
    delta(41, "call-1", "]"),
  ]);
  expect(inputTexts(attached)).toEqual({});
  expect(
    inputTexts(
      accept([start(42, "call-2"), delta(43, "call-2", "{")], attached),
    ),
  ).toEqual({ "call-2": "{" });
});

test("a new connection whose replay misses a call's start hides that call's input rather than joining it to the old prefix", () => {
  const first = accept([start(0, "call-1"), delta(1, "call-1", '{"name":')]);
  // The replay lost the start and the delta after the old prefix.
  const reconnected = accept(
    [delta(9, "call-1", "}")],
    beginLiveToolConnection(first, "submission-1"),
  );
  expect(inputTexts(reconnected)).toEqual({});
});

test("a new connection whose replay covers a call rebuilds its input exactly, whatever sequences the earlier connection took", () => {
  const first = accept([start(7, "call-1"), delta(8, "call-1", '{"name":')]);
  const replay = [
    start(0, "call-1"),
    delta(1, "call-1", '{"name":'),
    delta(2, "call-1", '"Queue"}'),
  ];
  // The server's counter started again, below what the first connection took.
  expect(
    inputTexts(accept(replay, beginLiveToolConnection(first, "submission-1"))),
  ).toEqual({ "call-1": '{"name":"Queue"}' });
  // The same sequences as before replay in full, not after the old prefix.
  expect(
    inputTexts(
      accept(
        [
          start(7, "call-1"),
          delta(8, "call-1", '{"name":'),
          delta(9, "call-1", '"Queue"}'),
        ],
        beginLiveToolConnection(first, "submission-1"),
      ),
    ),
  ).toEqual({ "call-1": '{"name":"Queue"}' });
});

test("a new connection drops only its own submission's input, keeps the record's calls admitted, and changes nothing when there is nothing to drop", () => {
  const streaming = admitLiveToolInputs(
    accept([
      start(0, "call-1"),
      delta(1, "call-1", "{"),
      start(2, "call-2", "turn-1", "submission-2"),
      delta(3, "call-2", "[", "turn-1", "submission-2"),
      start(4, "held"),
    ]),
    holding("held"),
  );
  const reconnected = beginLiveToolConnection(streaming, "submission-1");
  expect(inputTexts(reconnected)).toEqual({ "call-2": "[" });
  expect(
    inputTexts(accept([start(0, "held"), delta(1, "held", "{")], reconnected)),
  ).toEqual({ "call-2": "[" });
  expect(beginLiveToolConnection(reconnected, "submission-1")).toBe(
    reconnected,
  );
});
