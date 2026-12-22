import { describe, expect, it } from "vitest";

import { getAcceptedDecision, getDecisionOutputs } from "./decision-request.js";

import type {
  ExternalInputRequestSignal,
  ExternalInputResponseSignal,
} from "./types.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";

const alice = "00000000-0000-4000-8000-0000000000a1" as ActorEntityUuid;
const bob = "00000000-0000-4000-8000-0000000000b2" as ActorEntityUuid;
const carol = "00000000-0000-4000-8000-0000000000c3" as ActorEntityUuid;

const requestId = "a420afc6-cc65-418e-8053-d093a23f54da";

const request: ExternalInputRequestSignal<"decision"> = {
  requestId,
  stepId: "approve",
  type: "decision",
  data: {
    question: "Send this email?",
    choices: [
      { value: "approved", label: "Send it" },
      { value: "rejected", label: "Don't send" },
    ],
  },
  assignees: [alice, bob],
};

const answer = (
  choice: string,
  resolvedBy: ActorEntityUuid,
): ExternalInputResponseSignal<"decision"> => ({
  requestId,
  type: "decision",
  data: { choice, comment: "Looks fine" },
  resolvedBy,
});

describe("getAcceptedDecision", () => {
  it("accepts any of the request's choices from any of its assignees", () => {
    expect(getAcceptedDecision(request, answer("approved", alice))).toEqual(
      answer("approved", alice),
    );
    expect(getAcceptedDecision(request, answer("rejected", bob))).toEqual(
      answer("rejected", bob),
    );
  });

  it.each(["maybe", "Send it"])(
    "rejects %o from an assignee, as it isn't the value of a choice",
    (choice) => {
      expect(getAcceptedDecision(request, answer(choice, alice))).toBeNull();
    },
  );

  it("rejects a listed choice from someone who isn't an assignee", () => {
    expect(getAcceptedDecision(request, answer("approved", carol))).toBeNull();
  });

  it("rejects every answer when the request has no assignees", () => {
    const { assignees: _, ...unassigned } = request;

    expect(
      getAcceptedDecision(unassigned, answer("approved", alice)),
    ).toBeNull();
  });

  /* Answers reach the workflow from outside the workers unchecked, and a throw there would stall the run. */
  it.each([
    ["no data", undefined],
    ["a comment that isn't text", { choice: "approved", comment: { a: 1 } }],
  ])("rejects an answer with %s, without throwing", (_, data) => {
    expect(
      getAcceptedDecision(request, {
        ...answer("approved", alice),
        data,
      } as unknown as ExternalInputResponseSignal),
    ).toBeNull();
  });

  it("rejects an answer to another request", () => {
    expect(
      getAcceptedDecision(
        { ...request, requestId: "another" },
        answer("approved", alice),
      ),
    ).toBeNull();
  });
});

describe("getDecisionOutputs", () => {
  it("gives only the chosen path, with its label, and the user who answered as an entity of their own web", () => {
    expect(getDecisionOutputs(request, answer("rejected", bob))).toEqual([
      {
        outputName: "rejected",
        payload: { kind: "Text", value: "Don't send" },
      },
      { outputName: "comment", payload: { kind: "Text", value: "Looks fine" } },
      {
        outputName: "reviewer",
        payload: { kind: "EntityId", value: `${bob}~${bob}` },
      },
    ]);
  });

  it("gives no comment for one that is only space", () => {
    const outputs = getDecisionOutputs(request, {
      ...answer("approved", alice),
      data: { choice: "approved", comment: "  " },
    });

    expect(outputs.map(({ outputName }) => outputName)).toEqual([
      "approved",
      "reviewer",
    ]);
  });
});
