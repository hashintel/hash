import { createContext, use, useMemo, useState } from "react";

import { EditorContext } from "../../../react/state/editor-context";
import { SimulationSettingsContent } from "./panels/BottomPanel/subviews/simulation-settings";
import {
  SimulationPanel,
  SimulationPanelPresence,
} from "./panels/SimulateView/shared/simulation-panel";

import type { ReactNode } from "react";

/**
 * Whether the Simulation run settings panel is up. Local to the editor view: it is a
 * view preference like the bottom panel, not part of the app location, so it
 * is not in the URL and does not survive a reload.
 */
export const RunSettingsContext = createContext<{
  open: boolean;
  setOpen: (open: boolean) => void;
}>({ open: false, setOpen: () => {} });

export const RunSettingsProvider = ({ children }: { children: ReactNode }) => {
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ open, setOpen }), [open]);
  return <RunSettingsContext value={value}>{children}</RunSettingsContext>;
};

/**
 * The run's set-up — scenario, time step, max time, parameters and initial
 * state — in a panel beside the canvas, the full height of the workspace like
 * "Create an experiment" but at the width of edit mode's right panel. Opened
 * from the sliders button next to the play controls; edit mode only, since
 * that is where the bar lives.
 */
export const RunSettingsPanel = () => {
  const { open, setOpen } = use(RunSettingsContext);
  const { globalMode } = use(EditorContext);
  const close = () => setOpen(false);

  return (
    <SimulationPanelPresence>
      {open && globalMode === "edit" ? (
        <SimulationPanel
          title="Simulation run settings"
          onClose={close}
          width="properties"
        >
          <SimulationPanel.Header />
          <SimulationPanel.Body withPadding={false} scrollable={false}>
            <SimulationSettingsContent />
          </SimulationPanel.Body>
        </SimulationPanel>
      ) : null}
    </SimulationPanelPresence>
  );
};
