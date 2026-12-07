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
      ({ item, name, message }) =>
        `${item === "metric" ? "Metric" : "Scenario"} "${name}" did not compile: ${message}`,
    ),
  ].join("\n");

/**
 * How long the check may take, its worker's start included. A request's own
 * code compiles in well under a second; one that takes longer than this is
 * too large or repeats itself.
 */
export const experimentCodeCheckTimeLimitMs = 10_000;

/**
 * Runs `request` once its scenario and metric code compiles. Otherwise
 * starts nothing and resolves with a failed run's result naming the errors.
 *
 * The check runs in a worker, which loads on first use: it brings Petrinaut's
 * TypeScript lowering, and with it the TypeScript compiler, which stays out
 * of the main bundle and off the page's main thread. A check that takes
 * longer than `experimentCodeCheckTimeLimitMs`, or that `options.signal`
 * aborts, is stopped, and nothing starts.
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
  const outcome = await checkInWorker({
    createWorker: createCheckWorker,
    // Read once the worker has loaded, as late as the check can.
    readRequest: () => ({
      net: document.net.get(),
      imports: document.imports.get(),
      extensions: document.extensions,
      request,
    }),
    timeLimitMs: experimentCodeCheckTimeLimitMs,
    signal: options?.signal,
  });
  const unstarted = {
    experimentId: null,
    name: request.name,
    runsCompleted: 0,
    metrics: [],
  };
  switch (outcome.kind) {
    case "checked":
      return outcome.check.ok
        ? experiments.run(request, options)
        : {
            ...unstarted,
            status: "error",
            message: experimentCodeErrorMessage(outcome.check.errors),
          };
    case "aborted":
      // What a run whose signal aborted before it began resolves with.
      return {
        ...unstarted,
        status: "cancelled",
        message: "Experiment cancelled",
      };
    case "timedOut":
      return {
        ...unstarted,
        status: "error",
        message: `The experiment did not start because checking its code took longer than ${experimentCodeCheckTimeLimitMs / 1000} seconds. Its scenario or metric code is likely too large or repeats itself, for example by concatenating token arrays with themselves: simplify it and try again.`,
      };
    case "failed":
      return {
        ...unstarted,
        status: "error",
        message: `The experiment did not start because its code could not be checked: ${outcome.message}`,
      };
  }
};
