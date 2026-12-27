import { describe, expect, it } from "vitest";

import { mergeApprovals } from "./merge-approvals";

const approval = (
  flowRunEntityId: string,
  requestId: string,
  expiresAt?: string,
  question = requestId,
) => ({ flowRunEntityId, request: { requestId, expiresAt, question } });

const keys = (approvals: ReturnType<typeof approval>[]) =>
  approvals.map(
    ({ flowRunEntityId, request }) => `${flowRunEntityId}/${request.requestId}`,
  );

describe("mergeApprovals", () => {
  it("keeps a request the API stopped listing in its place among those it lists, including a new one", () => {
    const listed = [
      approval("web~a", "first", "2026-12-15T00:00:00.000Z"),
      /* Raised since the last poll, e.g. the run's next step asking again. */
      approval("web~a", "follow-up", "2026-12-17T00:00:00.000Z"),
      approval("web~b", "never expires"),
    ];
    const answered = approval("web~b", "answered", "2026-12-16T00:00:00.000Z");

    expect(keys(mergeApprovals(listed, [answered]))).toEqual([
      "web~a/first",
      "web~b/answered",
      "web~a/follow-up",
      "web~b/never expires",
    ]);
  });

  it("shows a kept request the API still lists once, as the API lists it, telling runs' same request ids apart", () => {
    const listed = [
      approval("web~a", "approve~1", undefined, "As listed now"),
      approval("web~b", "approve~1"),
    ];
    const kept = [approval("web~a", "approve~1", undefined, "As kept")];

    const merged = mergeApprovals(listed, kept);

    expect(keys(merged)).toEqual(["web~a/approve~1", "web~b/approve~1"]);
    expect(merged[0]?.request.question).toBe("As listed now");
  });
});
