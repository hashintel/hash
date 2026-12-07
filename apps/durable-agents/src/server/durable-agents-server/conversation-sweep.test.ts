import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createWakeKeeper } from "./conversation-sweep";

import type { Wake } from "@earendil-works/pi-durable";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A record call held until the test settles it. */
const heldRecords = () => {
  const calls: { wake: Wake; settle: (error?: unknown) => void }[] = [];
  const record = (wake: Wake) =>
    new Promise<void>((resolve, reject) => {
      calls.push({
        wake,
        settle: (error) => (error === undefined ? resolve() : reject(error)),
      });
    });
  return { calls, record };
};

test("a due wake resumes the Harness only once the registry has started it, and not after it stopped", async () => {
  const resume = vi.fn<() => void>();
  const keeper = createWakeKeeper({
    now: Date.now,
    onError: vi.fn<(error: unknown) => void>(),
  });
  keeper.onWake({ active: false, at: Date.now() + 100 });
  await vi.advanceTimersByTimeAsync(200);
  expect(resume).not.toHaveBeenCalled();

  keeper.start(resume);
  // Already due: resumed at once.
  await vi.advanceTimersByTimeAsync(0);
  expect(resume).toHaveBeenCalledTimes(1);

  keeper.onWake({ active: false, at: Date.now() + 1_000 });
  await vi.advanceTimersByTimeAsync(999);
  expect(resume).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(resume).toHaveBeenCalledTimes(2);

  // A newer wake replaces the timer; none after a wake without `at`, or once stopped.
  keeper.onWake({ active: false, at: Date.now() + 1_000 });
  keeper.onWake({ active: true });
  await vi.advanceTimersByTimeAsync(2_000);
  expect(resume).toHaveBeenCalledTimes(2);
  keeper.onWake({ active: false, at: Date.now() + 1_000 });
  keeper.stop();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(resume).toHaveBeenCalledTimes(2);
});

test("a timer that fires before its wake, on a clock behind, waits for it", async () => {
  let time = 0;
  const resume = vi.fn<() => void>();
  const keeper = createWakeKeeper({
    now: () => time,
    onError: vi.fn<(error: unknown) => void>(),
  });
  keeper.start(resume);
  keeper.onWake({ active: false, at: 1_000 });
  // The Harness clock has not moved when the timer fires.
  await vi.advanceTimersByTimeAsync(1_000);
  expect(resume).not.toHaveBeenCalled();
  time = 1_000;
  await vi.advanceTimersByTimeAsync(1_000);
  expect(resume).toHaveBeenCalledTimes(1);
});

test("wakes are recorded one at a time, the newest replacing any still waiting, and a failed record is reported", async () => {
  const { calls, record } = heldRecords();
  const onError = vi.fn<(error: unknown) => void>();
  const keeper = createWakeKeeper({ now: Date.now, record, onError });

  keeper.onWake({ active: true });
  keeper.onWake({ active: false, at: 1 });
  keeper.onWake({ active: false, at: 2 });
  expect(calls.map(({ wake }) => wake)).toEqual([{ active: true }]);

  const failure = new Error("The write failed.");
  calls[0]!.settle(failure);
  await vi.advanceTimersByTimeAsync(0);
  expect(onError).toHaveBeenCalledWith(failure);
  // Only the newest of the waiting wakes is sent.
  expect(calls.map(({ wake }) => wake)).toEqual([
    { active: true },
    { active: false, at: 2 },
  ]);
  calls[1]!.settle();
  await vi.advanceTimersByTimeAsync(0);

  keeper.onWake({ active: false });
  expect(calls.map(({ wake }) => wake).at(-1)).toEqual({ active: false });
  expect(calls).toHaveLength(3);
});
