/**
 * Resuming conversations that no request opens. A Harness runs its work only
 * while a process has it open, and only requests open one; so a restart would
 * leave an interrupted turn, or a sleep that comes due, waiting for a browser
 * to reconnect.
 *
 * - **Per open conversation** (`createWakeKeeper`): the registry passes
 *   Pi Durable's `onWake`, which tells the host when the Harness next needs to
 *   run. The keeper records the Harness's wake to the conversation's storage
 *   on each change, and arms a timer for its `at` that calls `resume()`,
 *   since a Harness given `onWake` arms no timer of its own for sleeping
 *   tasks. A commit that writes a task marks the storage active itself, so a
 *   crash before the record lands hides no work.
 * - **Per process** (`startConversationSweep`): at start and then
 *   periodically, and at the earliest recorded wake, it opens through the
 *   registry the conversations whose recorded wake is active or due and that
 *   no live process has open, which recovers each and resumes its work.
 *
 * A process that opens conversations in its own name keeps a heartbeat
 * (`startProcessHeartbeat`) until they are closed, whether or not it sweeps.
 * The sweep passes over a conversation owned by another process whose
 * heartbeat is fresh, so during a rolling deploy the new process does not
 * take a running conversation from the old one, which would cut its work and
 * replay it; it picks the conversation up once the old process has stopped.
 * It decides twice: the query that finds due conversations leaves those out,
 * and its open claims each one only while its owner is still gone, under the
 * storage row's lock, so a process that took it over in between keeps it.
 * Requests still take ownership wherever they arrive.
 */
import type { WakeRecord } from "../../storage/postgres/postgres-storage";
import type { Wake } from "@earendil-works/pi-durable";

/** The longest delay `setTimeout` takes; a longer one fires at once. */
const maxTimerMs = 2 ** 31 - 1;

/** How long to wait before recording again a wake a commit superseded, so the commit is seen first. */
const supersededRetryMs = 10;

/**
 * One open Harness's wake: `onWake` for its options, `bind` once the Harness
 * is open, `start` once the registry has resumed it, `stop` once it closes.
 *
 * Each change schedules a record of the Harness's wake as it is when the
 * record is sent, read from `Harness.wake()` a macrotask later, once every
 * commit the storage has returned has been adopted. Records go one at a time,
 * so an older value never lands after a newer one. A record a commit
 * superseded (the commit marked the storage active after the wake was read)
 * is sent again.
 */
export const createWakeKeeper = (options: {
  /** The Harness clock, which `at` is on. */
  readonly now: () => number;
  /** Records a wake to the conversation's storage; nothing is recorded when absent. */
  readonly record?: (wake: Wake) => Promise<WakeRecord>;
  /** A record that failed, or a `resume()` that threw. */
  readonly onError: (error: unknown) => void;
}) => {
  let current: (() => Wake) | undefined;
  let resume: (() => void) | undefined;
  let stopped = false;
  let at: number | undefined;
  let timer: NodeJS.Timeout | undefined;
  let scheduled = false;
  let recording = false;
  let again = false;

  /** Arm the timer for `at`, only once started: the registry's own `resume()` starts scheduling. */
  const arm = () => {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || resume === undefined || at === undefined) return;
    const due = at;
    timer = setTimeout(
      () => {
        timer = undefined;
        if (stopped) return;
        // A timer clamped to `maxTimerMs`, or a clock behind its schedule, fires early: arm it again.
        if (options.now() < due) {
          arm();
          return;
        }
        try {
          resume?.();
        } catch (error) {
          options.onError(error);
        }
      },
      Math.min(maxTimerMs, Math.max(0, due - options.now())),
    );
    // The server's listener keeps the process alive; a pending wake need not.
    timer.unref();
  };

  const record = async () => {
    scheduled = false;
    if (stopped || options.record === undefined) return;
    if (recording || current === undefined) {
      // After the record in flight, or once the Harness is bound.
      again = true;
      return;
    }
    recording = true;
    let superseded = false;
    try {
      superseded = (await options.record(current())) === "superseded";
    } catch (error) {
      options.onError(error);
    }
    recording = false;
    if (superseded) schedule(supersededRetryMs);
    else if (again) schedule(0);
  };

  const schedule = (delayMs: number) => {
    again = false;
    if (scheduled || stopped) return;
    scheduled = true;
    setTimeout(() => {
      void record();
    }, delayMs).unref();
  };

  return {
    /** `HarnessOptions.onWake`: never blocks. */
    onWake: (wake: Wake) => {
      at = wake.at;
      arm();
      schedule(0);
    },
    /** The Harness is open: records read its wake. */
    bind: (wake: () => Wake) => {
      current = wake;
      if (again) schedule(0);
    },
    /** The Harness's scheduling has started: from now on a due `at` calls `resumeHarness`. */
    start: (resumeHarness: () => void) => {
      resume = resumeHarness;
      arm();
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      timer = undefined;
    },
  };
};

/** A process's heartbeat (`postgresProcessHeartbeat`). */
export type ProcessHeartbeat = {
  /** Record that this process is alive. */
  heartbeat(): Promise<void>;
  /** Forget this process's heartbeat, once its conversations are closed. */
  release(): Promise<void>;
};

/** Where the sweep finds conversations to resume (`postgresWakes`). */
export type ConversationWakes = {
  /** Conversations that need a process now, other than `openHere` and those another live process owns. */
  due(query: SweepQuery): Promise<string[]>;
  /** The earliest wake after `now` among the same conversations. */
  next(query: SweepQuery): Promise<number | undefined>;
};

export type SweepQuery = {
  readonly now: number;
  readonly openHere: readonly string[];
  readonly staleMs: number;
};

export type SweepIntervals = {
  /** How often this process records its heartbeat. */
  readonly heartbeatMs: number;
  /** How old another process's heartbeat is before its conversations are taken over: about three heartbeats. */
  readonly staleMs: number;
  /** The longest gap between passes, whatever the recorded wakes say: how soon a stopped process's work is found. */
  readonly sweepMs: number;
};

export const defaultSweepIntervals: SweepIntervals = {
  heartbeatMs: 10_000,
  staleMs: 30_000,
  sweepMs: 30_000,
};

/**
 * Record this process's first heartbeat, before any conversation is opened in
 * its name, then one every `heartbeatMs` until `close()`, which forgets it so
 * another process may take its conversations over without waiting for it to
 * go stale. Close it only once those conversations are closed.
 */
export const startProcessHeartbeat = async (options: {
  readonly heartbeat: ProcessHeartbeat;
  readonly heartbeatMs: number;
  /** A failed heartbeat or release. */
  readonly onError: (error: unknown) => void;
}) => {
  const { heartbeat, onError } = options;
  await heartbeat.heartbeat();
  let closed = false;
  // The heartbeat in flight, so `close()` releases only after it has landed.
  let beating = Promise.resolve();
  const beats = setInterval(() => {
    beating = heartbeat.heartbeat().catch((error: unknown) => {
      if (!closed) onError(error);
    });
  }, options.heartbeatMs);
  beats.unref();
  return {
    close: async () => {
      if (closed) return;
      closed = true;
      clearInterval(beats);
      await beating;
      await heartbeat.release().catch(onError);
    },
  };
};

/** Conversations a pass opens at once, so a restart with many to resume leaves the pool to requests too. */
const sweepConcurrency = 4;

/**
 * Start sweeping: run a pass now, at each recorded wake that comes due, and at
 * least every `sweepMs`. The process's heartbeat is not the sweep's: start it
 * first (`startProcessHeartbeat`), since a pass opens conversations in this
 * process's name.
 */
export const startConversationSweep = async (options: {
  readonly wakes: ConversationWakes;
  readonly conversations: {
    /**
     * Opens the conversation, which resumes its work, unless it is open here
     * and owned, or another process whose heartbeat is younger than `staleMs`
     * owns it.
     */
    claim(
      conversationId: string,
      options: { readonly staleMs: number },
    ): Promise<unknown>;
    /** Conversations open here. */
    openConversationIds(): string[];
  };
  /** The Harness clock, which recorded wakes are on. */
  readonly now: () => number;
  readonly intervals?: Partial<SweepIntervals>;
  /** A failed pass, or a conversation the sweep failed to open. */
  readonly onError: (error: unknown, conversationId?: string) => void;
}) => {
  const { wakes, conversations, now, onError } = options;
  const intervals = { ...defaultSweepIntervals, ...options.intervals };
  let closed = false;
  let timer: NodeJS.Timeout | undefined;
  let passes = Promise.resolve();

  const query = (): SweepQuery => ({
    now: now(),
    openHere: conversations.openConversationIds(),
    staleMs: intervals.staleMs,
  });

  const pass = async () => {
    const due = await wakes.due(query());
    let index = 0;
    const opener = async () => {
      for (;;) {
        const conversationId = due[index++];
        if (closed || conversationId === undefined) return;
        try {
          // One conversation after another in each opener.
          // eslint-disable-next-line no-await-in-loop
          await conversations.claim(conversationId, {
            staleMs: intervals.staleMs,
          });
        } catch (error) {
          onError(error, conversationId);
        }
      }
    };
    await Promise.all(Array.from({ length: sweepConcurrency }, opener));
    return closed ? undefined : wakes.next(query());
  };

  const schedule = (at: number | undefined) => {
    clearTimeout(timer);
    if (closed) return;
    const delayMs =
      at === undefined
        ? intervals.sweepMs
        : Math.min(intervals.sweepMs, Math.max(0, at - now()));
    timer = setTimeout(() => {
      void sweep();
    }, delayMs);
    timer.unref();
  };

  /** Run a pass after any in progress; it schedules the next. */
  const sweep = (): Promise<void> => {
    clearTimeout(timer);
    passes = passes.then(async () => {
      if (closed) return;
      try {
        schedule(await pass());
      } catch (error) {
        onError(error);
        schedule(undefined);
      }
    });
    return passes;
  };

  void sweep();

  return {
    /** Run a pass now, after any in progress. */
    sweep,
    /** Stop sweeping, once the pass in progress has opened what it is opening. */
    close: async () => {
      closed = true;
      clearTimeout(timer);
      await passes;
    },
  };
};

export type ConversationSweep = Awaited<
  ReturnType<typeof startConversationSweep>
>;
