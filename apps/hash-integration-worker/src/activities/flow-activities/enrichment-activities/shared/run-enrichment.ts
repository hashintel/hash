import { Context } from "@temporalio/activity";

import { stringifyError } from "@local/hash-isomorphic-utils/stringify-error";
import { StatusCode } from "@local/status";

import type { Status } from "@local/status";

/** How a provider's request failed: as the provider's client reports it, or because the worker isn't set up for it. */
export type EnrichmentFailureOutcome =
  /** The worker has no credentials or configuration for the lookup. Nothing was sent. */
  | "notConfigured"
  /** The provider refused the request, and would refuse it again. */
  | "rejected"
  /** The provider couldn't be reached, or was too busy. A lookup it was asked to start didn't start. */
  | "unavailable"
  /** The request ended without an answer. A lookup it was asked to start may have started. */
  | "unknown";

export class EnrichmentError extends Error {
  readonly outcome: EnrichmentFailureOutcome;

  constructor(
    outcome: EnrichmentFailureOutcome,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "EnrichmentError";
    this.outcome = outcome;
  }
}

export type EnrichmentRunState<Result> =
  | { status: "running" }
  | { status: "found"; result: Result }
  | { status: "notFound" }
  | { status: "failed"; reason: string };

/** A paid lookup that a provider runs in the background: started once, then polled until it finishes. */
export type EnrichmentLookup<Input, Result> = {
  /**
   * Starts the lookup, which the provider may charge for.
   *
   * @throws {EnrichmentError} if it wasn't started, or may not have been (`outcome: "unknown"`)
   */
  start: (input: Input) => Promise<{ runId: string }>;
  /** @throws {EnrichmentError} if the run's state couldn't be read */
  getRunState: (runId: string) => Promise<EnrichmentRunState<Result>>;
};

/** Recorded as the activity's heartbeat details once the lookup has started, for a retry to resume from. */
type EnrichmentHeartbeatDetails = {
  runId: string;
  /** When the lookup started, in milliseconds since the epoch. */
  submittedAt: number;
};

const enrichmentPollIntervalMs = 5_000;

const enrichmentDeadlineMs = 15 * 60_000;

/** Well inside the 60 seconds the actions' activity settings allow between heartbeats. */
const heartbeatIntervalMs = 15_000;

/**
 * How long starting a lookup may take before the attempt heartbeats without a run ID. A start that isn't waiting out a
 * rate limit is done by then, so its run ID is still the attempt's first heartbeat.
 */
const startHeartbeatDelayMs = 30_000;

const failure = (code: StatusCode, message: string): Status<never> => ({
  code,
  message,
  contents: [],
});

const notStartedAgain =
  "It wasn't started again, to avoid paying for it twice.";

/**
 * Runs a paid lookup and returns the outputs `toOutputs` makes of its result, or of `null` if the provider found
 * nothing, which succeeds so that a flow can branch on it.
 *
 * Providers charge for every lookup they start and don't deduplicate them, so a step never starts a second one:
 * - It heartbeats the lookup's run ID as soon as it starts. Temporal records an attempt's first heartbeat at once, so
 *   an attempt that ends after starting a lookup leaves its run ID to the next attempt, which waits for that lookup
 *   instead.
 * - It doesn't heartbeat before that unless starting takes over 30 seconds, as it can while the provider's client waits
 *   out a rate limit. Without a heartbeat the attempt would time out and be retried, and still go on to start a lookup
 *   that nobody reads. The run ID is then not the attempt's first heartbeat, and Temporal throttles later ones, so an
 *   attempt that ends soon after such a start can leave no run ID.
 * - An attempt after the first with no run ID to resume fails: the attempt before may have started a lookup without
 *   having recorded it.
 * - A start that ended without an answer fails the step, saying the lookup may have started.
 *
 * It polls every 5 seconds, heartbeating each time, and fails once the lookup has run for 15 minutes. An attempt that
 * resumes a lookup after that reads its result once before failing, as the lookup is already paid for.
 */
export const runEnrichment = async <Input, Result, Output>({
  lookup,
  input,
  toOutputs,
}: {
  lookup: EnrichmentLookup<Input, Result>;
  input: Input;
  toOutputs: (result: Result | null) => Output[];
}): Promise<Status<{ outputs: Output[] }>> => {
  const context = Context.current();

  const resumable = context.info.heartbeatDetails as
    | Partial<EnrichmentHeartbeatDetails>
    | undefined;

  let details: EnrichmentHeartbeatDetails;

  if (
    typeof resumable?.runId === "string" &&
    typeof resumable.submittedAt === "number"
  ) {
    details = { runId: resumable.runId, submittedAt: resumable.submittedAt };

    context.log.info(
      `Resuming the lookup an earlier attempt started (run ${details.runId})`,
    );
  } else if (context.info.attempt > 1) {
    return failure(
      StatusCode.Unknown,
      `An earlier attempt of this step ended without finishing, and may have started a lookup that is paid for. ${notStartedAgain}`,
    );
  } else {
    let heartbeatingStart: ReturnType<typeof setInterval> | undefined;

    const firstStartHeartbeat = setTimeout(() => {
      context.heartbeat();
      heartbeatingStart = setInterval(() => {
        context.heartbeat();
      }, heartbeatIntervalMs);
    }, startHeartbeatDelayMs);

    try {
      const { runId } = await lookup.start(input);
      details = { runId, submittedAt: Date.now() };
    } catch (error) {
      const outcome =
        error instanceof EnrichmentError ? error.outcome : "unknown";
      const reason = error instanceof Error ? error.message : String(error);

      /* The status shows only the message; the error's cause is for the worker's logs. */
      context.log.warn(`Couldn't start the lookup: ${stringifyError(error)}`);

      switch (outcome) {
        case "notConfigured":
          return failure(StatusCode.FailedPrecondition, reason);
        case "rejected":
          return failure(
            StatusCode.FailedPrecondition,
            `The lookup wasn't started: ${reason}`,
          );
        case "unavailable":
          return failure(
            StatusCode.Unavailable,
            `The lookup wasn't started: ${reason}`,
          );
        case "unknown":
          return failure(
            StatusCode.Unknown,
            `The lookup may have started: starting it ended without an answer (${reason}). ${notStartedAgain}`,
          );
      }
    } finally {
      clearTimeout(firstStartHeartbeat);
      clearInterval(heartbeatingStart);
    }

    context.heartbeat(details);
  }

  const { runId, submittedAt } = details;

  /*
   * Reading the run's state can outlast the heartbeat timeout, e.g. while the provider's client waits out a rate
   * limit, so the attempt also heartbeats on a timer for as long as it polls.
   */
  const heartbeating = setInterval(() => {
    context.heartbeat(details);
  }, heartbeatIntervalMs);

  try {
    for (;;) {
      let state: EnrichmentRunState<Result> | undefined;

      try {
        state = await lookup.getRunState(runId);
      } catch (error) {
        const outcome =
          error instanceof EnrichmentError ? error.outcome : "unknown";
        const reason = error instanceof Error ? error.message : String(error);

        if (outcome === "rejected" || outcome === "notConfigured") {
          return failure(
            StatusCode.FailedPrecondition,
            `The lookup's result couldn't be read (run ${runId}): ${reason}`,
          );
        }

        /* The lookup is unaffected, so it is polled again until the deadline. */
        context.log.warn(
          `Couldn't read the state of run ${runId}, trying again: ${reason}`,
        );
      }

      context.heartbeat(details);

      if (state?.status === "found" || state?.status === "notFound") {
        return {
          code: StatusCode.Ok,
          contents: [
            {
              outputs: toOutputs(
                state.status === "found" ? state.result : null,
              ),
            },
          ],
        };
      }

      if (state?.status === "failed") {
        return failure(
          StatusCode.Internal,
          `The lookup failed (run ${runId}): ${state.reason}`,
        );
      }

      /* Checked after a read, so that an attempt that resumes a lookup past its deadline still reads its result. */
      if (Date.now() - submittedAt >= enrichmentDeadlineMs) {
        return failure(
          StatusCode.DeadlineExceeded,
          `The lookup didn't finish within ${enrichmentDeadlineMs / 60_000} minutes (run ${runId}), so the step stopped waiting for it.`,
        );
      }

      await context.sleep(enrichmentPollIntervalMs);
    }
  } finally {
    clearInterval(heartbeating);
  }
};
