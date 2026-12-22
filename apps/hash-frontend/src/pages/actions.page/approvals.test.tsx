// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Approvals } from "./approvals";

import type { Approval } from "./approvals/use-my-open-input-requests";
import type * as ApolloClient from "@apollo/client";
import type { EntityId } from "@blockprotocol/type-system";

const mocks = vi.hoisted(() => ({
  approvals: [] as Approval[],
  loaded: true,
  submit: vi.fn(),
}));

vi.mock("./approvals/use-my-open-input-requests", () => ({
  useMyOpenInputRequests: () => ({
    approvals: mocks.approvals,
    loaded: mocks.loaded,
    totalCount: mocks.approvals.length,
    hasMore: false,
    loadingMore: false,
    loadMore: vi.fn(),
    onReviewing: vi.fn(),
    onAnswered: vi.fn(),
  }),
}));
vi.mock("../../components/hooks/use-get-owner-for-entity", () => ({
  useGetOwnerForEntity: () => () => ({ shortname: undefined }),
}));
vi.mock("@apollo/client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApolloClient>()),
  useMutation: () => [mocks.submit],
}));

const mountedAt = new Date("2026-12-14T12:00:00.000Z");

/** A decision for the viewer that expires `seconds` after the list is mounted. */
const expiringIn = (seconds: number): Approval => ({
  executionId: "original",
  requestKey: "first",
  flowRunEntityId: "web~run" as EntityId,
  flowDefinitionEntityId: "web~flow" as EntityId,
  flowRunName: "Supplier check",
  request: {
    requestId: "approve~1",
    stepId: "approve~1",
    type: "decision",
    data: {
      question: "Send the email?",
      choices: [
        { value: "send", label: "Send" },
        { value: "skip", label: "Skip" },
      ],
    },
    expiresAt: new Date(mountedAt.getTime() + seconds * 1000).toISOString(),
    raisedAt: mountedAt.toISOString(),
  },
});

/** Opens the request's form and picks Send. */
const reviewAndChoose = () => {
  fireEvent.click(screen.getByRole("button", { name: "Review" }));
  fireEvent.click(screen.getByLabelText("Send"));
};

describe("Approvals", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: mountedAt });
    mocks.submit.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("only shows the page empty state once the approval list has loaded", () => {
    mocks.approvals = [];
    mocks.loaded = false;
    const { rerender } = render(<Approvals emptyState="No pending actions" />);
    expect(screen.queryByText("No pending actions")).toBeNull();
    mocks.loaded = true;
    rerender(<Approvals emptyState="No pending actions" />);
    expect(screen.getByText("No pending actions")).toBeTruthy();
    rerender(<Approvals />);
    expect(screen.queryByText("No pending actions")).toBeNull();
  });

  it("submits against the execution the viewer reviewed", async () => {
    mocks.approvals = [expiringIn(10)];
    const submission = Promise.resolve();
    mocks.submit.mockReturnValue(submission);
    render(<Approvals />);
    reviewAndChoose();
    await act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Submit" }));
      return submission;
    });
    expect(mocks.submit).toHaveBeenCalledWith({
      variables: expect.objectContaining({ expectedExecutionId: "original" }),
    });
  });

  it("closes a request's form the moment it expires, between the expiry's ticks", () => {
    mocks.approvals = [expiringIn(10)];
    render(<Approvals />);
    reviewAndChoose();

    act(() => {
      vi.advanceTimersByTime(9_000);
    });
    expect(screen.getByRole("button", { name: "Submit" })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
    expect(screen.getByText("Expired")).toBeTruthy();
  });

  it("doesn't send an answer once the request has expired, though the form is still open", () => {
    mocks.approvals = [expiringIn(10)];
    render(<Approvals />);
    reviewAndChoose();

    /* As after the computer sleeps through the expiry: the clock moves on, and no timer has fired yet. */
    vi.setSystemTime(new Date(mountedAt.getTime() + 11_000));
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    expect(mocks.submit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("expired");
  });
});
