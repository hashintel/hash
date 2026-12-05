import { use } from "react";

import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import { usePetrinautMutations } from "../../../../../../react/editing/use-petrinaut-mutations";
import { SimulationPanel } from "../shared/simulation-panel";
import { validateNewEntityId } from "../shared/validate-new-entity-id";
import {
  AdHocScenarioAuthoringBody,
  AdHocScenarioAuthoringFooter,
} from "./ad-hoc-scenario-authoring";
import { useAdHocScenarioAuthoring } from "./use-ad-hoc-scenario-authoring";

/**
 * The creation drawer: the expose-mode scenario form under ID and
 * Description. The ID typed is the id the scenario is created with.
 */
export const CreateScenarioDrawer = ({ onClose }: { onClose: () => void }) => {
  const { petriNetDefinition } = use(SDCPNContext);
  const { addScenario } = usePetrinautMutations();
  const authoring = useAdHocScenarioAuthoring({
    validateId: (draft) =>
      validateNewEntityId(petriNetDefinition, "scenario", draft),
  });

  const save = () => {
    const scenario = authoring.scenarioToSave();
    if (scenario) {
      addScenario(scenario);
      onClose();
    }
  };

  return (
    <SimulationPanel
      title="Create a scenario"
      onClose={onClose}
      layer="creation"
    >
      <SimulationPanel.Header description="Initial configurations of tokens that can be quickly loaded in to 'Model' or 'Simulate' mode" />
      <AdHocScenarioAuthoringBody authoring={authoring} />
      <AdHocScenarioAuthoringFooter
        authoring={authoring}
        closeLabel="Cancel"
        saveLabel="Create"
        onClose={onClose}
        onSave={save}
      />
    </SimulationPanel>
  );
};
