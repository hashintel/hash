import { SegmentedControl } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import type { FlowShape } from "./run-path";
import type { ReactNode } from "react";

const host = css({
  position: "relative",
  display: "flex",
  flex: "1",
  minWidth: "0",
  minHeight: "0",
});

/*
 * Provisional until designed, and only decided here: the top left of the canvas. Over the net it sits below
 * Petrinaut's 48px header, whose nets menu takes the corner.
 */
const floating = cva({
  base: {
    position: "absolute",
    zIndex: "docked",
    left: "4",
    display: "flex",
    borderRadius: "md",
    bg: "bgSolid.min",
    boxShadow: "sm",
  },
  variants: { overNet: { false: { top: "4" }, true: { top: "16" } } },
});

const notices = cva({
  base: {
    position: "absolute",
    zIndex: "docked",
    left: "4",
    right: "4",
    display: "flex",
    flexDirection: "column",
    gap: "2",
    maxWidth: "[560px]",
    mx: "auto",
  },
  variants: { overNet: { false: { top: "4" }, true: { top: "16" } } },
});

/** Banners floating over the top of the canvas or the net, as the switch does. */
export const CanvasNotices = ({
  overNet = false,
  coveredRight = 0,
  children,
}: {
  /** Whether they float over Petrinaut's net, below its header. */
  overNet?: boolean;
  /** How much of the canvas's right a panel covers. */
  coveredRight?: number;
  children: ReactNode;
}) => (
  <div
    className={notices({ overNet })}
    style={coveredRight ? { right: coveredRight + 16 } : undefined}
  >
    {children}
  </div>
);

/** Fills the editor's body with the net, or why there's none, for {@link NetSwitch} to float over. */
export const NetSwitchHost = ({ children }: { children: ReactNode }) => (
  <div className={host}>{children}</div>
);

/** Switches between the flow's steps and its Petri net. Goes after what it floats over. */
export const NetSwitch = ({
  shape,
  overNet = false,
  onShapeChange,
}: {
  shape: FlowShape;
  /** Whether it floats over Petrinaut's net, below its header. */
  overNet?: boolean;
  onShapeChange: (shape: FlowShape) => void;
}) => (
  <div className={floating({ overNet })}>
    <SegmentedControl<FlowShape>
      size="sm"
      aria-label="Show the flow as"
      items={[
        { value: "flow", label: "Flow", iconName: "diagramSubtask" },
        { value: "net", label: "Petri net", iconName: "diagramProject" },
      ]}
      value={shape}
      onChange={onShapeChange}
    />
  </div>
);
