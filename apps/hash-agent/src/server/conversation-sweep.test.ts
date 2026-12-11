import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createWakeKeeper, startProcessHeartbeat } from "./conversation-sweep";

import type { WakeRecord } from "../storage/postgres/postgres-storage";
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
    seenSeq: number;
    settle: (outcome: WakeRecord | Error) => void;
  }[] = [];
  const record = (wake: Wake, seenSeq: number) =>
    new Promise<WakeRecord>((resolve, reject) => {
      calls.push({
        wake,
        seenSeq,
        settle: (outcome) =>
          outcome instanceof Error ? reject(outcome) : resolve(outcome),
      });
    });
  return { calls, record };
};

/** A commit the Harness published, writing a task or not. */
const publication = (seq: number, writesTask = false) => ({
  seq,
  changes: writesTask ? [{ type: "task" }] : [{ type: "entry" }],
});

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

test("each change records the Harness's wake as it is when sent, one record at a time, with the seq the Harness has published", async () => {
  const { calls, record } = heldRecords();
  const keeper = createWakeKeeper({
    now: Date.now,
    record,
    onError: vi.fn<(error: unknown) => void>(),
  });
  const sent = () => calls.map(({ wake, seenSeq }) => ({ wake, seenSeq }));
  let harnessWake: Wake = { active: true };

  // Nothing is recorded before the Harness is bound; then its wake is, with the seq it was bound with.
  keeper.onWake({ active: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent()).toEqual([]);
  keeper.bind(() => harnessWake, 5);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent()).toEqual([{ wake: { active: true }, seenSeq: 5 }]);

  // Changes while a record is in flight make one more, of the wake once it lands, with the seq published by then.
  harnessWake = { active: false, at: 1 };
  keeper.onWake(harnessWake);
  keeper.published(publication(6));
  harnessWake = { active: false, at: 2 };
  keeper.onWake(harnessWake);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent()).toHaveLength(1);
  calls[0]!.settle("recorded");
  await vi.advanceTimersByTimeAsync(0);
  expect(sent().at(-1)).toEqual({ wake: { active: false, at: 2 }, seenSeq: 6 });

  // Nothing after stop.
  calls[1]!.settle("recorded");
  await vi.advanceTimersByTimeAsync(0);
  keeper.stop();
  keeper.onWake({ active: true });
  keeper.published(publication(7, true));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toHaveLength(2);
});

test("a superseded record is sent again once the Harness publishes a later commit, not before", async () => {
  const { calls, record } = heldRecords();
  const keeper = createWakeKeeper({
    now: Date.now,
    record,
    onError: vi.fn<(error: unknown) => void>(),
  });
  let harnessWake: Wake = { active: false };
  keeper.bind(() => harnessWake, 3);
  keeper.onWake(harnessWake);
  await vi.advanceTimersByTimeAsync(0);
  expect(calls.map(({ seenSeq }) => seenSeq)).toEqual([3]);

  // The storage stored commit 4, which marked it active, but the Harness has not published it: the wake waits for it.
  calls[0]!.settle("superseded");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(calls).toHaveLength(1);

  harnessWake = { active: true };
  keeper.published(publication(4, true));
  await vi.advanceTimersByTimeAsync(0);
  expect(calls.map(({ wake, seenSeq }) => ({ wake, seenSeq }))).toEqual([
    { wake: { active: false }, seenSeq: 3 },
    { wake: { active: true }, seenSeq: 4 },
  ]);
});

test("a commit that writes a task is recorded again while the last recorded wake is inactive, though the wake did not change", async () => {
  const { calls, record } = heldRecords();
  const keeper = createWakeKeeper({
    now: Date.now,
    record,
    onError: vi.fn<(error: unknown) => void>(),
  });
  keeper.bind(() => ({ active: false }), 1);
  keeper.onWake({ active: false });
  await vi.advanceTimersByTimeAsync(0);
  calls[0]!.settle("recorded");
  await vi.advanceTimersByTimeAsync(0);

  // A commit without a task write leaves the storage's mark alone; one with a task write marked it.
  keeper.published(publication(2));
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toHaveLength(1);
  keeper.published(publication(3, true));
  await vi.advanceTimersByTimeAsync(0);
  expect(calls.map(({ seenSeq }) => seenSeq)).toEqual([1, 3]);
});

test("an inactive record that lands before a task commit the Harness publishes while it is in flight is recorded again", async () => {
  const { calls, record } = heldRecords();
  const keeper = createWakeKeeper({
    now: Date.now,
    record,
    onError: vi.fn<(error: unknown) => void>(),
  });
  let harnessWake: Wake = { active: true };
  keeper.bind(() => harnessWake, 1);
  keeper.onWake(harnessWake);
  await vi.advanceTimersByTimeAsync(0);
  calls[0]!.settle("recorded");
  await vi.advanceTimersByTimeAsync(0);

  // The last recorded wake is active; an inactive one is sent.
  harnessWake = { active: false };
  keeper.onWake(harnessWake);
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toHaveLength(2);

  // It lands, then commit 2 writes a task, marking the storage active, and is published before the write's response:
  // the Harness's wake stays inactive, so no `onWake` follows.
  keeper.published(publication(2, true));
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toHaveLength(2);
  calls[1]!.settle("recorded");
  await vi.advanceTimersByTimeAsync(0);
  expect(calls.map(({ wake, seenSeq }) => ({ wake, seenSeq }))).toEqual([
    { wake: { active: true }, seenSeq: 1 },
    { wake: { active: false }, seenSeq: 1 },
    { wake: { active: false }, seenSeq: 2 },
  ]);

  // Once a record has seen it, nothing more is sent.
  calls[2]!.settle("recorded");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(calls).toHaveLength(3);
});

test("a reporting callback that throws neither stops the retries nor a later resume", async () => {
  let failuresLeft = 2;
  const writes: Wake[] = [];
  const onError = vi.fn<(error: unknown) => void>(() => {
    throw new Error("The report failed.");
  });
  const resume = vi.fn<() => void>(() => {
    throw new Error("The resume failed.");
  });
  const keeper = createWakeKeeper({
    now: Date.now,
    record: async (wake) => {
      writes.push(wake);
      if (failuresLeft > 0) {
        failuresLeft--;
        throw new Error("The write failed.");
      }
      return "recorded";
    },
    onError,
  });
  keeper.bind(() => ({ active: false, at: Date.now() + 1_000 }), 1);
  keeper.start(resume);
  keeper.onWake({ active: false, at: Date.now() + 1_000 });

  await vi.advanceTimersByTimeAsync(1_000);
  // Two failures, each retried, then the record lands; the due wake still resumes, and its throw is reported too.
  expect(writes).toHaveLength(3);
  expect(resume).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledTimes(3);

  // Not stuck recording: a change records again.
  keeper.onWake({ active: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(writes).toHaveLength(4);
});

test("a record that fails is reported and retried, backing off, until the recorded wake is the Harness's", async () => {
  // The storage row, as the records leave it, failing the first three writes.
  let row: Wake | undefined;
  let failuresLeft = 3;
  const failure = new Error("The write failed.");
  const writes: number[] = [];
  const onError = vi.fn<(error: unknown) => void>();
  const keeper = createWakeKeeper({
    now: Date.now,
    record: async (wake) => {
      writes.push(Date.now());
      if (failuresLeft > 0) {
        failuresLeft--;
        throw failure;
      }
      row = wake;
      return "recorded";
    },
    onError,
  });
  const start = Date.now();
  const harnessWake: Wake = { active: false, at: 42 };
  keeper.bind(() => harnessWake, 1);
  keeper.onWake(harnessWake);

  await vi.advanceTimersByTimeAsync(10_000);
  expect(row).toEqual(harnessWake);
  expect(onError).toHaveBeenCalledTimes(3);
  expect(onError).toHaveBeenCalledWith(failure);
  // At once, then 100, 200 and 400 ms after each failure.
  expect(writes.map((at) => at - start)).toEqual([0, 100, 300, 700]);

  // Converged: nothing more is written.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(writes).toHaveLength(4);
});

test("a storage another owner took records nothing more", async () => {
  const { calls, record } = heldRecords();
  const keeper = createWakeKeeper({
    now: Date.now,
    record,
    onError: vi.fn<(error: unknown) => void>(),
  });
  keeper.bind(() => ({ active: true }), 1);
  keeper.onWake({ active: true });
  await vi.advanceTimersByTimeAsync(0);
  calls[0]!.settle("not_owner");
  await vi.advanceTimersByTimeAsync(0);
  keeper.onWake({ active: false });
  keeper.published(publication(2, true));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(calls).toHaveLength(1);
});

test("closing the heartbeat releases it only once every heartbeat in flight has landed", async () => {
  const landings: (() => void)[] = [];
  const events: string[] = [];
  let beat = 0;
  const heartbeat = await startProcessHeartbeat({
    heartbeat: {
      heartbeat: () => {
        const index = beat++;
        // The first heartbeat, at start, lands at once; later ones wait for the test.
        if (index === 0) return Promise.resolve();
        return new Promise<void>((resolve) => {
          landings[index] = () => {
            events.push(`beat ${index}`);
            resolve();
          };
        });
      },
      release: async () => {
        events.push("release");
      },
    },
    heartbeatMs: 1_000,
    onError: vi.fn<(error: unknown) => void>(),
  });
  // Two heartbeats in flight, the earlier one slower.
  await vi.advanceTimersByTimeAsync(2_000);
  expect(beat).toBe(3);

  const closing = heartbeat.close();
  landings[2]!();
  await vi.advanceTimersByTimeAsync(0);
  expect(events).toEqual(["beat 2"]);
  landings[1]!();
  await closing;
  expect(events).toEqual(["beat 2", "beat 1", "release"]);
});
