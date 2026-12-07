import { use } from "react";

import { css } from "@hashintel/ds-helpers/css";
import {
  adHocStateFromScenario,
  type Scenario,
  scenarioLabel,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import { usePetrinautMutations } from "../../../../../../react/editing/use-petrinaut-mutations";
import { useRenameEntity } from "../../../../../../react/editing/use-rename-entity";
import {
  SimulationPanel,
  SimulationPanelPresence,
} from "../shared/simulation-panel";
import {
  AdHocScenarioAuthoringBody,
  AdHocScenarioAuthoringFooter,
} from "./ad-hoc-scenario-authoring";
import {
  scenarioFormContext,
  useAdHocScenarioAuthoring,
} from "./use-ad-hoc-scenario-authoring";

const migrationNoteStyle = css({
  fontSize: "xs",
  color: "neutral.s90",
  margin: "[0]",
});

const perPlaceMigrationNote =
  "Saving stores this scenario in the form's format.";

/**
 * Editing a saved scenario, whatever format stores it: the expose-mode form
 * seeded through `adHocStateFromScenario`. A scenario stored per place
 * opens converted and is rewritten in the form's format only when the user
 * saves; a scenario that defines its initial state as code keeps that code
 * verbatim and edits its ID, name, description, Variables and Parameters
 * here.
 * A change to the ID renames the scenario on save, before the rest is
 * stored under the new id. Remounts through `key` when the scenario changes.
 */
const ViewScenarioContent = ({
  scenario,
  onClose,
}: {
  scenario: Scenario;
  onClose: () => void;
}) => {
  const { extensions, petriNetDefinition } = use(SDCPNContext);
  const { updateScenario } = usePetrinautMutations();
  const { rename, validate } = useRenameEntity();

  // The context the authoring hook synthesizes against, so an override the
  // form could not show (a parameter the net no longer has, or any
  // parameter while the extension is off) is dropped on open rather than
  // blocking Save.
  const source = adHocStateFromScenario(
    scenario,
    scenarioFormContext(extensions, petriNetDefinition),
  );
  const authoring = useAdHocScenarioAuthoring({
    initial: {
      id: scenario.id,
      name: scenario.name ?? "",
      description: scenario.description ?? "",
      state: source.state,
    },
    validateId: (draft) =>
      validate({ kind: "scenario", id: scenario.id }, draft),
    ...(source.kind === "code"
      ? {
          code: {
            body: source.code,
            parameters: scenario.scenarioParameters,
          },
        }
      : {}),
  });

  const save = () => {
    const updated = authoring.scenarioToSave();
    if (!updated) {
      return;
    }
    // The id changes first, so what names the scenario follows it. A rename
    // that is refused saves nothing: the scenario the update would name does
    // not exist.
    if (
      updated.id !== scenario.id &&
      !rename({ kind: "scenario", id: scenario.id, to: updated.id })
    ) {
      return;
    }
    updateScenario({
      scenarioId: updated.id,
      update: {
        name: updated.name,
        description: updated.description,
        scenarioParameters: updated.scenarioParameters,
        parameterOverrides: updated.parameterOverrides,
        initialState: updated.initialState,
      },
    });
    onClose();
  };

  return (
    <>
      <AdHocScenarioAuthoringBody authoring={authoring}>
        {source.kind === "per_place" ? (
          <p className={migrationNoteStyle}>{perPlaceMigrationNote}</p>
        ) : null}
      </AdHocScenarioAuthoringBody>
      <AdHocScenarioAuthoringFooter
        authoring={authoring}
        closeLabel="Close"
        saveLabel="Save"
        onClose={onClose}
        onSave={save}
      />
    </>
  );
};

interface ViewScenarioDrawerProps {
  onClose: () => void;
  /** The scenario shown; the drawer is closed while there is none. */
  scenario: Scenario | undefined;
}

export const ViewScenarioDrawer = ({
  onClose,
  scenario,
}: ViewScenarioDrawerProps) => {
  return (
    <SimulationPanelPresence>
      {scenario ? (
        <SimulationPanel title={scenarioLabel(scenario)} onClose={onClose}>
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
