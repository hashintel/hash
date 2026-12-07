import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createWakeKeeper } from "./conversation-sweep";

import type { WakeRecord } from "../../storage/postgres/postgres-storage";
import type { Wake } from "@earendil-works/pi-durable";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A record call held until the test settles it. */
const heldRecords = () => {
  const calls: {
    wake: Wake;
    settle: (outcome: WakeRecord | Error) => void;
  }[] = [];
  const record = (wake: Wake) =>
    new Promise<WakeRecord>((resolve, reject) => {
      calls.push({
        wake,
        settle: (outcome) =>
          outcome instanceof Error ? reject(outcome) : resolve(outcome),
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

test("each change records the Harness's wake as it is when sent, one record at a time, again when superseded, and a failure is reported", async () => {
  const { calls, record } = heldRecords();
  const onError = vi.fn<(error: unknown) => void>();
  const keeper = createWakeKeeper({ now: Date.now, record, onError });
  const sent = () => calls.map(({ wake }) => wake);
  let harnessWake: Wake = { active: true };

  // Nothing is recorded before the Harness is bound; then its wake is.
  keeper.onWake({ active: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent()).toEqual([]);
  keeper.bind(() => harnessWake);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent()).toEqual([{ active: true }]);

  // Changes while a record is in flight make one more, of the wake once it lands.
  harnessWake = { active: false, at: 1 };
  keeper.onWake(harnessWake);
  harnessWake = { active: false, at: 2 };
  keeper.onWake(harnessWake);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent()).toHaveLength(1);
  calls[0]!.settle("recorded");
  await vi.advanceTimersByTimeAsync(0);
  expect(sent()).toEqual([{ active: true }, { active: false, at: 2 }]);

  // A commit superseded it: recorded again, with no change from the Harness.
  harnessWake = { active: false, at: 3 };
  calls[1]!.settle("superseded");
  await vi.advanceTimersByTimeAsync(100);
  expect(sent()).toEqual([
    { active: true },
    { active: false, at: 2 },
    { active: false, at: 3 },
  ]);

  // A failure is reported and not retried until the next change.
  const failure = new Error("The write failed.");
  calls[2]!.settle(failure);
  await vi.advanceTimersByTimeAsync(100);
  expect(onError).toHaveBeenCalledWith(failure);
  expect(sent()).toHaveLength(3);
  keeper.onWake({ active: false });
  harnessWake = { active: false };
  await vi.advanceTimersByTimeAsync(0);
  expect(sent()).toHaveLength(4);

  // Nothing after stop.
  calls[3]!.settle("recorded");
  keeper.stop();
  keeper.onWake({ active: true });
  await vi.advanceTimersByTimeAsync(100);
  expect(sent()).toHaveLength(4);
});
