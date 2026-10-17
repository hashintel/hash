/**
 * PROTOTYPE: what the results panel's end-of-experiment actions need and the
 * backend does not keep yet.
 *
 * - The form an experiment was created from, keyed by experiment id, so
 *   "Modify and rerun" can open the create drawer filled in exactly as it
 *   was: mode, scenario, Variables, metrics, constraints, objective, runs.
 *   Held in memory for the session, as the experiments themselves are.
 * - Which experiments' results the user saved. Saving is a flag here; the
 *   real store comes with the backend. Kept in `localStorage` so a reload
 *   shows the same "Results saved" state.
 */
import { createContext, useCallback, useMemo, useState } from "react";

import type { ExperimentParameterInput } from "../../../../../../react/experiments/parameter-grid";
import type {
  ExperimentMetricDraft,
  ExperimentMode,
} from "./create-experiment-drawer";
import type { ConstraintDraftsState } from "./create-experiment-drawer/constraint-drafts";
import type { InitialPlaceOverrides } from "./experiment-scenario-run";
import type { SweepObjectiveDraft } from "./shared/sweep-objective";
import type { AdHocScenarioState } from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

/** The create drawer's form at the moment it created an experiment. */
export type ExperimentSetup = {
  name: string;
  experimentMode: ExperimentMode;
  scenarioId: string | null;
  paramInputs: Record<string, ExperimentParameterInput>;
  adHocState: AdHocScenarioState | null;
  initialPlaceOverrides: InitialPlaceOverrides;
  runCount: string;
  seed: string;
  dt: string;
  maxTime: string;
  metricDrafts: readonly ExperimentMetricDraft[];
  constraintDrafts: ConstraintDraftsState;
  objectiveDraft: SweepObjectiveDraft;
  gpuRequested: boolean;
};

export type ExperimentSetupsValue = {
  /** The form each experiment of this session was created from. */
  setups: ReadonlyMap<string, ExperimentSetup>;
  recordSetup: (experimentId: string, setup: ExperimentSetup) => void;
  /** The experiments whose results the user saved. */
  savedExperimentIds: ReadonlySet<string>;
  saveResults: (experimentId: string) => void;
};

export const ExperimentSetupsContext = createContext<ExperimentSetupsValue>({
  setups: new Map(),
  recordSetup: () => {},
  savedExperimentIds: new Set(),
  saveResults: () => {},
});

const SAVED_STORAGE_KEY = "petrinaut:saved-experiments";

const readSavedIds = (): Set<string> => {
  if (typeof window === "undefined") {
    return new Set();
  }
  try {
    const raw = window.localStorage.getItem(SAVED_STORAGE_KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === "string")
        : [],
    );
  } catch {
    return new Set();
  }
};

export const ExperimentSetupsProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const [setups, setSetups] = useState<ReadonlyMap<string, ExperimentSetup>>(
    () => new Map(),
  );
  const [savedExperimentIds, setSavedExperimentIds] =
    useState<ReadonlySet<string>>(readSavedIds);

  const recordSetup = useCallback(
    (experimentId: string, setup: ExperimentSetup) => {
      setSetups((current) => new Map(current).set(experimentId, setup));
    },
    [],
  );

  const saveResults = useCallback((experimentId: string) => {
    setSavedExperimentIds((current) => {
      if (current.has(experimentId)) {
        return current;
      }
      const next = new Set(current).add(experimentId);
      try {
        window.localStorage.setItem(
          SAVED_STORAGE_KEY,
          JSON.stringify([...next]),
        );
      } catch {
        // Storage full or unavailable: the flag still holds for the session.
      }
      return next;
    });
  }, []);

  const value = useMemo<ExperimentSetupsValue>(
    () => ({ setups, recordSetup, savedExperimentIds, saveResults }),
    [setups, recordSetup, savedExperimentIds, saveResults],
  );

  return (
    <ExperimentSetupsContext value={value}>{children}</ExperimentSetupsContext>
  );
};
