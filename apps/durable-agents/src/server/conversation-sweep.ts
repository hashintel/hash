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
 *   periodically, it opens through the registry the conversations whose
 *   recorded wake is active or due and that no live process has open, which
 *   recovers each and resumes its work.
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
import type { WakeRecord } from "../storage/postgres/postgres-storage";
import type { Wake } from "@earendil-works/pi-durable";

/** The longest delay `setTimeout` takes; a longer one fires at once. */
const maxTimerMs = 2 ** 31 - 1;

/** The delay before retrying a wake record that failed, doubling with each failure in a row up to `maxRetryMs`. */
const firstRetryMs = 100;
const maxRetryMs = 5_000;

/**
 * One open Harness's wake: `onWake` for its options, `bind` once the Harness
 * is open, `published` for each commit it publishes (`observeCommits`),
 * `start` once the registry has resumed it, `stop` once it closes.
 *
 * Each change schedules a record of the Harness's wake as it is when the
 * record is sent, read from `Harness.wake()` a macrotask later, with the seq
 * of the last commit the Harness had published then: the storage clears the
 * mark a commit that writes a task leaves only for a wake that has seen that
 * commit. A commit is stored before it is published, so the storage's own seq
 * can be ahead of what `wake()` reflects. Records go one at a time, so an
 * older value never lands after a newer one.
 *
 * - A record a commit superseded (the commit marked the storage active after
 *   the Harness last published) is sent again once the Harness publishes a
 *   later commit.
 * - A commit that writes a task while the last recorded wake was inactive is
 *   recorded again, whether or not the Harness's wake changed, since the
 *   commit marked the storage active. So is an inactive record that settles
 *   after the Harness published such a commit it had not seen: the commit
 *   may have marked the storage active after the record landed.
 * - A record that fails is reported and retried, after `firstRetryMs` and
 *   then twice as long each time up to `maxRetryMs`, until one lands or the
 *   keeper stops; a change sends one at once.
 * - A storage another owner took records nothing more.
 */
export const createWakeKeeper = (options: {
  /** The Harness clock, which `at` is on. */
  readonly now: () => number;
  /**
   * Records `wake`, which reflects every commit through `seenSeq`, to the
   * conversation's storage; nothing is recorded when absent.
   */
  readonly record?: (wake: Wake, seenSeq: number) => Promise<WakeRecord>;
  /** A record that failed, or a `resume()` that threw; its own throw is dropped. */
  readonly onError: (error: unknown) => void;
}) => {
  const report = (error: unknown) => {
    try {
      options.onError(error);
    } catch {
      // Dropped, as Pi Durable drops a throwing `onReport`: a report never stops the keeper.
    }
  };
  let current: (() => Wake) | undefined;
  /** The seq of the last commit the Harness published, from `bind` on. */
  let publishedSeq: number | undefined;
  /** The seq of the last commit that writes a task the Harness published. */
  let taskPublishedSeq: number | undefined;
  let resume: (() => void) | undefined;
  let stopped = false;
  let at: number | undefined;
  let timer: NodeJS.Timeout | undefined;
  /** The record scheduled, and whether it is a retry, which a change may bring forward. */
  let pending: NodeJS.Timeout | undefined;
  let pendingRetry = false;
  let recording = false;
  let again = false;
  let failures = 0;
  /** The last wake recorded. */
  let recorded: Wake | undefined;
  /** A record was superseded with this seq: record again once a later commit is published. */
  let supersededAt: number | undefined;
  let lost = false;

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
          report(error);
        }
      },
      Math.min(maxTimerMs, Math.max(0, due - options.now())),
    );
    // The server's listener keeps the process alive; a pending wake need not.
    timer.unref();
  };

  const schedule = (delayMs: number, retry = false) => {
    again = false;
    if (stopped || lost) return;
    if (pending !== undefined) {
      // A record is already due; only a change brings a retry's forward.
      if (!pendingRetry || retry) return;
      clearTimeout(pending);
    }
    pendingRetry = retry;
    pending = setTimeout(() => {
      pending = undefined;
      void record();
    }, delayMs);
    pending.unref();
  };

  const record = async () => {
    if (stopped || lost || options.record === undefined) return;
    if (recording || current === undefined || publishedSeq === undefined) {
      // After the record in flight, or once the Harness is bound.
      again = true;
      return;
    }
    recording = true;
    const wake = current();
    const seenSeq = publishedSeq;
    let outcome: WakeRecord | undefined;
    try {
      outcome = await options.record(wake, seenSeq);
    } catch (error) {
      report(error);
    }
    recording = false;
    if (outcome === undefined) {
      failures++;
      if (again) schedule(0);
      else
        schedule(
          Math.min(maxRetryMs, firstRetryMs * 2 ** (failures - 1)),
          true,
        );
      return;
    }
    failures = 0;
    if (outcome === "not_owner") {
      lost = true;
      return;
    }
    recorded = wake;
    if (outcome === "superseded") {
      if (publishedSeq > seenSeq) again = true;
      else supersededAt = seenSeq;
    }
    // A task commit published while this record was in flight skipped its refresh, for the wake recorded before.
    if (!wake.active && (taskPublishedSeq ?? 0) > seenSeq) again = true;
    if (again) schedule(0);
  };

  return {
    /** `HarnessOptions.onWake`: never blocks. */
    onWake: (wake: Wake) => {
      at = wake.at;
      arm();
      schedule(0);
    },
    /**
     * The Harness is open: records read its wake, with `publishedSeq` the seq
     * of the last commit it has published until `published` says otherwise.
     */
    bind: (wake: () => Wake, seq: number) => {
      current = wake;
      publishedSeq = seq;
      if (again) schedule(0);
    },
    /** `CommitObserver.advance`: the Harness published this commit, and its `wake()` reflects it. */
    published: (publication: {
      readonly seq: number;
      readonly changes: readonly { readonly type: string }[];
    }) => {
      publishedSeq = Math.max(publishedSeq ?? 0, publication.seq);
      const writesTask = publication.changes.some(
        (change) => change.type === "task",
      );
      if (writesTask) {
        taskPublishedSeq = Math.max(taskPublishedSeq ?? 0, publication.seq);
      }
      if (supersededAt !== undefined && publication.seq > supersededAt) {
        supersededAt = undefined;
        schedule(0);
      } else if (recorded?.active !== true && writesTask) {
        schedule(0);
      }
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
      clearTimeout(pending);
      pending = undefined;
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
  /** How often a pass runs: how soon a stopped process's work, or a sleep that came due while unowned, is found. */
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
  // Every heartbeat in flight, so `close()` releases only once none can land after it: a slow one outlasts the next.
  const beating = new Set<Promise<void>>();
  const beats = setInterval(() => {
    const beat = heartbeat
      .heartbeat()
      .catch((error: unknown) => {
        if (!closed) onError(error);
      })
      .finally(() => beating.delete(beat));
    beating.add(beat);
  }, options.heartbeatMs);
  beats.unref();
  return {
    close: async () => {
      if (closed) return;
      closed = true;
      clearInterval(beats);
      await Promise.all(beating);
      await heartbeat.release().catch(onError);
    },
  };
};

/**
 * Start sweeping: run a pass now and then every `sweepMs`, each opening the
 * due conversations one after another. The process's heartbeat is not the sweep's: start it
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
    for (const conversationId of await wakes.due(query())) {
      if (closed) return;
      try {
        // One conversation after another.
        // eslint-disable-next-line no-await-in-loop
        await conversations.claim(conversationId, {
          staleMs: intervals.staleMs,
        });
      } catch (error) {
        onError(error, conversationId);
      }
    }
  };

  const schedule = () => {
    clearTimeout(timer);
    if (closed) return;
    timer = setTimeout(() => {
      void sweep();
    }, intervals.sweepMs);
    timer.unref();
  };

  /** Run a pass after any in progress; it schedules the next. */
  const sweep = (): Promise<void> => {
    clearTimeout(timer);
    passes = passes.then(async () => {
      if (closed) return;
      try {
        await pass();
      } catch (error) {
        onError(error);
      }
      schedule();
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
