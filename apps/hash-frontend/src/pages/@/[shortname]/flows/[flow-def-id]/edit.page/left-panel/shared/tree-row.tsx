import { Button } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { countSteps } from "../../shared/step-display";
import { StepIconTile } from "../../shared/step-icon-tile";

import type { StepTone } from "../../shared/step-display";
import type { IconName } from "@hashintel/ds-components";
import type { ReactNode } from "react";

const indentPerDepth = 16;

const row = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  height: "8",
  pr: "2",
});
const expanderSlot = css({ display: "flex", flexShrink: "0", width: "4" });
const rowLabelStyle = css.raw({
  flex: "1",
  justifyContent: "flex-start",
  textAlign: "left",
  "& > span:last-child": {
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});
const rowLabel = css(rowLabelStyle);
/* With a secondary label, the name keeps its width, as it says what the row is, and the secondary label truncates. */
const fullWidthRowLabel = css(rowLabelStyle, { flex: "[1 0 auto]" });
/* The tooltip's trigger takes the label's place in the row, so the whole row opens it. */
const rowLabelTooltip = css({ display: "flex", flex: "1", minWidth: "0" });
const emphasizedRowLabel = css({
  "& > span:last-child": { fontWeight: "semibold" },
});
const staticRowLabel = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  flex: "1",
  minWidth: "0",
  px: "[9px]",
  textStyle: "sm",
  fontWeight: "medium",
  color: "neutral.s120",
});
const staticRowText = css({ truncate: true });
const stepCountLabel = css({
  flexShrink: "0",
  textStyle: "xs",
  color: "fg.subtle",
});
const secondaryText = css({
  minWidth: "0",
  textStyle: "xs",
  color: "fg.subtle",
  truncate: true,
});

/** A row of the left panel's lists: a step in the Steps tab, or a group or action in the Add tab. */
export const TreeRow = ({
  depth,
  icon,
  tone = "neutral",
  label,
  secondaryLabel,
  selected = false,
  emphasized = false,
  disabledTooltip,
  expander,
  stepCount,
  status,
  onClick,
}: {
  depth: number;
  icon?: IconName;
  tone?: StepTone;
  label: string;
  /** Shown at the end of the row, e.g. the service an action uses. */
  secondaryLabel?: string;
  selected?: boolean;
  emphasized?: boolean;
  /** Disables the row, and says why on hover or focus. */
  disabledTooltip?: string;
  expander?: ReactNode;
  /** Shown at the end of a group's row. */
  stepCount?: number;
  /** Shown at the end of the row, e.g. the step's state in a run. */
  status?: ReactNode;
  onClick?: () => void;
}) => {
  const iconTile = icon && (
    <StepIconTile icon={icon} tone={tone} size="small" />
  );
  const disabled = disabledTooltip !== undefined;
  const asButton = onClick !== undefined || disabled;
  const labelElement = asButton ? (
    <Button
      variant="ghost"
      size="sm"
      prefix={iconTile}
      pressed={selected}
      className={cx(
        secondaryLabel === undefined ? rowLabel : fullWidthRowLabel,
        emphasized ? emphasizedRowLabel : undefined,
      )}
      disabled={disabled}
      tooltip={disabledTooltip}
      tooltipOptions={{ position: "right", className: rowLabelTooltip }}
      onClick={onClick}
    >
      {label}
    </Button>
  ) : (
    <span className={staticRowLabel}>
      {iconTile}
      <span className={staticRowText}>{label}</span>
    </span>
  );

  return (
    <div className={row} style={{ paddingLeft: depth * indentPerDepth }}>
      <span className={expanderSlot}>{expander}</span>
      {labelElement}
      {secondaryLabel !== undefined && (
        <span className={secondaryText}>{secondaryLabel}</span>
      )}
      {stepCount !== undefined && (
        <span className={stepCountLabel}>{countSteps(stepCount)}</span>
      )}
      {status}
    </div>
  );
};
