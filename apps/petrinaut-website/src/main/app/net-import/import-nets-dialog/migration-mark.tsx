import { Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import petrinautMark from "../../shared/petrinaut-mark.png";
import { AutomergeMark } from "./migration-mark/automerge-mark";

/** What the path between the two marks shows. */
export type MigrationMarkState = "waiting" | "moving" | "arrived";

const markStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  userSelect: "none",
});

const tileStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "[44px]",
  height: "[44px]",
  borderRadius: "xl",
  backgroundColor: "neutral.s00",
  border: "[1px solid {colors.neutral.s30}]",
  boxShadow:
    "[0 1px 2px rgba(0, 0, 0, 0.05), 0 4px 10px -6px rgba(0, 0, 0, 0.18)]",
});

const petrinautStyle = css({
  width: "[30px]",
  height: "[30px]",
  objectFit: "contain",
});

const automergeStyle = css({
  width: "[26px]",
  height: "[26px]",
});

const pathStyle = css({
  position: "relative",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "[5px]",
  width: "[52px]",
  height: "[44px]",
});

const dotStyle = css({
  width: "[4px]",
  height: "[4px]",
  borderRadius: "full",
  backgroundColor: "neutral.s50",
  transition: "[opacity 160ms ease, background-color 200ms ease]",
  "[data-state=moving] &": {
    backgroundColor: "blue.s70",
    animation: "pulse 900ms ease-in-out infinite",
    "&:nth-child(2)": { animationDelay: "[150ms]" },
    "&:nth-child(3)": { animationDelay: "[300ms]" },
  },
  "[data-state=arrived] &": { opacity: "[0]" },
  _motionReduce: {
    "[data-state=moving] &": { animation: "[none]" },
  },
});

const arrivedStyle = css({
  position: "absolute",
  top: "[50%]",
  left: "[50%]",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "[22px]",
  height: "[22px]",
  borderRadius: "full",
  backgroundColor: "green.s10",
  border: "[1px solid {colors.green.s50}]",
  color: "green.s100",
  opacity: "[0]",
  transform: "translate(-50%, -50%) scale(0.5)",
  transition:
    "[opacity 180ms ease, transform 320ms cubic-bezier(0.2, 1.5, 0.4, 1)]",
  "[data-state=arrived] &": {
    opacity: "[1]",
    transform: "translate(-50%, -50%) scale(1)",
    transitionDelay: "[120ms]",
  },
  _motionReduce: { transition: "[none]" },
});

/**
 * The Petrinaut and Automerge marks with the path between them: at rest while
 * the visitor chooses, in motion while nets are imported, a tick once they
 * have arrived.
 */
export const MigrationMark = ({ state }: { state: MigrationMarkState }) => (
  <div
    aria-label="Petrinaut and Automerge"
    className={markStyle}
    data-state={state}
    role="img"
  >
    <span className={tileStyle}>
      <img alt="" className={petrinautStyle} src={petrinautMark} />
    </span>
    <span className={pathStyle}>
      <span className={dotStyle} />
      <span className={dotStyle} />
      <span className={dotStyle} />
      <span className={arrivedStyle}>
        <Icon name="check" size="xs" />
      </span>
    </span>
    <span className={tileStyle}>
      <AutomergeMark className={automergeStyle} />
    </span>
  </div>
);
