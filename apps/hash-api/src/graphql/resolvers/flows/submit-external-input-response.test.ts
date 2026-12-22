import { beforeEach, describe, expect, it, vi } from "vitest";

import { FlowRunStatus } from "@local/hash-isomorphic-utils/graphql/api-types.gen";

import { submitExternalInputResponse } from "./submit-external-input-response";

import type { EntityId } from "@blockprotocol/type-system";
import type {
  ExternalInputRequest,
  ExternalInputResponseSignal,
  ExternalInputResponseWithoutUser,
} from "@local/hash-isomorphic-utils/flows/types";

const mocks = vi.hoisted(() => ({
  getFlowRunEntityById: vi.fn(),
  signal:
    vi.fn<
      (signal: unknown, response: ExternalInputResponseSignal) => Promise<void>
    >(),
}));

vi.mock(
  "@local/hash-backend-utils/flows/shared/get-flow-run-entity-by-id",
  () => ({
    getFlowRunEntityById: mocks.getFlowRunEntityById,
  }),
);

const decisionRequest: ExternalInputRequest = {
  requestId: "approve",
  stepId: "1",
  type: "decision",
  data: {
    question: "Send the email?",
    choices: [
      { value: "send", label: "Send" },
      { value: "skip", label: "Skip" },
    ],
  },
  assignees: ["reviewer" as never],
  raisedAt: "2026-12-10T10:00:00.000Z",
};

const humanInputRequest: ExternalInputRequest = {
  requestId: "question",
  stepId: "2",
  type: "human-input",
  data: { questions: ["Which company?"] },
  raisedAt: "2026-12-10T10:01:00.000Z",
};

/** The entity of a run in `web` started by `user`, naming the workflow `workflow-1`, with the requests it holds open. */
const flowRunEntity = ({
  status = FlowRunStatus.Running,
  openInputRequests = [decisionRequest, humanInputRequest],
} = {}) => ({
  entityId: "web~run",
  metadata: {
    recordId: { entityId: "web~run" },
    provenance: { createdById: "user" },
  },
  properties: {
    "https://hash.ai/@h/types/property-type/workflow-id/": "workflow-1",
    "https://hash.ai/@h/types/property-type/status/": status,
    "https://hash.ai/@h/types/property-type/started-at/":
      "2026-12-10T09:00:00.000Z",
    "https://hash.ai/@h/types/property-type/open-input-request/":
      openInputRequests,
  },
});

const decision = (choice: string): ExternalInputResponseWithoutUser => ({
  requestId: "approve",
  type: "decision",
  data: { choice },
});

describe("submitExternalInputResponse", () => {
  beforeEach(() => {
    mocks.signal.mockReset();
    mocks.getFlowRunEntityById.mockResolvedValue(flowRunEntity());
  });

  const submit = (
    actorId: string,
    response: ExternalInputResponseWithoutUser,
    expectedExecutionId?: string,
  ) =>
    submitExternalInputResponse(
      {},
      { flowRunEntityId: "web~run" as EntityId, response, expectedExecutionId },
      {
        authentication: { actorId },
        dataSources: { graphApi: {}, uploadProvider: {} },
        temporal: {
          workflow: {
            getHandle: (_workflowId: string, runId?: string) => ({
              /* What `startFlow` recorded of the workflow: the run's web, and the user who started it. */
              describe: () =>
                Promise.resolve({
                  runId: "current",
                  memo: { webId: "web", userAccountId: "user" },
                }),
              signal:
                runId === "current"
                  ? mocks.signal
                  : () => {
                      throw new Error("Unpinned signal");
                    },
            }),
          },
        },
      } as never,
      {} as never,
    );

  it("refuses a decision from someone not asked, even one naming an assignee as its sender, and signals nothing", async () => {
    const claimingToBeTheReviewer = {
      ...decision("send"),
      resolvedBy: "reviewer",
    };

    await expect(submit("user", claimingToBeTheReviewer)).rejects.toThrow(
      "Only the people asked",
    );

    expect(mocks.signal).not.toHaveBeenCalled();
  });

  it("refuses a decision that names no assignees, from anyone, and signals nothing", async () => {
    const { assignees: _, ...unassigned } = decisionRequest;
    mocks.getFlowRunEntityById.mockResolvedValue(
      flowRunEntity({ openInputRequests: [unassigned] }),
    );

    await expect(submit("user", decision("send"))).rejects.toThrow(
      "Only the people asked",
    );

    expect(mocks.signal).not.toHaveBeenCalled();
  });

  it("signals an assignee's decision as theirs", async () => {
    const forgedTime = { ...decision("send"), submittedAt: 0 };
    await submit("reviewer", forgedTime, "current");

    expect(mocks.signal).toHaveBeenCalledWith(expect.anything(), {
      ...decision("send"),
      resolvedBy: "reviewer",
      submittedAt: expect.any(Number),
    });
    expect(mocks.signal.mock.calls[0]?.[1].submittedAt).toBeGreaterThan(0);
  });

  it("refuses an expired decision even if the caller supplies an earlier submission time", async () => {
    mocks.getFlowRunEntityById.mockResolvedValue(
      flowRunEntity({
        openInputRequests: [
          { ...decisionRequest, expiresAt: new Date(1).toISOString() },
        ],
      }),
    );
    const response = { ...decision("send"), submittedAt: 0 };
    await expect(submit("reviewer", response)).rejects.toThrow("has expired");
    expect(mocks.signal).not.toHaveBeenCalled();
  });

  it("refuses a choice the request doesn't list", async () => {
    await expect(submit("reviewer", decision("Send"))).rejects.toThrow(
      "doesn't accept this answer",
    );

    expect(mocks.signal).not.toHaveBeenCalled();
  });

  it("refuses an answer whose data isn't what its type requires", async () => {
    const answersAsText = {
      requestId: "question",
      type: "human-input",
      data: { answers: "HASH" },
    } as unknown as ExternalInputResponseWithoutUser;

    await expect(submit("viewer", answersAsText)).rejects.toThrow(
      "doesn't accept this answer",
    );

    expect(mocks.signal).not.toHaveBeenCalled();
  });

  it("refuses a decision from before a reset even when the request id is reused", async () => {
    await expect(
      submit("reviewer", decision("send"), "previous"),
    ).rejects.toThrow("run was reset");

    expect(mocks.signal).not.toHaveBeenCalled();
  });

  it("refuses a response to a run that has ended", async () => {
    mocks.getFlowRunEntityById.mockResolvedValue(
      flowRunEntity({ status: FlowRunStatus.Completed }),
    );

    await expect(submit("reviewer", decision("send"))).rejects.toThrow(
      "isn't running",
    );

    expect(mocks.signal).not.toHaveBeenCalled();
  });

  it("refuses a response to a request that isn't open", async () => {
    mocks.getFlowRunEntityById.mockResolvedValue(
      flowRunEntity({ openInputRequests: [humanInputRequest] }),
    );

    await expect(submit("reviewer", decision("send"))).rejects.toThrow(
      "no open decision request",
    );

    expect(mocks.signal).not.toHaveBeenCalled();
  });

  it("refuses an answer once the request has expired, and takes one until then", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-14T12:00:00.000Z") });
    const expiringAt = (expiresAt: string) =>
      mocks.getFlowRunEntityById.mockResolvedValue(
        flowRunEntity({
          openInputRequests: [{ ...decisionRequest, expiresAt }],
        }),
      );

    try {
      expiringAt("2026-12-14T12:00:00.000Z");
      await expect(submit("reviewer", decision("send"))).rejects.toThrow(
        "has expired",
      );
      expect(mocks.signal).not.toHaveBeenCalled();

      expiringAt("2026-12-14T12:00:01.000Z");
      await submit("reviewer", decision("send"));
      expect(mocks.signal).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("signals an answer to a request without assignees as its sender's", async () => {
    const answer: ExternalInputResponseWithoutUser = {
      requestId: "question",
      type: "human-input",
      data: { answers: ["HASH"] },
    };

    await submit("viewer", answer);

    expect(mocks.signal).toHaveBeenCalledWith(expect.anything(), {
      ...answer,
      resolvedBy: "viewer",
      submittedAt: expect.any(Number),
    });
  });
});
