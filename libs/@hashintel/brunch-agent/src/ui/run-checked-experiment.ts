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
 * Runs `request` once its scenario and metric code compiles. Otherwise
 * starts nothing and resolves with a failed run's result naming the errors.
 *
 * The check loads on first use: it brings Petrinaut's TypeScript lowering,
 * and with it the TypeScript compiler, which stays out of the main bundle.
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
  const { checkExperimentCode } =
    await import("./run-checked-experiment/check-experiment-code");
  // Read after the import, so the check and the run see the same net.
  const check = checkExperimentCode({
    net: document.net.get(),
    imports: document.imports.get(),
    extensions: document.extensions,
    request,
  });
  if (check.ok) return experiments.run(request, options);
  return {
    status: "error",
    experimentId: null,
    name: request.name,
    message: experimentCodeErrorMessage(check.errors),
    runsCompleted: 0,
    metrics: [],
  };
};
