import { beforeEach, describe, expect, it, vi } from "vitest";

import { FlowRunStatus } from "@local/hash-isomorphic-utils/graphql/api-types.gen";

import { notFound } from "../../error";
import { getMyOpenInputRequestsResolver } from "./get-my-open-input-requests";

import type { FlowRunParent } from "./shared/get-record-of-flow-run";
import type { EntityId } from "@blockprotocol/type-system";
import type * as BackendFlows from "@local/hash-backend-utils/flows";
import type { ExternalInputRequest } from "@local/hash-isomorphic-utils/flows/types";

const mocks = vi.hoisted(() => ({
  getFlowRuns: vi.fn(),
  queryEntities: vi.fn(),
  getRecordOfFlowRun: vi.fn(),
}));

vi.mock(import("@local/hash-graph-sdk/entity"), async (importOriginal) => ({
  ...(await importOriginal()),
  queryEntities: mocks.queryEntities,
}));
vi.mock("@local/hash-backend-utils/flows", () => ({
  getFlowRuns: mocks.getFlowRuns,
}));
vi.mock("./shared/get-record-of-flow-run", () => ({
  getRecordOfFlowRun: mocks.getRecordOfFlowRun,
}));

const viewer = "viewer";
const someoneElse = "someone-else";

const decision = (
  requestId: string,
  overrides: Record<string, unknown> = {},
): ExternalInputRequest<"decision"> => ({
  requestId,
  stepId: "ask",
  type: "decision",
  data: { question: requestId, choices: [] },
  assignees: [viewer] as never,
  expiresAt: "2026-12-20T00:00:00.000Z",
  raisedAt: "2026-12-13T00:00:00.000Z",
  ...overrides,
});

const flowRun = (
  id: string,
  openInputRequests: ExternalInputRequest[],
): FlowRunParent =>
  ({
    flowRunEntityId: `web~${id}` as EntityId,
    flowDefinitionEntityId: "web~flow" as EntityId,
    name: `Run ${id}`,
    status: FlowRunStatus.Running,
    openInputRequests,
  }) as FlowRunParent;

/**
 * The runs the viewer can see, two to a page as the graph gives them, the ids of those that have ended, and of those
 * whose workflow can't be verified.
 */
const runningRecord = (requests: ExternalInputRequest[], runId = "first") => ({
  header: { status: FlowRunStatus.Running, runId },
  events: requests.map((request) => ({
    kind: "inputRequested",
    request,
    occurredAt: request.raisedAt,
  })),
});

const givenRuns = (
  runs: FlowRunParent[],
  ended: string[] = [],
  unverified: string[] = [],
) => {
  mocks.getFlowRuns.mockImplementation(
    ({ filters }: { filters: { cursor: string | null } }) => {
      const start = Number(filters.cursor ?? 0);
      const next = start + 2;

      return Promise.resolve({
        flowRuns: runs.slice(start, next),
        totalCount: null,
        nextCursor: next < runs.length ? String(next) : null,
      });
    },
  );
  mocks.getRecordOfFlowRun.mockImplementation(
    ({ flowRunEntityId, openInputRequests }: FlowRunParent) =>
      unverified.includes(flowRunEntityId)
        ? Promise.reject(notFound("Flow run not found"))
        : Promise.resolve(
            ended.includes(flowRunEntityId)
              ? { header: { status: FlowRunStatus.Completed }, events: [] }
              : runningRecord(openInputRequests),
          ),
  );
};

const resolve = (
  args: {
    cursor?: string | null;
    limit?: number;
    answered?: string[];
  } = {},
) =>
  getMyOpenInputRequestsResolver(
    {},
    args,
    {
      authentication: { actorId: viewer },
      dataSources: {},
    } as never,
    {} as never,
  );

const requestIds = (result: Awaited<ReturnType<typeof resolve>>) =>
  result.requests.map(({ request }) => request.requestId);

describe("getMyOpenInputRequestsResolver", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-14T00:00:00.000Z") });
    mocks.getFlowRuns.mockReset();
    mocks.getRecordOfFlowRun.mockReset();
  });

  it("gives only the open requests that ask the viewer, across every page of runs, the soonest to expire first", async () => {
    givenRuns([
      flowRun("a", [
        decision("late", { expiresAt: "2026-12-20T00:00:00.000Z" }),
        decision("for someone else", { assignees: [someoneElse] as never }),
      ]),
      flowRun("b", [
        decision("no one named", { assignees: undefined }),
        decision("expired", { expiresAt: "2026-12-13T23:59:00.000Z" }),
      ]),
      /* On the graph's second page of runs. */
      flowRun("c", [
        decision("soon", { expiresAt: "2026-12-14T05:00:00.000Z" }),
        decision("never expires", { expiresAt: undefined }),
      ]),
    ]);

    const result = await resolve();

    expect(requestIds(result)).toEqual(["soon", "late", "never expires"]);
    expect(result.totalCount).toBe(3);
    /* Every page is read without counting the runs, which the list doesn't show. */
    expect(
      (
        mocks.getFlowRuns.mock.calls as [
          { filters: { cursor: string | null }; includeCount?: boolean },
        ][]
      ).map(([{ filters, includeCount }]) => [filters.cursor, includeCount]),
    ).toEqual([
      [null, false],
      ["2", false],
    ]);
    expect(result.requests[0]).toMatchObject({
      flowRunEntityId: "web~c",
      flowDefinitionEntityId: "web~flow",
      flowRunName: "Run c",
    });
  });

  it("leaves out requests on a run that has ended, though its entity says it's running", async () => {
    givenRuns(
      [flowRun("a", [decision("ended")]), flowRun("b", [decision("open")])],
      ["web~a"],
    );

    const result = await resolve();

    expect(requestIds(result)).toEqual(["open"]);
    expect(result.totalCount).toBe(1);
  });

  it("rejects the read rather than counting a temporary verification failure as an empty Inbox", async () => {
    givenRuns([flowRun("a", [decision("open")])]);
    mocks.getRecordOfFlowRun.mockRejectedValueOnce(
      new Error("Temporal unavailable"),
    );
    await expect(resolve()).rejects.toThrow("Temporal unavailable");
  });

  it("leaves out a run whose workflow can't be verified, such as a public entity anyone wrote", async () => {
    givenRuns(
      [flowRun("a", [decision("forged")]), flowRun("b", [decision("real")])],
      [],
      ["web~a"],
    );

    const result = await resolve();

    expect(requestIds(result)).toEqual(["real"]);
    expect(result.totalCount).toBe(1);
    expect((await resolve({ limit: 0 })).totalCount).toBe(1);
  });

  it("skips requests that don't have the shape it reads, and still lists the others", async () => {
    givenRuns([
      flowRun("a", [
        /* An object has no `includes`. */
        decision("assignees object", { assignees: { length: 1 } }),
        /* A string's `includes` would match on part of it. */
        decision("assignees string", { assignees: `not-${viewer}` }),
        decision("no choices", { data: { question: "?" } }),
        decision("no data", { data: undefined }),
        decision("well formed"),
      ]),
    ]);

    const result = await resolve();

    expect(requestIds(result)).toEqual(["well formed"]);
    expect(result.totalCount).toBe(1);
  });

  it("pages through the requests with a cursor, every request once", async () => {
    givenRuns([
      flowRun("a", [
        decision("1", { expiresAt: "2026-12-15T00:00:00.000Z" }),
        decision("3", { expiresAt: "2026-12-17T00:00:00.000Z" }),
      ]),
      /* The same expiry as "3", so the run and request ids keep them in order. */
      flowRun("b", [
        decision("2", { expiresAt: "2026-12-16T00:00:00.000Z" }),
        decision("4", { expiresAt: "2026-12-17T00:00:00.000Z" }),
      ]),
    ]);

    const first = await resolve({ limit: 3 });
    const second = await resolve({ limit: 3, cursor: first.nextCursor });

    expect(requestIds(first)).toEqual(["1", "2", "3"]);
    expect(requestIds(second)).toEqual(["4"]);
    expect(second.nextCursor).toBeNull();
    expect(second.totalCount).toBe(4);
  });

  it("leaves out the requests the viewer has answered, from the list and the count, by run and request", async () => {
    /* Ask a person's request ids are its step's, so two runs of a flow raise the same ones. */
    givenRuns([
      flowRun("a", [decision("approve~1"), decision("approve~2")]),
      flowRun("b", [decision("approve~1")]),
    ]);

    const answered = (await resolve({ limit: 1 })).requests.map(
      ({ requestKey }) => requestKey,
    );
    const result = await resolve({ answered });
    expect(result.pendingAnswerKeys).toEqual(answered);

    expect(
      result.requests.map(
        ({ flowRunEntityId, request }) =>
          `${flowRunEntityId}/${request.requestId}`,
      ),
    ).toEqual(["web~a/approve~2", "web~b/approve~1"]);
    expect(result.totalCount).toBe(2);
  });

  it.each([true, false])(
    "lists a reopened request even if the graph caught up before reset: %s",
    async (caughtUp) => {
      givenRuns([flowRun("a", [decision("approve")])]);
      const answered = (await resolve()).requests.map(
        ({ requestKey }) => requestKey,
      );
      expect((await resolve({ answered })).totalCount).toBe(0);
      if (caughtUp) {
        givenRuns([]);
        expect((await resolve({ answered })).pendingAnswerKeys).toEqual([]);
        givenRuns([flowRun("a", [decision("approve")])]);
      }
      mocks.getRecordOfFlowRun.mockResolvedValue(
        runningRecord([decision("approve")], "reset"),
      );

      expect(requestIds(await resolve({ answered }))).toEqual(["approve"]);
      expect((await resolve({ answered, limit: 0 })).totalCount).toBe(1);
    },
  );

  it("displays the question and choices recorded by the current execution", async () => {
    givenRuns([flowRun("a", [decision("approve"), decision("cached-only")])]);
    const current = decision("approve", {
      data: {
        question: "Approve this version?",
        choices: [{ value: "approve", label: "Approve" }],
      },
    });
    mocks.getRecordOfFlowRun.mockResolvedValue(
      runningRecord(
        [current, decision("private", { assignees: [someoneElse] })],
        "current",
      ),
    );
    const result = await resolve();
    expect(result.totalCount).toBe(1);
    expect(result.requests).toMatchObject([
      { executionId: "current", request: current },
    ]);
  });

  it.each([10, 0])(
    "ignores unrelated run inputs when listing or counting approvals (limit %i)",
    async (limit) => {
      const { getFlowRuns } = await vi.importActual<typeof BackendFlows>(
        "@local/hash-backend-utils/flows",
      );
      mocks.getFlowRuns.mockImplementation(getFlowRuns);
      const approval = decision("approve");
      const inputs = vi.fn(() => [{ inputName: {}, payload: {} }]);
      const ids = ["web~unrelated", "web~assigned"];
      mocks.queryEntities
        .mockResolvedValueOnce({
          entities: ids.map((entityId) => ({
            metadata: {
              recordId: { entityId },
              temporalVersioning: {
                decisionTime: { start: { limit: approval.raisedAt } },
              },
            },
            properties: {
              "https://hash.ai/@h/types/property-type/status/":
                FlowRunStatus.Running,
              "https://hash.ai/@h/types/property-type/started-at/":
                approval.raisedAt,
              get "https://hash.ai/@h/types/property-type/inputs/"() {
                return entityId === "web~unrelated" ? inputs() : [];
              },
              "https://hash.ai/@h/types/property-type/open-input-request/":
                entityId === "web~assigned" ? [approval] : [],
            },
          })),
        })
        .mockResolvedValueOnce({
          entities: ids.map((leftEntityId) => ({
            metadata: {
              recordId: { entityId: `${leftEntityId}-uses` },
              entityTypeIds: ["https://hash.ai/@h/types/entity-type/uses/v/1"],
            },
            linkData: { leftEntityId, rightEntityId: "web~definition" },
          })),
        });
      mocks.getRecordOfFlowRun.mockResolvedValue(runningRecord([approval]));

      const result = await resolve({ limit });
      expect(result.totalCount).toBe(1);
      expect(requestIds(result)).toEqual(limit ? ["approve"] : []);
      expect(inputs).not.toHaveBeenCalled();
    },
  );

  it("counts without listing when the limit is 0", async () => {
    givenRuns([flowRun("a", [decision("1"), decision("2")])]);

    const result = await resolve({ limit: 0 });

    expect(result.requests).toEqual([]);
    expect(result.totalCount).toBe(2);
  });
});
