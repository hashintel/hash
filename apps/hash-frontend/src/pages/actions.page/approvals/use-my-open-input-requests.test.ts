// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useMyOpenInputRequests } from "./use-my-open-input-requests";

import type { Approval } from "./use-my-open-input-requests";
import type * as ApolloClient from "@apollo/client";
import type { EntityId } from "@blockprotocol/type-system";

/** The API's cap on a page. */
const maxLimit = 100;
const pollMs = 3_000;

const server = vi.hoisted(() => ({
  /** The open requests, in the API's order. */
  requests: [] as Approval[],
  offline: false,
  limits: [] as number[],
}));

const key = ({ flowRunEntityId, request }: Approval) =>
  `${flowRunEntityId}/${request.requestId}`;

/** The API: the requests after the cursor, up to the capped limit, leaving out those answered. */
const client = vi.hoisted(() => ({
  query: ({
    variables,
  }: {
    variables: {
      cursor: string | null;
      limit: number;
      answered: string[];
    };
  }) => {
    if (server.offline) {
      return Promise.reject(new Error("Offline"));
    }
    const answeredKeys = new Set(variables.answered);
    const open = server.requests.filter(
      (approval) => !answeredKeys.has(approval.requestKey),
    );
    const start = variables.cursor
      ? open.findIndex((approval) => key(approval) === variables.cursor) + 1
      : 0;
    const limit = Math.min(variables.limit, maxLimit);
    const page = open.slice(start, start + limit);

    server.limits.push(variables.limit);

    return Promise.resolve({
      data: {
        getMyOpenInputRequests: {
          pendingAnswerKeys: server.requests
            .map(({ requestKey }) => requestKey)
            .filter((requestKey) => answeredKeys.has(requestKey)),
          requests: page,
          totalCount: open.length,
          nextCursor:
            start + limit < open.length && page.length > 0
              ? key(page.at(-1)!)
              : null,
        },
      },
    });
  },
}));

/* The same client on every render, as Apollo's provider gives. */
vi.mock("@apollo/client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApolloClient>()),
  useApolloClient: () => client,
}));

vi.mock("../../../shared/use-poll-interval", () => ({
  usePollInterval: () => 1_000,
}));

/* The Inbox takes its count from the list while Actions is open. */
vi.mock("../../../shared/open-input-requests-count-context", async () => {
  const { useState, useRef } = await import("react");

  return {
    openInputRequestsPollIntervalMultiplier: 3,
    useOpenInputRequestsCount: () => {
      const [count, setListCount] = useState<number>();
      return {
        count,
        setListCount,
        registerList: () => () => {},
        answered: useRef<string[]>([]),
      };
    },
  };
});

/** A decision for the viewer, the `index`th to expire. */
const approval = (requestId: string, index: number): Approval => ({
  executionId: "original",
  requestKey: requestId,
  flowRunEntityId: "web~run" as EntityId,
  flowDefinitionEntityId: "web~flow" as EntityId,
  flowRunName: "Supplier check",
  request: {
    requestId,
    stepId: requestId,
    type: "decision",
    data: { question: requestId, choices: [] },
    expiresAt: new Date(Date.UTC(2027, 0, 1, 0, index)).toISOString(),
    raisedAt: "2026-12-14T00:00:00.000Z",
  },
});

const ids = (approvals: Approval[]) =>
  approvals.map(({ request }) => request.requestId);

/** Lets the reads in flight finish, without reaching the next poll. */
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });

describe("useMyOpenInputRequests", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-14T00:00:00.000Z") });
    server.limits = [];
    server.offline = false;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("retries the failed page and keeps the last good list during an outage", async () => {
    server.requests = Array.from({ length: 11 }, (_, index) =>
      approval(String(index), index),
    );
    server.offline = true;
    const { result } = renderHook(() => useMyOpenInputRequests());
    await settle();
    expect(result.current.refreshError).toBe("initial");
    server.offline = false;
    await act(() => result.current.retry());
    expect(result.current.refreshError).toBeUndefined();
    server.offline = true;
    await act(() => result.current.loadMore());
    expect(result.current.moreFailed).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(pollMs).then(() => undefined));
    expect(result.current.refreshError).toBeUndefined();
    await act(() => vi.advanceTimersByTimeAsync(pollMs).then(() => undefined));
    expect(result.current.refreshError).toBe("stale");
    expect(result.current.approvals).toHaveLength(10);
    expect(result.current.totalCount).toBe(11);
    server.offline = false;
    await act(() => vi.advanceTimersByTimeAsync(pollMs).then(() => undefined));
    expect(result.current.refreshError).toBeUndefined();
    await act(() => result.current.loadMore());
    expect(result.current.moreFailed).toBe(false);
    expect(result.current.approvals).toHaveLength(11);
  });

  it("replaces the sent row when reset reopens the same step", async () => {
    const first = approval("approve", 1);
    server.requests = [first];
    const { result } = renderHook(() => useMyOpenInputRequests());
    await settle();
    act(() => result.current.onAnswered(first));
    await settle();
    expect(result.current.totalCount).toBe(0);
    const followUp = approval("terms", 2);
    server.requests = [followUp];
    await act(() => result.current.retry());
    act(() => result.current.onAnswered(followUp));
    await settle();
    expect(result.current.approvals).toHaveLength(2);
    server.requests = [{ ...first, executionId: "new", requestKey: "reset" }];
    await act(() => result.current.retry());
    expect(result.current.approvals).toEqual(server.requests);
    expect(result.current.totalCount).toBe(1);
    server.requests = [];
    await act(() => result.current.retry());
    expect(result.current.approvals).toEqual([]);
  });

  it("drops a sent follow-up even if the viewer never saw the earlier step before reset", async () => {
    const terms = approval("terms", 2);
    server.requests = [terms];
    const { result } = renderHook(() => useMyOpenInputRequests());
    await settle();
    act(() => result.current.onAnswered(terms));
    await settle();
    server.requests = [{ ...approval("first", 1), executionId: "new" }];
    await act(() => result.current.retry());
    expect(result.current.approvals).toEqual(server.requests);
  });

  it("pages past the API's limit, and a poll reads every row shown again, a new request among them", async () => {
    server.requests = Array.from({ length: 125 }, (_, index) =>
      approval(`request-${index + 1}`, index + 10),
    );

    const { result } = renderHook(() => useMyOpenInputRequests());
    await settle();

    for (let page = 0; page < 11; page++) {
      await act(() => result.current.loadMore());
    }
    expect(ids(result.current.approvals)).toEqual(
      ids(server.requests.slice(0, 120)),
    );

    /* A follow-up that expires before every other request. */
    server.requests = [approval("follow-up", 0), ...server.requests];
    server.limits = [];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(pollMs);
    });

    expect(server.limits).toEqual([maxLimit, 20]);
    expect(ids(result.current.approvals)).toEqual(
      ids(server.requests.slice(0, 120)),
    );
    expect(result.current.hasMore).toBe(true);

    await act(() => result.current.loadMore());

    expect(ids(result.current.approvals)).toEqual(ids(server.requests));
    expect(result.current.hasMore).toBe(false);
    expect(result.current.totalCount).toBe(126);
  });

  it("keeps a request being answered or answered where it was after the API stops listing it", async () => {
    const [reviewing, answered, untouched] = [
      approval("reviewing", 1),
      approval("answered", 2),
      approval("untouched", 3),
    ];
    server.requests = [reviewing, answered, untouched];

    const { result } = renderHook(() => useMyOpenInputRequests());
    await settle();

    act(() => {
      result.current.onReviewing(reviewing, true);
      result.current.onAnswered(answered);
    });
    await settle();

    /* The reviewed request closes elsewhere, the run asks a follow-up, and the answered one is still on its entity. */
    server.requests = [answered, untouched, approval("follow-up", 4)];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(pollMs);
    });

    expect(ids(result.current.approvals)).toEqual([
      "reviewing",
      "answered",
      "untouched",
      "follow-up",
    ]);
    /* The API was told of the answer, so counts it out though the run's entity still lists it. */
    expect(result.current.totalCount).toBe(2);

    act(() => result.current.onReviewing(reviewing, false));

    expect(ids(result.current.approvals)).toEqual([
      "answered",
      "untouched",
      "follow-up",
    ]);
  });
});
