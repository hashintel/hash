import { use, useState } from "react";

import { Button } from "@hashintel/ds-components";
import { generatePetrinautId, scenarioSchema } from "@hashintel/petrinaut-core";

import { usePetrinautMutations } from "../../../../../../react";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import { DrawerErrorDisplay } from "../drawer-error-display";
import { useReturnToExperiment } from "../experiments/experiment-setups";
import { SimulationPanel } from "../shared/simulation-panel";
import {
  AdHocScenarioAuthoringBody,
  useAdHocScenarioAuthoring,
} from "./ad-hoc-scenario-authoring";

/**
 * The creation drawer's content: the expose-mode scenario form under Name
 * and Description. A child of the drawer so its hook and LSP session mount
 * only while the drawer is open.
 */
const CreateScenarioContent = ({ onClose }: { onClose: () => void }) => {
  const { petriNetDefinition } = use(SDCPNContext);
  const { addScenario } = usePetrinautMutations();
  const { navigateTo } = use(EditorContext);
  const { pendingReturn, returnTo } = useReturnToExperiment();
  // Opened by the experiment drawer's "Create scenario": closing goes back
  // to that drawer, on the new scenario when one was created.
  const returning =
    pendingReturn !== null && pendingReturn.editingScenarioId === null;
  const close = () => {
    if (returning) {
      returnTo();
    } else {
      onClose();
    }
  };
  const existingScenarioNames = new Set(
    (petriNetDefinition.scenarios ?? []).map((scenario) => scenario.name),
  );
  // A schema rejection after a passing form would otherwise be a silent
  // no-op click; surface it in the footer instead.
  const [saveError, setSaveError] = useState<string | null>(null);
  const authoring = useAdHocScenarioAuthoring({ existingScenarioNames });
  // Set by the first Create with a required place left empty; from then on
  // the empty required places carry a warning until they are filled.
  const [triedCreate, setTriedCreate] = useState(false);
  const missingRequiredNames = petriNetDefinition.places
    .filter((place) => authoring.missingRequiredPlaceIds.has(place.id))
    .map((place) => place.name);
  const requiredWarning = !triedCreate
    ? null
    : missingRequiredNames.length === 0
      ? null
      : missingRequiredNames.length <= 3
        ? `Add initial values to ${missingRequiredNames.join(", ")}: required by the net.`
        : `Add initial values to the ${missingRequiredNames.length} places marked as required.`;

  // Returns the new scenario's id, or null when nothing was saved.
  const save = (): string | null => {
    if (authoring.missingRequiredPlaceIds.size > 0) {
      setTriedCreate(true);
      return null;
    }
    const scenario = authoring.buildScenario(generatePetrinautId());
    if (!scenario) {
      return null;
    }
    // Final structural validation against the persistence schema.
    const result = scenarioSchema.safeParse(scenario);
    if (!result.success) {
      setSaveError(
        result.error.issues[0]?.message ?? "The scenario failed validation.",
      );
      return null;
    }
    addScenario(result.data);
    return result.data.id;
  };

  const saveAndClose = () => {
    const scenarioId = save();
    if (scenarioId === null) {
      return;
    }
    if (returning) {
      returnTo(scenarioId);
    } else {
      onClose();
    }
  };

  // Save, then straight to a new experiment copying the new scenario.
  const saveAndRun = () => {
    const scenarioId = save();
    if (scenarioId !== null) {
      navigateTo({
        globalMode: "simulate",
        simulateViewMode: "experiments",
        simulateDrawer: { type: "create-experiment", scenarioId },
      });
    }
  };

  return (
    <SimulationPanel title="Create a scenario" onClose={close} layer="creation">
      <SimulationPanel.Header description="Initial configurations of tokens that can be quickly loaded in to 'Model' or 'Simulate' mode" />
      <AdHocScenarioAuthoringBody
        authoring={authoring}
        placesCollapsed
        flagMissingRequired={triedCreate}
      />
      <SimulationPanel.Footer
        secondaryActions={
          <DrawerErrorDisplay
            count={
              authoring.errorCount +
              (saveError ? 1 : 0) +
              (requiredWarning ? 1 : 0)
            }
            firstMessage={
              authoring.firstError ?? requiredWarning ?? saveError ?? undefined
            }
          />
        }
        actions={
          <>
            <Button variant="subtle" tone="neutral" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="subtle"
              tone="neutral"
              size="sm"
              disabled={!authoring.canSave}
              tooltip={authoring.firstError}
              onClick={saveAndClose}
            >
              Create
            </Button>
            <Button
              variant="solid"
              tone="neutral"
              size="sm"
              disabled={!authoring.canSave}
              tooltip={
                authoring.firstError ??
                "Create and set up an experiment with this scenario"
              }
              onClick={saveAndRun}
            >
              Create & run
            </Button>
          </>
        }
      />
    </SimulationPanel>
  );
};

interface CreateScenarioDrawerProps {
  open: boolean;
  onClose: () => void;
}

export const CreateScenarioDrawer = ({
  open,
  onClose,
}: CreateScenarioDrawerProps) => {
  if (!open) {
    return null;
  }
  return <CreateScenarioContent onClose={onClose} />;
};
