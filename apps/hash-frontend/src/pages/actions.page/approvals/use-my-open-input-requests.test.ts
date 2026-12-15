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
  answered: [] as { flowRunEntityId: string; requestId: string }[],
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
      answered: typeof server.answered;
    };
  }) => {
    const answeredKeys = new Set(
      variables.answered.map(
        ({ flowRunEntityId, requestId }) => `${flowRunEntityId}/${requestId}`,
      ),
    );
    const open = server.requests.filter(
      (approval) => !answeredKeys.has(key(approval)),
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

/* The Inbox's count context, holding what the viewer answers as the real one does, and not yet counting. */
vi.mock("../../../shared/open-input-requests-count-context", async () => {
  const { useState } = await import("react");

  return {
    openInputRequestsPollIntervalMultiplier: 3,
    useOpenInputRequestsCount: () => {
      const [answered, setAnswered] = useState<typeof server.answered>([]);

      server.answered = answered;

      return {
        count: undefined,
        answered,
        markAnswered: (request: (typeof server.answered)[number]) =>
          setAnswered((current) => [...current, request]),
      };
    },
  };
});

/** A decision for the viewer, the `index`th to expire. */
const approval = (requestId: string, index: number): Approval => ({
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
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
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
