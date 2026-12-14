import { beforeEach, describe, expect, it, vi } from "vitest";

import { FlowRunStatus } from "@local/hash-isomorphic-utils/graphql/api-types.gen";

import { getMyOpenInputRequestsResolver } from "./get-my-open-input-requests";

import type { FlowRunParent } from "./shared/get-record-of-flow-run";
import type { EntityId } from "@blockprotocol/type-system";
import type { ExternalInputRequest } from "@local/hash-isomorphic-utils/flows/types";

const mocks = vi.hoisted(() => ({
  getFlowRuns: vi.fn(),
  getFlowRunAsRecorded: vi.fn(),
}));

vi.mock("@local/hash-backend-utils/flows", () => ({
  getFlowRuns: mocks.getFlowRuns,
}));

vi.mock("./get-flow-runs", () => ({
  getFlowRunAsRecorded: mocks.getFlowRunAsRecorded,
}));

const viewer = "viewer";
const someoneElse = "someone-else";

const decision = (
  requestId: string,
  overrides: Partial<ExternalInputRequest<"decision">> = {},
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

/** The runs the viewer can see, two to a page as the graph gives them, and the ids of those that have ended. */
const givenRuns = (runs: FlowRunParent[], ended: string[] = []) => {
  mocks.getFlowRuns.mockImplementation(
    ({ filters }: { filters: { cursor: string | null } }) => {
      const start = Number(filters.cursor ?? 0);
      const next = start + 2;

      return Promise.resolve({
        flowRuns: runs.slice(start, next),
        totalCount: runs.length,
        nextCursor: next < runs.length ? String(next) : null,
      });
    },
  );
  mocks.getFlowRunAsRecorded.mockImplementation((run: FlowRunParent) =>
    Promise.resolve(
      ended.includes(run.flowRunEntityId)
        ? { ...run, status: FlowRunStatus.Terminated }
        : run,
    ),
  );
};

const resolve = (args: { cursor?: string | null; limit?: number } = {}) =>
  getMyOpenInputRequestsResolver(
    {},
    args,
    { authentication: { actorId: viewer }, dataSources: {} } as never,
    {} as never,
  );

const requestIds = (result: Awaited<ReturnType<typeof resolve>>) =>
  result.requests.map(({ request }) => request.requestId);

describe("getMyOpenInputRequestsResolver", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-14T00:00:00.000Z") });
    mocks.getFlowRuns.mockReset();
    mocks.getFlowRunAsRecorded.mockReset();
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

  it("counts without listing when the limit is 0", async () => {
    givenRuns([flowRun("a", [decision("1"), decision("2")])]);

    const result = await resolve({ limit: 0 });

    expect(result.requests).toEqual([]);
    expect(result.totalCount).toBe(2);
  });
});
