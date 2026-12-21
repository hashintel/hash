import {
  compileScenario,
  entityLabel,
  type ImportStates,
  inlineImports,
  type PetrinautExperimentRequest,
  petrinautExperimentRequestSchema,
  type PetrinautExtensionSettings,
  resolvedLibraries,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import {
  compileHirArtifacts,
  lowerScenarioToHir,
} from "@hashintel/petrinaut-core/hir";

/** One part of a request's code that doesn't compile, with Petrinaut's message. */
export type ExperimentCodeError = {
  readonly item: "scenario" | "metric";
  readonly id: string;
  readonly name: string;
  /** What Petrinaut's own messages call the item: its title, or else its name. */
  readonly label: string;
  readonly message: string;
};

export type ExperimentCodeCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly errors: readonly ExperimentCodeError[] };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Compiles the code of the scenario and metrics `request` names, as the run
 * compiles it when it creates the experiment: on `net` with its imports
 * inlined, at the request's fixed values or the scenario's defaults.
 *
 * What the run checks before it creates anything is left to it: a request
 * that doesn't parse, or names a scenario or metric the net doesn't have,
 * passes here and fails there.
 */
export const checkExperimentCode = ({
  net: document,
  imports,
  extensions,
  request: rawRequest,
}: {
  net: SDCPN;
  imports: ImportStates;
  extensions: PetrinautExtensionSettings;
  request: PetrinautExperimentRequest;
}): ExperimentCodeCheck => {
  const parsed = petrinautExperimentRequestSchema.safeParse(rawRequest);
  if (!parsed.success) return { ok: true };
  const request = parsed.data;
  const inlined = inlineImports(document, resolvedLibraries(imports));
  // The run leaves out the net's parameters while their extension is off.
  const net = extensions.parameters ? inlined : { ...inlined, parameters: [] };
  const errors: ExperimentCodeError[] = [];

  const scenario = net.scenarios?.find(({ id }) => id === request.scenarioId);
  if (scenario) {
    const scenarioError = (message: string): ExperimentCodeError => ({
      item: "scenario",
      id: scenario.id,
      name: scenario.name,
      label: entityLabel(scenario),
      message,
    });
    // Swept parameters compile at their defaults first, as the run's do.
    const scenarioParameterValues = Object.fromEntries(
      scenario.scenarioParameters.map((parameter) => {
        const selected = request.scenarioParameterValues[parameter.name];
        return [
          parameter.name,
          Number(
            selected?.mode === "fixed" ? selected.value : parameter.default,
          ),
        ];
      }),
    );
    try {
      const hir = lowerScenarioToHir(scenario, {
        adHocContext: {
          netParameters: net.parameters,
          places: net.places,
          types: net.types,
        },
      });
      const outcome = compileScenario(
        scenario,
        hir,
        net.parameters,
        net.places,
        net.types,
        { scenarioParameterValues },
      );
      if (!outcome.ok)
        errors.push(
          ...outcome.errors.map(({ message }) => scenarioError(message)),
        );
    } catch (error) {
      // Some malformed scenarios make the compile throw instead of reporting.
      errors.push(scenarioError(messageOf(error)));
    }
  }

  const metrics = (net.metrics ?? []).filter(({ id }) =>
    request.metricIds.includes(id),
  );
  const { failures } = compileHirArtifacts({ ...net, metrics }, extensions);
  for (const failure of failures) {
    const metric = metrics.find(({ id }) => id === failure.itemId);
    if (failure.itemType !== "metric" || !metric) continue;
    errors.push({
      item: "metric",
      id: metric.id,
      name: metric.name,
      label: entityLabel(metric),
      message: failure.diagnostics.map(({ message }) => message).join("; "),
    });
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
};

/** What the page sends the check's worker: the net, imports and request as plain data. */
export type CheckWorkerRequest = Parameters<typeof checkExperimentCode>[0];

/** The worker's answer to a request: the check, or why it threw. */
export type CheckWorkerAnswer =
  | { readonly kind: "checked"; readonly check: ExperimentCodeCheck }
  | { readonly kind: "failed"; readonly message: string };

/** The check's worker's answer to `request`: the check, or why it threw. */
export const answerCheckRequest = (
  request: CheckWorkerRequest,
): CheckWorkerAnswer => {
  try {
    return { kind: "checked", check: checkExperimentCode(request) };
  } catch (error) {
    return { kind: "failed", message: messageOf(error) };
  }
};
