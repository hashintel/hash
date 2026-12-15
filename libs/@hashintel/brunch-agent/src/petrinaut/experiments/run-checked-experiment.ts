import { checkInWorker } from "./run-checked-experiment/check-in-worker";
import { createCheckWorker } from "./run-checked-experiment/create-check-worker";

import type { ExperimentCodeError } from "./run-checked-experiment/check-experiment-code";
import type {
  PetrinautExperimentRequest,
  PetrinautExperimentResult,
} from "@hashintel/petrinaut-core";
import type {
  PluginDocumentReader,
  PluginExperiments,
} from "@hashintel/petrinaut/ui/plugin";

export type {
  ExperimentCodeCheck,
  ExperimentCodeError,
} from "./run-checked-experiment/check-experiment-code";

/** The errors as a failed run's message, one line per error. */
export const experimentCodeErrorMessage = (
  errors: readonly ExperimentCodeError[],
): string =>
  [
    "The experiment did not start because its code does not compile:",
    ...errors.map(
      ({ item, label, message }) =>
        `${item === "metric" ? "Metric" : "Scenario"} "${label}" did not compile: ${message}`,
    ),
  ].join("\n");

/** The failed result of a run the check kept from starting. */
const didNotStart = (
  request: PetrinautExperimentRequest,
  message: string,
): PetrinautExperimentResult => ({
  status: "error",
  experimentId: null,
  name: request.name,
  message,
  runsCompleted: 0,
  metrics: [],
});

/**
 * How long the check may take once its worker has loaded. A request's own
 * code compiles in well under a second; one that takes longer than this is
 * too large or repeats itself.
 */
export const experimentCodeCheckTimeLimitMs = 10_000;

/**
 * How long the check's worker may take to load, before the check's own limit
 * starts. Loading fetches and parses a chunk of several megabytes, the
 * TypeScript compiler among it, which a slow connection or device stretches;
 * it says nothing about the request's code.
 */
export const experimentCodeCheckerStartTimeLimitMs = 30_000;

/**
 * Runs `request` once its scenario and metric code compiles. Otherwise
 * starts nothing and resolves with a failed run's result naming the errors.
 *
 * The check runs in a worker, which loads on first use: it brings Petrinaut's
 * TypeScript lowering, and with it the TypeScript compiler, which stays out
 * of the main bundle and off the page's main thread. A worker that takes
 * longer than `experimentCodeCheckerStartTimeLimitMs` to load, or a check
 * that then takes longer than `experimentCodeCheckTimeLimitMs`, is stopped,
 * and nothing starts; nor does anything start when the checker fails. Handing
 * such a request to the run unchecked would bring back what the check
 * prevents: a metric that doesn't compile leaves an `Error` row in Simulate's
 * experiment list that a plugin can't remove.
 *
 * The check reads the net and its imports when called, so it checks the net
 * as it was when the run was asked for. Nothing starts when either changes
 * before the run would start, while the worker loads or the check runs: the
 * run would compile code the check never saw. A check that `options.signal`
 * aborts is stopped and hands the call to Petrinaut's run, which returns its
 * cancelled result before creating anything.
 */
export const runCheckedExperiment = async (
  {
    document,
    experiments,
  }: {
    document: Pick<PluginDocumentReader, "net" | "imports" | "extensions">;
    experiments: Pick<PluginExperiments, "run">;
  },
  request: PetrinautExperimentRequest,
  options?: Parameters<PluginExperiments["run"]>[1],
): Promise<PetrinautExperimentResult> => {
  // Read before any await: callers reach here with the net they mean to run.
  const net = document.net.get();
  const imports = document.imports.get();
  const outcome = await checkInWorker({
    createWorker: createCheckWorker,
    request: { net, imports, extensions: document.extensions, request },
    startTimeLimitMs: experimentCodeCheckerStartTimeLimitMs,
    timeLimitMs: experimentCodeCheckTimeLimitMs,
    signal: options?.signal,
  });
  switch (outcome.kind) {
    case "checked":
      // The run reads the net when it starts, so it would compile an edit
      // made since the call. Each edit gives a new net or imports object.
      if (document.net.get() !== net || document.imports.get() !== imports)
        return didNotStart(
          request,
          "The experiment did not start because the net changed while its code was being checked. Ask for the experiment again to check and run it on the net as it is now.",
        );
      return outcome.check.ok
        ? experiments.run(request, options)
        : didNotStart(
            request,
            experimentCodeErrorMessage(outcome.check.errors),
          );
    case "aborted":
      // A run whose signal has aborted resolves as cancelled before it
      // creates anything, so Petrinaut gives the cancelled result itself.
      return experiments.run(request, options);
    case "startTimedOut":
      return didNotStart(
        request,
        `The experiment did not start because the checker for its code could not start within ${experimentCodeCheckerStartTimeLimitMs / 1000} seconds. This says nothing about the code: try again.`,
      );
    case "timedOut":
      return didNotStart(
        request,
        `The experiment did not start because checking its code took longer than ${experimentCodeCheckTimeLimitMs / 1000} seconds. Its scenario or metric code is likely too large or repeats itself, for example by concatenating token arrays with themselves: simplify it and try again.`,
      );
    case "failed":
      return didNotStart(
        request,
        `The experiment did not start because its code could not be checked: ${outcome.message}`,
      );
  }
};
