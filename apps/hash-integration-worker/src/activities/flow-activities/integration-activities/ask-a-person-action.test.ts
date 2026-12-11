import { describe, expect, it } from "vitest";

import { getAskAPersonRequest } from "./ask-a-person-action.js";

import type {
  ActorEntityUuid,
  EntityId,
  UserId,
} from "@blockprotocol/type-system";

const runActor = "00000000-0000-4000-8000-0000000000a1" as UserId;
const bob = "00000000-0000-4000-8000-0000000000b2" as ActorEntityUuid;
const carol = "00000000-0000-4000-8000-0000000000c3" as ActorEntityUuid;
const lead =
  "00000000-0000-4000-8000-0000000000d4~00000000-0000-4000-8000-0000000000e5" as EntityId;

const expiresAt = new Date("2026-12-18T12:00:00.000Z");

describe("getAskAPersonRequest", () => {
  it("asks the user the run acts for when no one is named", () => {
    expect(
      getAskAPersonRequest({
        stepRunId: "approve~1",
        question: "Send this email?",
        context: "   ",
        entityIds: [],
        assignees: [],
        runActorId: runActor,
        expiresAt,
      }),
    ).toEqual({
      requestId: "approve~1",
      stepId: "approve~1",
      type: "decision",
      data: {
        question: "Send this email?",
        choices: [
          { value: "approved", label: "Approved" },
          { value: "rejected", label: "Rejected" },
        ],
      },
      assignees: [runActor],
      expiresAt: "2026-12-18T12:00:00.000Z",
    });
  });

  it("asks only the people named, each once, and not the run's user", () => {
    const request = getAskAPersonRequest({
      stepRunId: "approve",
      question: "Send this email?",
      context: "Hi Dana, ...",
      entityIds: [lead, lead],
      assignees: [bob, carol, bob],
      runActorId: runActor,
      expiresAt,
    });

    expect(request.assignees).toEqual([bob, carol]);
    expect(request.data).toMatchObject({
      context: "Hi Dana, ...",
      entityIds: [lead],
    });
  });
});
