import { use, useState } from "react";

import { Button } from "@hashintel/ds-components";
import { generatePetrinautId } from "@hashintel/petrinaut-core";

import { usePetrinautMutations } from "../../../../../../../react/hooks/use-petrinaut-mutations";
import { isOptimizationActive } from "../../../../../../../react/optimizations/context";
import { SDCPNContext } from "../../../../../../../react/state/sdcpn-context";
import { formatNumber } from "../../shared/format-value";

import type { ExperimentRecord } from "../../../../../../../react/experiments/context";
import type { OptimizationRecord } from "../../../../../../../react/optimizations/context";
import type { Scenario } from "@hashintel/petrinaut-core";

/**
 * The study's best configuration as a scenario of the net: the experiment's
 * scenario with each parameter's default replaced by the value the best
 * trial tested. Parameters the study did not optimize keep the value the
 * experiment fixed them at. Null without a scenario or a best trial.
 */
export const bestConfigurationScenario = (
  experiment: ExperimentRecord,
  study: OptimizationRecord,
  takenNames: ReadonlySet<string>,
): Scenario | null => {
  const { best } = study;
  const base = experiment.scenario;
  if (best === null || base === null) {
    return null;
  }
  const baseName = `Best of ${experiment.name}`;
  let name = baseName;
  for (let n = 2; takenNames.has(name); n++) {
    name = `${baseName} ${n}`;
  }
  return {
    ...base,
    id: generatePetrinautId(),
    name,
    description: `The best configuration found by "${experiment.name}": trial ${best.trial + 1}, objective ${formatNumber(best.objective)}.`,
    scenarioParameters: base.scenarioParameters.map((parameter) => {
      const value =
        best.parameters[parameter.identifier] ??
        experiment.scenarioParameterValues[parameter.identifier];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return parameter;
      }
      return {
        ...parameter,
        default: parameter.type === "integer" ? Math.round(value) : value,
      };
    }),
  };
};

export type BestScenarioSave = {
  /** Saves the best configuration; null while nothing can be saved yet. */
  save: (() => void) | null;
  /** Why `save` is null, for the disabled button's tooltip. */
  reason: string | null;
  /** The name of the scenario saved from this study, once saved. */
  savedName: string | null;
};

const NONE: BestScenarioSave = {
  save: null,
  reason: "No optimization to save from",
  savedName: null,
};

/**
 * Saving a study's best configuration as a scenario of the net. Available
 * once the study has finished running and found a best trial; remembers the
 * scenario it saved so the button does not offer a second copy.
 */
export const useSaveBestAsScenario = (
  experiment: ExperimentRecord,
  study: OptimizationRecord | null,
): BestScenarioSave => {
  const { petriNetDefinition } = use(SDCPNContext);
  const { addScenario } = usePetrinautMutations();
  const [saved, setSaved] = useState<{
    studyId: string;
    name: string;
  } | null>(null);

  if (study === null) {
    return NONE;
  }
  const savedName = saved?.studyId === study.id ? saved.name : null;
  if (savedName !== null) {
    return { save: null, reason: null, savedName };
  }
  if (isOptimizationActive(study)) {
    return {
      save: null,
      reason: "Available once the optimization finishes",
      savedName: null,
    };
  }
  if (study.best === null) {
    return { save: null, reason: "No best trial to save", savedName: null };
  }
  if (experiment.scenario === null) {
    return {
      save: null,
      reason:
        "This experiment runs the net's own marking, so there is no scenario to save",
      savedName: null,
    };
  }
  return {
    save: () => {
      const scenario = bestConfigurationScenario(
        experiment,
        study,
        new Set(
          (petriNetDefinition.scenarios ?? []).map((existing) => existing.name),
        ),
      );
      if (scenario === null) {
        return;
      }
      addScenario(scenario);
      setSaved({ studyId: study.id, name: scenario.name });
    },
    reason: null,
    savedName: null,
  };
};

/**
 * The "Save as scenario" button over a study's best trial: disabled with a
 * reason until the study finishes, "Saved" once the scenario exists.
 */
export const SaveBestAsScenarioButton = ({
  save,
  variant = "subtle",
}: {
  save: BestScenarioSave;
  variant?: "subtle" | "solid";
}) => (
  <Button
    size="xs"
    variant={variant}
    tone="neutral"
    iconName="fileLines"
    disabled={save.save === null}
    tooltip={
      save.savedName !== null
        ? `Saved as "${save.savedName}"`
        : (save.reason ??
          "Save the best trial's parameter values as a scenario of the net")
    }
    data-save-best-as-scenario
    onClick={() => save.save?.()}
  >
    {save.savedName !== null ? "Saved as scenario" : "Save as scenario"}
  </Button>
);
