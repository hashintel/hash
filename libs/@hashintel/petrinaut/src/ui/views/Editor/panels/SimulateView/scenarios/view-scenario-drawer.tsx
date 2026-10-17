import { use, useState } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  adHocStateFromScenario,
  scenarioSchema,
  type Scenario,
} from "@hashintel/petrinaut-core";

import { usePetrinautMutations } from "../../../../../../react";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import { DrawerErrorDisplay } from "../drawer-error-display";
import {
  SimulationPanel,
  SimulationPanelPresence,
} from "../shared/simulation-panel";
import {
  AdHocScenarioAuthoringBody,
  useAdHocScenarioAuthoring,
} from "./ad-hoc-scenario-authoring";

const migrationNoteStyle = css({
  fontSize: "xs",
  color: "neutral.s90",
  margin: "[0]",
});

export const perPlaceMigrationNote =
  "Saving stores this scenario in the form's format.";

/**
 * Editing a saved scenario, whatever format stores it: the expose-mode form
 * seeded through `adHocStateFromScenario`. A scenario stored per place
 * opens converted and is rewritten in the form's format only when the user
 * saves; a scenario that defines its initial state as code keeps that code
 * verbatim and edits its name, description, Variables and Parameters here.
 * Remounts through `key` when the scenario changes.
 */
export const ViewScenarioContent = ({
  scenario,
  onClose,
}: {
  scenario: Scenario;
  onClose: () => void;
}) => {
  const { extensions, petriNetDefinition } = use(SDCPNContext);
  const { updateScenario } = usePetrinautMutations();
  const { navigateTo } = use(EditorContext);
  // Names of the other scenarios, so this one can keep its current name.
  const existingScenarioNames = new Set(
    (petriNetDefinition.scenarios ?? [])
      .filter((candidate) => candidate.id !== scenario.id)
      .map((candidate) => candidate.name),
  );
  // A schema rejection after a passing form would otherwise be a silent
  // no-op click; surface it in the footer instead.
  const [saveError, setSaveError] = useState<string | null>(null);

  // The same context the authoring hook synthesizes against, so an
  // override the form could not show (a parameter the net no longer has,
  // or any parameter while the extension is off) is dropped on open rather
  // than blocking Save.
  const source = adHocStateFromScenario(scenario, {
    netParameters: extensions.parameters ? petriNetDefinition.parameters : [],
    places: petriNetDefinition.places,
    types: extensions.colors ? petriNetDefinition.types : [],
  });
  const authoring = useAdHocScenarioAuthoring({
    initial: {
      name: scenario.name,
      description: scenario.description ?? "",
      state: source.state,
    },
    existingScenarioNames,
    ...(source.kind === "code"
      ? {
          code: {
            body: source.code,
            parameters: scenario.scenarioParameters,
          },
        }
      : {}),
  });

  const save = (): boolean => {
    const updated = authoring.buildScenario(scenario.id);
    if (!updated) {
      return false;
    }
    const result = scenarioSchema.safeParse(updated);
    if (!result.success) {
      setSaveError(
        result.error.issues[0]?.message ?? "The scenario failed validation.",
      );
      return false;
    }
    updateScenario({
      scenarioId: scenario.id,
      update: {
        name: result.data.name,
        description: result.data.description,
        scenarioParameters: result.data.scenarioParameters,
        parameterOverrides: result.data.parameterOverrides,
        initialState: result.data.initialState,
      },
    });
    return true;
  };

  const saveAndClose = () => {
    if (save()) {
      onClose();
    }
  };

  // Save, then straight to a new experiment copying this scenario.
  const saveAndRun = () => {
    if (save()) {
      navigateTo({
        globalMode: "simulate",
        simulateViewMode: "experiments",
        simulateDrawer: { type: "create-experiment", scenarioId: scenario.id },
      });
    }
  };

  return (
    <>
      <AdHocScenarioAuthoringBody authoring={authoring}>
        {source.kind === "per_place" ? (
          <p className={migrationNoteStyle}>{perPlaceMigrationNote}</p>
        ) : null}
      </AdHocScenarioAuthoringBody>
      <SimulationPanel.Footer
        secondaryActions={
          <DrawerErrorDisplay
            count={authoring.errorCount + (saveError ? 1 : 0)}
            firstMessage={authoring.firstError ?? saveError ?? undefined}
          />
        }
        actions={
          <>
            <Button variant="subtle" tone="neutral" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button
              variant="subtle"
              tone="neutral"
              size="sm"
              disabled={!authoring.canSave}
              tooltip={authoring.firstError}
              onClick={saveAndClose}
            >
              Save
            </Button>
            <Button
              variant="solid"
              tone="neutral"
              size="sm"
              disabled={!authoring.canSave}
              tooltip={
                authoring.firstError ??
                "Save and set up an experiment with this scenario"
              }
              onClick={saveAndRun}
            >
              Save & run
            </Button>
          </>
        }
      />
    </>
  );
};

interface ViewScenarioDrawerProps {
  open: boolean;
  onClose: () => void;
  scenario: Scenario | undefined;
}

export const ViewScenarioDrawer = ({
  open,
  onClose,
  scenario,
}: ViewScenarioDrawerProps) => {
  return (
    <SimulationPanelPresence>
      {open && scenario ? (
        <SimulationPanel title={scenario.name} onClose={onClose}>
          <SimulationPanel.Header />
          <ViewScenarioContent
            key={scenario.id}
            scenario={scenario}
            onClose={onClose}
          />
        </SimulationPanel>
      ) : null}
    </SimulationPanelPresence>
  );
};
