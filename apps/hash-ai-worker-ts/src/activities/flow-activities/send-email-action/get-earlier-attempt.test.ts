import { beforeEach, describe, expect, it, vi } from "vitest";

import { getPreviousAttemptFailure } from "@local/hash-backend-utils/flows/signal-step-attempts";

import { getEarlierAttempt } from "./get-earlier-attempt.js";

const currentContext = vi.hoisted(() => vi.fn());

vi.mock("@temporalio/activity", () => ({
  Context: { current: currentContext },
}));
vi.mock("@local/hash-backend-utils/flows/signal-step-attempts", () => ({
  getPreviousAttemptFailure: vi.fn(),
}));

const onAttempt = (attempt: number) =>
  currentContext.mockReturnValue({ info: { attempt } });

beforeEach(() => {
  vi.mocked(getPreviousAttemptFailure).mockReset();
});

/* Only an attempt that said it didn't send the email lets the next one send: a wrong answer here sends it twice. */
describe("getEarlierAttempt", () => {
  it("has no earlier attempt to read on the first", async () => {
    onAttempt(1);

    await expect(getEarlierAttempt()).resolves.toEqual({ outcome: "none" });
    expect(getPreviousAttemptFailure).not.toHaveBeenCalled();
  });

  it("is not sent when the attempt before said so", async () => {
    onAttempt(2);
    vi.mocked(getPreviousAttemptFailure).mockResolvedValue({
      message: "The email wasn't sent: Maximum sending rate exceeded.",
      applicationFailureType: "EmailNotSent",
    });

    await expect(getEarlierAttempt()).resolves.toEqual({ outcome: "notSent" });
  });

  it.each([
    [
      "timed out",
      () => Promise.resolve({ message: "activity StartToClose timeout" }),
      "activity StartToClose timeout",
    ],
    [
      "threw another failure",
      () =>
        Promise.resolve({
          message: "Failure exceeds size limit.",
          applicationFailureType: "Error",
        }),
      "Failure exceeds size limit.",
    ],
    [
      "left no failure in the run",
      () => Promise.resolve(undefined),
      "the run doesn't record how it ended",
    ],
    [
      "can't be read",
      () => Promise.reject(new Error("Temporal unavailable")),
      "how it ended couldn't be read (Temporal unavailable)",
    ],
  ])(
    "is unknown when the attempt before %s",
    async (_, previousFailure, reason) => {
      onAttempt(3);
      vi.mocked(getPreviousAttemptFailure).mockImplementation(previousFailure);

      await expect(getEarlierAttempt()).resolves.toEqual({
        outcome: "unknown",
        reason,
      });
    },
  );
});
