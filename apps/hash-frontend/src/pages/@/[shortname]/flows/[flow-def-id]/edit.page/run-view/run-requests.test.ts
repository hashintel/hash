import { describe, expect, it } from "vitest";

import { toStepRun } from "@local/hash-isomorphic-utils/flows/run-events";

import { FlowRunStatus } from "../../../../../../../graphql/api-types.gen";
import { canAnswer, getRequestsOfStep, getRunRequests } from "./run-requests";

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

const item = (itemIndex: number): ExternalInputRequestSignal<"decision"> => ({
  ...decision,
  requestId: `approve~${itemIndex}`,
  stepId: `approve~${itemIndex}`,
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
        ...decision,
        raisedAt: "2026-12-10T10:00:00Z",
        decision: { choice: "rejected", comment: "Not yet" },
        resolvedBy: alice,
        resolvedAt: "2026-12-10T10:03:00Z",
        open: false,
      },
      { ...question, raisedAt: "2026-12-10T10:02:00Z", open: true },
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
      getRunRequests(finished).map(({ resolvedAt, open }) => [
        !!resolvedAt,
        open,
      ]),
    ).toEqual([
      [true, false],
      [false, false],
    ]);
  });

  it("closes a request the run stopped waiting on, with why, and leaves the others of its step open", () => {
    const requests = getRunRequests([
      requested("2026-12-10T10:00:00Z", item(0)),
      requested("2026-12-10T10:00:01Z", item(1)),
      {
        ...at("2026-12-10T10:10:00Z"),
        kind: "inputClosed",
        requestStepRun: toStepRun("approve~0"),
        requestId: "approve~0",
        reason: "expired",
      },
    ]);

    expect(
      requests.map(({ stepId, open, closed }) => [stepId, open, closed]),
    ).toEqual([
      [
        "approve~0",
        false,
        { reason: "expired", closedAt: "2026-12-10T10:10:00Z" },
      ],
      ["approve~1", true, undefined],
    ]);
  });

  it("leaves out an answer whose request isn't in the events", () => {
    expect(
      getRunRequests([
        {
          ...at("2026-12-10T10:01:00Z"),
          kind: "inputResolved",
          requestId: "unknown",
          response: {
            requestId: "unknown",
            type: "human-input",
            data: { answers: ["Yes"] },
            resolvedBy: alice,
          },
        },
      ]),
    ).toEqual([]);
  });

  /* A response is recorded as its sender gave it, whatever its type says. */
  it("closes a question answered with a decision's data, with no answers to show", () => {
    const [request] = getRunRequests([
      requested("2026-12-10T10:00:00Z", question),
      {
        ...at("2026-12-10T10:01:00Z"),
        kind: "inputResolved",
        requestId: question.requestId,
        response: {
          requestId: question.requestId,
          type: "decision",
          data: { choice: "approved" },
          resolvedBy: alice,
        },
      },
    ]);

    expect(request).toMatchObject({ resolvedBy: alice, open: false });
    expect(request?.answers).toBeUndefined();
  });
});

describe("getRequestsOfStep", () => {
  it("lists a step's requests by item, whenever each was asked, and leaves out other steps'", () => {
    const requests = getRunRequests([
      requested("2026-12-10T10:00:00Z", item(10)),
      requested("2026-12-10T10:00:01Z", decision),
      requested("2026-12-10T10:00:02Z", item(2)),
      requested("2026-12-10T10:00:03Z", item(0)),
    ]);

    expect(
      getRequestsOfStep(
        requests,
        new Set(["approve~0", "approve~2", "approve~10"]),
      ).map(({ stepId }) => stepId),
    ).toEqual(["approve~0", "approve~2", "approve~10"]);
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
