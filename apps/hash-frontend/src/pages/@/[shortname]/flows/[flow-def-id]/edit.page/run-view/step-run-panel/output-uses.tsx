import { useCallback, useEffect, useId, useState } from "react";

import { Button, Tooltip } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { getStepName } from "../../shared/find-step";
import { getStepDisplay } from "../../shared/step-display";
import { StepIconTile } from "../../shared/step-icon-tile";

import type { ValueUse } from "../../shared/value-uses";
import type { useStepPreview } from "./use-step-preview";
import type { StepDefinition } from "@local/hash-isomorphic-utils/flows/types";

const uses = css({ display: "flex", flexDirection: "column", gap: "1" });
const summary = css({ display: "flex", alignItems: "center", gap: "2" });
const label = css({ textStyle: "xs", color: "fg.muted" });
const tiles = css({ display: "flex", alignItems: "center", gap: "1" });
const tile = css({ display: "flex", cursor: "pointer", borderRadius: "sm" });
const quiet = css({ textStyle: "xs", color: "fg.subtle" });
const list = css({ display: "flex", flexDirection: "column" });
const entry = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minHeight: "8",
  px: "1.5",
  bg: "[transparent]",
  borderWidth: "0",
  borderRadius: "md",
  textAlign: "left",
  cursor: "pointer",
  _hover: { bg: "bg.subtle" },
  _focusVisible: { bg: "bg.subtle" },
});
const entryName = css({
  flex: "1",
  minWidth: "0",
  textStyle: "sm",
  color: "fg.heading",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
const entryProperties = css({
  flexShrink: "0",
  maxWidth: "[50%]",
  textStyle: "xs",
  color: "fg.subtle",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const UseTile = ({ step }: { step: StepDefinition<string> }) => {
  const { icon, tone } = getStepDisplay(step);

  return <StepIconTile icon={icon} tone={tone} size="small" />;
};

/**
 * The steps that use an output, as the run ran them: "Used in" and their icons, named on hover. Clicking it lists each
 * step with the properties that take the output. Hover or focus to preview a step, then pick it to inspect it.
 */
export const OutputUses = ({
  valueUses,
  onSelectStep,
  onPreview,
}: {
  valueUses: ValueUse[];
  onSelectStep: (stepId: string) => void;
  onPreview: ReturnType<typeof useStepPreview>;
}) => {
  const [open, setOpen] = useState(false);

  const id = useId();
  const hover = `${id}-hover`;
  const focus = `${id}-focus`;

  /* Closing an output can remove a reference without firing leave or blur. */
  const clearPreview = useCallback(() => {
    onPreview(hover, null);
    onPreview(focus, null);
  }, [onPreview, hover, focus]);
  useEffect(() => clearPreview, [clearPreview]);

  const referenceProps = (stepId: string) => ({
    onMouseEnter: () => onPreview(hover, stepId),
    onMouseLeave: () => onPreview(hover, null),
    onFocus: () => onPreview(focus, stepId),
    onBlur: () => onPreview(focus, null),
    onClick: () => onSelectStep(stepId),
  });

  if (valueUses.length === 0) {
    return <span className={quiet}>Not used by other steps</span>;
  }

  return (
    <div className={uses}>
      <span className={summary}>
        <span className={label}>
          <Button
            variant="linkSubtle"
            iconName={open ? "chevronUp" : "chevronDown"}
            iconPosition="right"
            aria-expanded={open}
            onClick={() => {
              clearPreview();
              setOpen(!open);
            }}
          >
            Used in
          </Button>
        </span>
        {!open && (
          <span className={tiles}>
            {valueUses.map(({ step }) => (
              <Tooltip
                key={step.stepId}
                position="top"
                content={getStepName(step)}
              >
                <button
                  type="button"
                  className={tile}
                  aria-label={getStepName(step)}
                  {...referenceProps(step.stepId)}
                >
                  <UseTile step={step} />
                </button>
              </Tooltip>
            ))}
          </span>
        )}
      </span>
      {open && (
        <div className={list}>
          {valueUses.map(({ step, properties }) => (
            <button
              key={step.stepId}
              type="button"
              className={entry}
              {...referenceProps(step.stepId)}
            >
              <UseTile step={step} />
              <span className={entryName}>{getStepName(step)}</span>
              <span className={entryProperties}>{properties.join(", ")}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
