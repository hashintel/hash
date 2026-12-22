import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StatusCode } from "@local/status";

import { setInputRequestHandlers } from "./input-requests.js";

import type { SaveOpenInputRequestsParams } from "../shared/save-open-input-requests.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type {
  ExternalInputRequestSignal,
  ExternalInputResponseSignal,
} from "@local/hash-isomorphic-utils/flows/types";
import type * as workflow from "@temporalio/workflow";

const temporal = vi.hoisted(() => ({
  setHandler: vi.fn<(signal: { name: string }, handler: unknown) => void>(),
  condition: vi.fn(),
  patched: vi.fn(),
  save: vi.fn<(update: SaveOpenInputRequestsParams) => Promise<void>>(),
}));

vi.mock("@temporalio/workflow", async (importOriginal) => ({
  ...(await importOriginal<typeof workflow>()),
  setHandler: temporal.setHandler,
  condition: temporal.condition,
  patched: temporal.patched,
  proxyActivities: () => ({ saveOpenInputRequestsActivity: temporal.save }),
  workflowInfo: () => ({ workflowId: "run" }),
  proxySinks: () => ({ sentry: { captureException: vi.fn() } }),
  upsertMemo: vi.fn(),
}));

const actorId = "00000000-0000-4000-8000-000000000001" as ActorEntityUuid;
const deadline = Date.parse("2026-01-01T10:00:00Z");
const request = (
  requestId: string,
): ExternalInputRequestSignal<"decision"> => ({
  type: "decision",
  stepId: requestId,
  requestId,
  assignees: [actorId],
  expiresAt: new Date(deadline).toISOString(),
  data: { question: "Continue?", choices: [{ value: "yes", label: "Yes" }] },
});

const start = () => {
  const handlers = setInputRequestHandlers({ userAuthentication: { actorId } });
  const callback = (name: string) => {
    const registration = temporal.setHandler.mock.calls.find(
      ([signal]) => signal.name === name,
    );
    if (!registration) {
      throw new Error(`Missing handler for ${name}`);
    }
    return registration[1];
  };
  return {
    ...handlers,
    open: callback("externalInputRequest") as (
      signal: ExternalInputRequestSignal,
    ) => void,
    answer: callback("externalInputResponse") as (
      signal: ExternalInputResponseSignal,
    ) => void,
  };
};

describe("saving open requests and accepting answers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    temporal.patched.mockReturnValue(true);
    temporal.save.mockResolvedValue(undefined);
    vi.spyOn(Date, "now").mockReturnValue(deadline - 1000);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves each new request once and only its ID when it closes", async () => {
    const run = start();
    for (const id of ["first", "second"]) {
      const decision = request(id);
      decision.data.context = "界".repeat(400_000);
      run.open(decision);
    }
    run.closeRequest("first", "expired");
    await vi.waitFor(() => expect(temporal.save).toHaveBeenCalledTimes(3));
    const updates = temporal.save.mock.calls.map(([update]) => update);
    expect(updates).toMatchObject([
      { change: { opened: { requestId: "first" } } },
      { change: { opened: { requestId: "second" } } },
      { change: { removedRequestId: "first" } },
    ]);
    for (const update of updates) {
      expect(Buffer.byteLength(JSON.stringify(update))).toBeLessThan(
        2 * 1024 * 1024,
      );
    }
  });

  it("ignores a decision request that arrives after its step failed", async () => {
    const run = start();
    run.closeRequest("failed", "stepFailed");
    run.open(request("failed"));
    run.open(request("still-running"));
    await vi.waitFor(() => expect(temporal.save).toHaveBeenCalled());
    expect(temporal.save.mock.calls.map(([update]) => update)).toMatchObject([
      { change: { opened: { requestId: "still-running" } } },
    ]);
  });

  it("replays a large pre-decision research snapshot with one activity", async () => {
    temporal.patched.mockReturnValue(false);
    const run = start();
    for (const requestId of ["a", "b"]) {
      run.open({
        type: "human-input",
        stepId: requestId,
        requestId,
        data: { questions: ["a".repeat(550_000)] },
      });
    }
    await vi.waitFor(() => expect(temporal.save).toHaveBeenCalled());
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    expect(temporal.save).toHaveBeenCalledTimes(1);
    expect(temporal.save.mock.calls[0]?.[0]).toMatchObject({
      openInputRequests: [{ requestId: "b" }, { requestId: "a" }],
    });
  });

  it.each([
    { submittedAt: deadline - 1, code: StatusCode.Ok },
    { submittedAt: deadline, code: StatusCode.DeadlineExceeded },
    { submittedAt: undefined, code: StatusCode.DeadlineExceeded },
  ])(
    "handles a signal stamped $submittedAt in the task that fires the deadline timer",
    async ({ submittedAt, code }) => {
      const run = start();
      run.open(request("approval"));
      temporal.condition.mockImplementationOnce(() => {
        vi.mocked(Date.now).mockReturnValue(deadline + 1000);
        run.answer({
          type: "decision",
          requestId: "approval",
          data: { choice: "yes" },
          resolvedBy: actorId,
          submittedAt,
        });
        return Promise.resolve(false);
      });
      const result = await run.waitForDecision({
        stepRunId: "approval",
        expiredMessage: "Expired",
      });
      expect(result.code).toBe(code);
    },
  );
});
