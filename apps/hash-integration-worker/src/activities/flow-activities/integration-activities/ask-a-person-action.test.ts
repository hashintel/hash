import { describe, expect, it, vi } from "vitest";

import {
  createAskAPersonAction,
  getAskAPersonRequest,
} from "./ask-a-person-action.js";

import type {
  ActorEntityUuid,
  EntityId,
  UserId,
} from "@blockprotocol/type-system";

const runActor = "00000000-0000-4000-8000-0000000000a1" as UserId;

const mocks = vi.hoisted(() => ({ queryEntities: vi.fn(), signal: vi.fn() }));
vi.mock("@local/hash-graph-sdk/entity", () => ({
  queryEntities: mocks.queryEntities,
}));
vi.mock("../shared/get-integration-flow-context.js", () => ({
  getFlowContext: () => ({
    userAuthentication: { actorId: runActor },
    workflowId: "run",
    runId: "execution",
    stepId: "ask",
  }),
  getTemporalClient: () => ({
    workflow: { getHandle: () => ({ signal: mocks.signal }) },
  }),
}));
vi.mock("@local/hash-backend-utils/flows/payload-storage", () => ({
  getStorageProvider: vi.fn(),
  resolvePayloadValue: (_context: unknown, _kind: string, value: unknown) =>
    value,
}));
vi.mock("@temporalio/activity", () => ({
  Context: { current: () => ({ log: { info: vi.fn() } }) },
}));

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

it("looks up assignees across pages and raises a decision expiring seven days from the activity clock", async () => {
  vi.useFakeTimers({ now: new Date("2026-01-03T08:30:00Z") });
  try {
    const bobEntity = `${bob}~${bob}` as EntityId;
    const carolEntity = `${carol}~${carol}` as EntityId;
    const resultPage = (entityId: EntityId, cursor: string | null) => ({
      entities: [{ metadata: { recordId: { entityId } } }],
      cursor,
    });
    mocks.queryEntities
      .mockResolvedValueOnce(resultPage(bobEntity, "second-page"))
      .mockResolvedValueOnce(resultPage(carolEntity, null));
    const action = createAskAPersonAction({ graphApiClient: {} as never });
    await action({
      inputs: [
        { inputName: "question", payload: { kind: "Text", value: "Approve?" } },
        {
          inputName: "assignees",
          payload: { kind: "EntityId", value: [bobEntity, carolEntity] },
        },
      ],
    });
    expect(mocks.queryEntities).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ cursor: "second-page" }),
    );
    expect(mocks.signal).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        assignees: [bob, carol],
        expiresAt: "2026-01-10T08:30:00.000Z",
      }),
    );
  } finally {
    vi.useRealTimers();
  }
});
