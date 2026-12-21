import { use } from "react";

import { SimulationContext } from "../../../../../../../react/simulation/context";
import { RunSettingsPicker } from "../run-settings-picker";
import { runIsUnderWay } from "./run-is-under-way";

/** The run settings, which the Simulation Settings tab adds to the panel's header. */
export const SimulationSettingsHeaderActions: React.FC = () => {
  const { state } = use(SimulationContext);
  return <RunSettingsPicker locked={runIsUnderWay(state)} />;
};
