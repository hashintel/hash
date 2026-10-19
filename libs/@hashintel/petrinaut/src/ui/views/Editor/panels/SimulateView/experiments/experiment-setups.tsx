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
 * - The form the create drawer held when one of its scenario shortcuts
 *   (Edit scenario, Create scenario) left it, so closing the scenario brings
 *   the user back to the experiment as they left it.
 */
import { createContext, use, useCallback, useMemo, useState } from "react";

import { EditorContext } from "../../../../../../react/state/editor-context";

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

/** The experiment drawer as a scenario shortcut left it. */
export type ExperimentReturn = {
  setup: ExperimentSetup;
  /** The scenario "Edit scenario" opened; null when it was "Create scenario". */
  editingScenarioId: string | null;
};

export type ExperimentSetupsValue = {
  /** The form each experiment of this session was created from. */
  setups: ReadonlyMap<string, ExperimentSetup>;
  recordSetup: (experimentId: string, setup: ExperimentSetup) => void;
  /** The experiments whose results the user saved. */
  savedExperimentIds: ReadonlySet<string>;
  saveResults: (experimentId: string) => void;
  /** Set while a scenario opened from the experiment drawer is on screen. */
  pendingReturn: ExperimentReturn | null;
  setPendingReturn: (pendingReturn: ExperimentReturn | null) => void;
};

export const ExperimentSetupsContext = createContext<ExperimentSetupsValue>({
  setups: new Map(),
  recordSetup: () => {},
  savedExperimentIds: new Set(),
  saveResults: () => {},
  pendingReturn: null,
  setPendingReturn: () => {},
});

/**
 * The experiment drawer's scenario shortcuts and the scenario panels they
 * open share this: the drawer stashes its form with `leaveFor` before it
 * navigates away; the panel's close actions call `returnTo`, which reopens
 * the drawer (optionally on another scenario, e.g. the one just created).
 * The drawer takes the stash when it mounts.
 */
export const useReturnToExperiment = () => {
  const { pendingReturn, setPendingReturn } = use(ExperimentSetupsContext);
  const { navigateTo } = use(EditorContext);
  const returnTo = (scenarioId?: string) => {
    navigateTo({
      globalMode: "simulate",
      simulateViewMode: "experiments",
      simulateDrawer: {
        type: "create-experiment",
        ...(scenarioId === undefined ? {} : { scenarioId }),
      },
      // The scenario panel was the selection; leave it behind.
      selection: new Map(),
    });
  };
  return { pendingReturn, leaveFor: setPendingReturn, returnTo };
};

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
  const [pendingReturn, setPendingReturn] = useState<ExperimentReturn | null>(
    null,
  );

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
    () => ({
      setups,
      recordSetup,
      savedExperimentIds,
      saveResults,
      pendingReturn,
      setPendingReturn,
    }),
    [setups, recordSetup, savedExperimentIds, saveResults, pendingReturn],
  );

  return (
    <ExperimentSetupsContext value={value}>{children}</ExperimentSetupsContext>
  );
};
