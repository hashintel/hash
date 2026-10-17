/**
 * The two pieces every "range over this value" row of the form shares: the
 * tick box that turns the selection on (its word is Sweep or Optimise, after
 * the experiment's mode) and the in-row range editor a ticked value shows
 * instead of its fixed value — two design-system number inputs, `from [min]
 * → [max]` for a sweep and `min [min] max [max]` for an optimisation, then
 * a Linear / Log scale toggle. The bounds are kept as the form's expression
 * strings; a cleared input writes an empty bound, which the summary reports.
 */

import {
  Checkbox,
  Icon,
  NumberInput,
  SegmentedControl,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import type { AdHocFormSelection } from "../form-context";
import type { SegmentedControlItem } from "@hashintel/ds-components";
import type { AdHocSlot, AdHocValueTarget } from "@hashintel/petrinaut-core";

const rangeStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  height: "[28px]",
  paddingX: "2",
  minWidth: "[0]",
});

// Inside a dynamic row's count strip the editor sits on a 20px line.
const compactRangeStyle = css({
  height: "[20px]",
  gap: "1.5",
  paddingX: "[0]",
});

const rangeWordStyle = css({
  fontSize: "xs",
  color: "neutral.s80",
  whiteSpace: "nowrap",
});

const compactWordStyle = css({
  fontSize: "[10px]",
  fontFamily: "mono",
});

const rangeArrowStyle = css({
  color: "neutral.s70",
  flexShrink: "0",
});

const compactInputStyle = css({
  "& input": {
    height: "[18px]",
    minHeight: "[18px]",
    fontSize: "[10px]",
    fontFamily: "mono",
  },
});

const toggleStyle = css({
  display: "flex",
  alignItems: "center",
  height: "[28px]",
  flexShrink: "0",
  "& label": { fontSize: "xs" },
});

const compactToggleStyle = css({
  height: "[20px]",
});

// The value's name completes the box's accessible name ("Optimise Queue
// count") without repeating it beside the word on every row.
const hiddenNameStyle = css({ srOnly: true });

/**
 * The error a ranged value's row shows: a bound that does not resolve
 * first, then the kept value behind the bounds (a ratio outside 0..1 the
 * range hides), the same order the value editor's slab reports.
 */
export const rangeErrorFor = (
  errorFor: (slot: AdHocSlot) => string | undefined,
  target: AdHocValueTarget,
): string | undefined =>
  errorFor({ target, part: "min" }) ??
  errorFor({ target, part: "max" }) ??
  errorFor({ target, part: "step" }) ??
  errorFor({ target, part: "expression" });

/** The visible word on a selection tick box, under the experiment's mode. */
export const selectionLabel = (selection: AdHocFormSelection): string =>
  selection === "sweep" ? "Sweep" : "Optimise";

export type RangeScale = "linear" | "log";

const SCALE_ITEMS: SegmentedControlItem<RangeScale>[] = [
  { value: "linear", label: "Linear" },
  { value: "log", label: "Log" },
];

const boundNumber = (bound: string): number | null => {
  const parsed = Number(bound);
  return bound.trim() === "" || !Number.isFinite(parsed) ? null : parsed;
};

export interface SelectionCheckboxProps {
  selection: AdHocFormSelection;
  /** What is being ranged over, for the accessible name: "Queue count". */
  name: string;
  value: boolean;
  onChange: (on: boolean) => void;
  /** Sized for a dynamic row's count strip. */
  compact?: boolean;
  disabled?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  onKeyDown?: React.KeyboardEventHandler;
  onFocus?: () => void;
  onBlur?: () => void;
  className?: string;
}

export const SelectionCheckbox: React.FC<SelectionCheckboxProps> = ({
  selection,
  name,
  value,
  onChange,
  compact = false,
  disabled,
  inputRef,
  onKeyDown,
  onFocus,
  onBlur,
  className,
}) => (
  // The key handler sits on the wrapper: the grid's arrows bubble up from
  // the box's input, Space stays the box's own.
  // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the interactive element is the Checkbox inside; this only relays grid keys.
  <div
    className={cx(toggleStyle, compact && compactToggleStyle, className)}
    onKeyDown={onKeyDown}
  >
    <Checkbox
      size={compact ? "xxs" : "sm"}
      disabled={disabled}
      inputRef={inputRef}
      label={
        <>
          {selectionLabel(selection)}
          <span className={hiddenNameStyle}>{` ${name}`}</span>
        </>
      }
      value={value}
      onChange={onChange}
      onFocus={onFocus}
      onBlur={onBlur}
    />
  </div>
);

export interface RangeEditorProps {
  selection: AdHocFormSelection;
  /** What is being ranged over, for the inputs' accessible names. */
  name: string;
  /** Integer-valued: the inputs step by 1. */
  integer: boolean;
  min: string;
  max: string;
  scale: RangeScale;
  onBoundChange: (field: "min" | "max", value: string) => void;
  onScaleChange: (scale: RangeScale) => void;
  /**
   * The slot's first error — a bound that does not resolve, or a kept
   * value the bounds hide — shown as the inputs' invalid state and title.
   */
  error?: string;
  /** Sized for a dynamic row's count strip. */
  compact?: boolean;
  className?: string;
}

export const RangeEditor: React.FC<RangeEditorProps> = ({
  selection,
  name,
  integer,
  min,
  max,
  scale,
  onBoundChange,
  onScaleChange,
  error,
  compact = false,
  className,
}) => {
  const optimised = selection === "optimize";
  const shared = {
    size: "xs" as const,
    width: "xs" as const,
    hideStepper: true,
    step: integer ? 1 : ("any" as const),
    min: Number.MIN_SAFE_INTEGER,
    invalid: error !== undefined,
    className: compact ? compactInputStyle : undefined,
  };
  const word = cx(rangeWordStyle, compact && compactWordStyle);
  return (
    <div
      className={cx(rangeStyle, compact && compactRangeStyle, className)}
      title={error}
    >
      <span className={word}>{optimised ? "min" : "from"}</span>
      <NumberInput
        {...shared}
        aria-label={`Min of ${name}`}
        value={boundNumber(min)}
        onChange={(value) =>
          onBoundChange("min", value === null ? "" : String(value))
        }
      />
      {optimised ? (
        <span className={word}>max</span>
      ) : (
        <Icon name="arrowRight" size="xs" className={rangeArrowStyle} />
      )}
      <NumberInput
        {...shared}
        aria-label={`Max of ${name}`}
        value={boundNumber(max)}
        onChange={(value) =>
          onBoundChange("max", value === null ? "" : String(value))
        }
      />
      <SegmentedControl
        size="xxs"
        aria-label={`Scale of ${name}`}
        items={SCALE_ITEMS}
        value={scale}
        onChange={onScaleChange}
      />
    </div>
  );
};
