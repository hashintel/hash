import { use, useRef, useState } from "react";

import { Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { SimulationContext } from "../../../../../../react/simulation/context";
import {
  findSimulator,
  SimulatorsContext,
} from "../../../../../../react/simulators/context";
import { ExpandingPanel } from "./run-settings-picker/expanding-panel";
import { MODE_LABELS } from "./run-settings-picker/mode-labels";
import { RunSettingsPanelContent } from "./run-settings-picker/panel-content";
import { summarizeRunSettings } from "./run-settings-picker/summary";

// One outlined button, so that what Play computes reads as a control in the
// panel's header: the mode, then the simulator with the values it runs at.
// It keeps one width whatever it says, and what does not fit fades out. Only
// a header too narrow for it makes it smaller, before the header's tabs give
// way.
const triggerStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  width: "[360px]",
  flexShrink: 0,
  height: "[24px]",
  marginLeft: "auto",
  paddingX: "2",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  color: "neutral.s120",
  textStyle: "xs",
  textAlign: "left",
  cursor: "pointer",
  transition: "[background-color 0.12s ease, border-color 0.12s ease]",
  _hover: {
    backgroundColor: "neutral.s10",
    borderColor: "neutral.bd.subtle.hover",
  },
  _focusVisible: {
    outlineWidth: "[2px]",
    outlineStyle: "solid",
    outlineColor: "blue.s50",
    outlineOffset: "[1px]",
  },
  "&[data-state=open]": {
    backgroundColor: "neutral.s10",
    borderColor: "neutral.bd.subtle.hover",
  },
  "@container bottom-panel-header (max-width: 760px)": {
    width: "[220px]",
  },
});

// The same line as the panel's own row, drawn over the trigger at its size.
const anchorRowStyle = css({
  "&&": {
    width: "full",
    height: "full",
    marginLeft: "0",
    borderStyle: "none",
    borderRadius: "[0]",
  },
  backgroundColor: "[transparent]",
  _hover: { backgroundColor: "neutral.s10" },
  "&[data-state=open]": { backgroundColor: "[transparent]" },
});

// The mode, the simulator and its values on one line, which fades out at
// the button's edge in place of an ellipsis.
const summaryStyle = css({
  flex: "[1]",
  minWidth: "0",
  overflow: "hidden",
  whiteSpace: "nowrap",
  maskImage:
    "[linear-gradient(to right, black calc(100% - 20px), transparent)]",
});

const modeStyle = css({ fontWeight: "medium" });

const separatorStyle = css({
  marginX: "1.5",
  color: "neutral.s60",
});

const detailsStyle = css({
  marginLeft: "1",
  color: "neutral.fg.subtle",
});

const chevronStyle = css({
  flexShrink: 0,
  color: "neutral.s100",
  transition: "[transform 0.15s ease]",
  "[data-state=open] > &": { transform: "rotate(180deg)" },
});

/** The least width the open panel takes; the trigger's width if that is more. */
const PANEL_WIDTH = 400;

/** What the trigger reads in place of a simulator while the run counts steps. */
const STEP_BY_STEP = "Step by step";

/**
 * What Play computes and with what, on one line that keeps its width: the
 * mode, and the simulator with the values it runs at. It opens into a panel
 * that grows out of the line, to switch the mode, pick another simulator and
 * edit its parameters, so nothing in the bottom panel moves. While a
 * simulation exists the panel is read, not edited.
 *
 * An untimed net is stepped, not simulated over time. A single run of one
 * uses no simulator, so the trigger says Step by step in its place. A
 * distribution still computes its runs on the simulator, so the trigger
 * keeps its name and says step by step in place of its values.
 */
export const RunSettingsPicker: React.FC<{ locked: boolean }> = ({
  locked,
}) => {
  const { registrations } = use(SimulatorsContext);
  const { mode, clock, simulatorSelection, runs, maxTime } =
    use(SimulationContext);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pickedSimulatorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  const selected = findSimulator(registrations, simulatorSelection.simulatorId);
  const simulatorUnused = clock === "steps" && mode === "quick";
  const simulatorName = simulatorUnused
    ? STEP_BY_STEP
    : (selected?.label ?? "No simulator");
  const details = simulatorUnused
    ? ""
    : summarizeRunSettings({
        mode,
        clock,
        specs: selected?.parameters ?? {},
        parameters: simulatorSelection.parameters,
        runs,
        maxTime,
      }).join(" · ");

  const reading = [MODE_LABELS[mode], simulatorName, details].filter(Boolean);

  const summary = (
    <>
      <span className={summaryStyle}>
        <span className={modeStyle}>{MODE_LABELS[mode]}</span>
        <span className={separatorStyle} aria-hidden>
          /
        </span>
        {simulatorName}
        {details ? <span className={detailsStyle}>{details}</span> : null}
      </span>
      <Icon name="chevronDown" size="xxs" className={chevronStyle} />
    </>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={triggerStyle}
        data-run-settings=""
        data-state={open ? "open" : "closed"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Run settings: ${reading.join(", ")}`}
        title={reading.join(" · ")}
        onClick={() => setOpen(true)}
      >
        {summary}
      </button>
      {open ? (
        <ExpandingPanel
          anchorRef={triggerRef}
          label="Run settings"
          minWidth={PANEL_WIDTH}
          onClose={() => setOpen(false)}
          // Focus opens on the picked simulator, where the arrow keys start.
          initialFocusRef={pickedSimulatorRef}
          anchorRow={
            <button
              type="button"
              className={cx(triggerStyle, anchorRowStyle)}
              data-state="open"
              aria-label="Close run settings"
            >
              {summary}
            </button>
          }
        >
          <RunSettingsPanelContent
            locked={locked}
            pickedSimulatorRef={pickedSimulatorRef}
          />
        </ExpandingPanel>
      ) : null}
    </>
  );
};
