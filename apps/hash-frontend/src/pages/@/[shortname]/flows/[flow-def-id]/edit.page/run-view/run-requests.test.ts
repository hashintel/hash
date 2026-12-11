import { describe, expect, it } from "vitest";

import { toStepRun } from "@local/hash-isomorphic-utils/flows/run-events";

import { FlowRunStatus } from "../../../../../../../graphql/api-types.gen";
import { canAnswer, getAnswerText, getRunRequests } from "./run-requests";

import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { FlowRunEvent } from "@local/hash-isomorphic-utils/flows/run-events";
import type { ExternalInputRequestSignal } from "@local/hash-isomorphic-utils/flows/types";

const alice = "00000000-0000-4000-8000-0000000000a1" as ActorEntityUuid;
const bob = "00000000-0000-4000-8000-0000000000b2" as ActorEntityUuid;

const question: ExternalInputRequestSignal<"human-input"> = {
  requestId: "question",
  stepId: "research~2",
  type: "human-input",
  data: { questions: ["Which HASH?"] },
};

const decision: ExternalInputRequestSignal<"decision"> = {
  requestId: "decision",
  stepId: "approve",
  type: "decision",
  data: {
    question: "Send it?",
    choices: [
      { value: "approved", label: "Approved" },
      { value: "rejected", label: "Rejected" },
    ],
  },
  assignees: [alice],
};

let position = 0;

/** Where and when an event happened: each made is after the one before. */
const at = (occurredAt: string) => {
  position += 1;

  return { position: `${position}.0`, occurredAt };
};

const requested = (
  occurredAt: string,
  request: ExternalInputRequestSignal,
): FlowRunEvent => ({
  ...at(occurredAt),
  kind: "inputRequested",
  stepRun: toStepRun(request.stepId),
  request,
});

describe("getRunRequests", () => {
  const events: FlowRunEvent[] = [
    requested("2026-12-10T10:00:00Z", decision),
    requested("2026-12-10T10:01:00Z", {
      requestId: "pages",
      stepId: "fetch",
      type: "get-urls-html-content",
      data: { urls: ["https://hash.ai"] },
    }),
    requested("2026-12-10T10:02:00Z", question),
    {
      ...at("2026-12-10T10:03:00Z"),
      kind: "inputResolved",
      requestId: "decision",
      response: {
        requestId: "decision",
        type: "decision",
        data: { choice: "rejected", comment: "Not yet" },
        resolvedBy: alice,
      },
    },
    /* A second answer to an answered request isn't the one it took. */
    {
      ...at("2026-12-10T10:04:00Z"),
      kind: "inputResolved",
      requestId: "decision",
      response: {
        requestId: "decision",
        type: "decision",
        data: { choice: "approved" },
        resolvedBy: alice,
      },
    },
  ];

  it("lists the requests to people in the order asked, each with the first answer it took", () => {
    expect(getRunRequests(events)).toEqual([
      {
        request: decision,
        raisedAt: "2026-12-10T10:00:00Z",
        answer: {
          said: { type: "decision", choice: "rejected", comment: "Not yet" },
          resolvedBy: alice,
          resolvedAt: "2026-12-10T10:03:00Z",
        },
        open: false,
      },
      {
        request: question,
        raisedAt: "2026-12-10T10:02:00Z",
        answer: null,
        open: true,
      },
    ]);
  });

  it("leaves no request open once the run has finished", () => {
    const finished: FlowRunEvent[] = [
      ...events,
      {
        ...at("2026-12-10T10:05:00Z"),
        kind: "runFinished",
        status: FlowRunStatus.Cancelled,
      },
    ];

    expect(
      getRunRequests(finished).map(({ answer, open }) => [!!answer, open]),
    ).toEqual([
      [true, false],
      [false, false],
    ]);
  });
});

describe("an answer recorded in a form its request doesn't take", () => {
  /* A response is recorded as its sender gave it, whatever its type says. */
  it.each([
    ["no answers", { type: "human-input", data: {} }],
    [
      "answers that aren't a list",
      { type: "human-input", data: { answers: "Yes" } },
    ],
    [
      "an answer that isn't text",
      { type: "human-input", data: { answers: ["Yes", 2] } },
    ],
    ["no data", { type: "human-input", data: null }],
    ["a decision", { type: "decision", data: { choice: "approved" } }],
  ])("closes its question without showing what was said: %s", (_, response) => {
    const [runRequest] = getRunRequests([
      requested("2026-12-10T10:00:00Z", question),
      {
        ...at("2026-12-10T10:01:00Z"),
        kind: "inputResolved",
        requestId: question.requestId,
        response: {
          requestId: question.requestId,
          resolvedBy: alice,
          ...response,
        },
      } as FlowRunEvent,
    ]);

    expect(runRequest).toMatchObject({
      answer: { said: null, resolvedBy: alice },
      open: false,
    });
    expect(getAnswerText(runRequest!)).toBe("Answer can't be shown");
  });

  it("shows a well-formed answer to the same question", () => {
    const [runRequest] = getRunRequests([
      requested("2026-12-10T10:00:00Z", question),
      {
        ...at("2026-12-10T10:01:00Z"),
        kind: "inputResolved",
        requestId: question.requestId,
        response: {
          requestId: question.requestId,
          type: "human-input",
          data: { answers: ["The one in Berlin"] },
          resolvedBy: alice,
        },
      },
    ]);

    expect(runRequest?.answer?.said).toEqual({
      type: "human-input",
      answers: ["The one in Berlin"],
    });
    expect(getAnswerText(runRequest!)).toBe("The one in Berlin");
  });
});

describe("canAnswer", () => {
  it("takes answers to a request with assignees only from them", () => {
    expect(canAnswer(decision, alice)).toBe(true);
    expect(canAnswer(decision, bob)).toBe(false);
    expect(canAnswer({ ...question, assignees: [bob] }, alice)).toBe(false);
  });

  it("takes answers to a question without assignees from anyone, and to a decision without them from no one", () => {
    expect(canAnswer(question, bob)).toBe(true);
    expect(canAnswer({ ...decision, assignees: undefined }, alice)).toBe(false);
  });
});
