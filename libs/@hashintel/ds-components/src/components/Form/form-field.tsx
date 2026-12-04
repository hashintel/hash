import { useId } from "react";

import { cx } from "@hashintel/ds-helpers/css";

import { Description } from "./description";
import { Errors } from "./errors";
import { FieldIdProvider } from "./field-id-provider";
import { styles } from "./form-field.recipe";
import { Label } from "./label";

import type { SharedInputAndFieldProps } from "../../util/form-shared";

/**
 * A form field should only ever wrap a single input, and will automatically connect the label to that input.
 * If implementing your own input you will need to consume useFieldId for the label to automatically be connected
 */
const FormField = ({
  className,
  children,
  label,
  hideLabel,
  size = "md",
  labelDirection = "left",
  layout = "block",
  inputAlign = "start",
  description,
  descriptionBottom,
  labelTooltip,
  labelActions,
  errors,
  required,
  disabled,
  as = "label",
}: {
  className?: string;
  children: React.ReactNode;
  label: React.ReactNode;
  /** Visually hides the label while keeping it announced to screen readers */
  hideLabel?: boolean;
  as?: "label" | "legend";

  /** `right` puts the label after the input in inline layout; in block layout it right-aligns the label, description and errors instead */
  labelDirection?: "left" | "right";

  /** Helper text rendered between the label and the input */
  description?: React.ReactNode;
  /** Helper text rendered below the input, in addition to any `description` above it. */
  descriptionBottom?: React.ReactNode;
  /** A HelpTooltip beside the label — a string for plain text, or custom tooltip content */
  labelTooltip?: string | React.ReactNode;
  /** Content at the label row's far edge, such as a small action Button */
  labelActions?: React.ReactNode;

  errors?: Array<string | React.ReactNode>;
} & (
  | {
      /** `inline` places the label and input on one line. `block` stacks the label above the input */
      layout: "inline";
      /** `end` pushes the input to the far edge of the inline row */
      inputAlign?: "start" | "end";
    }
  | {
      /** `inline` places the label and input on one line — the settings-panel arrangement; `block` (the default) stacks the label above the input */
      layout?: "block";
      inputAlign?: never;
    }
) &
  Omit<SharedInputAndFieldProps, "required"> & {
    /**
     * Shows the required mark next to the field's label. Visual only — set
     * `required` on the input itself for validation and announcement.
     */
    required?: boolean;
  }) => {
  // resolve logical start/end to a physical side against labelDirection
  const classes = styles({
    size,
    layout,
    labelDirection,
    hideLabel: !!hideLabel,
    inputAlign:
      (inputAlign === "end") !== (labelDirection === "right")
        ? "right"
        : "left",
  });
  const id = useId();
  // a legend keeps the required mark and (in block layout) the tooltip
  // trigger inside it, so the fieldset is aria-labelledby'd to just the label
  // text (wrapped in an id'd span) to keep them out of its accessible name.
  // inline additionally nests the label inside inlineControl, where a
  // <legend> would not name the fieldset — the label becomes a <span>
  const isLegend = as === "legend";
  // beside a description the actions leave the label row, so they cannot push it down
  const hasHeader = layout === "block" && Boolean(description && labelActions);
  const labelType =
    as === "label"
      ? { as, htmlFor: id }
      : { as: layout === "inline" || hasHeader ? ("span" as const) : as };

  const labelEl = (
    <Label
      {...labelType}
      size={size}
      direction={labelDirection}
      required={required}
      actions={layout === "block" && !hasHeader ? labelActions : undefined}
      tooltip={labelTooltip}
      disabled={disabled}
      hide={hideLabel}
      className={classes.label}
    >
      {isLegend ? <span id={id}>{label}</span> : label}
    </Label>
  );

  const descriptionEl = description && (
    <Description
      size={size}
      direction={labelDirection}
      disabled={disabled}
      className={classes.description}
      data-part="description"
    >
      {description}
    </Description>
  );

  const descriptionBottomEl = descriptionBottom && (
    <Description
      size={size}
      direction={labelDirection}
      disabled={disabled}
      className={classes.descriptionBottom}
      data-part="descriptionBottom"
    >
      {descriptionBottom}
    </Description>
  );
  const errorsEl = errors && (
    <Errors
      errors={errors}
      size={size}
      direction={labelDirection}
      disabled={disabled}
      className={classes.errors}
      data-part="errors"
    />
  );

  const controlEl =
    as === "label" ? (
      <FieldIdProvider id={id}>{children}</FieldIdProvider>
    ) : (
      children
    );

  if (layout === "inline") {
    return (
      <fieldset
        aria-labelledby={isLegend ? id : undefined}
        className={cx(classes.root, className)}
        data-part="form-field"
        data-layout="inline"
        data-size={size}
      >
        {descriptionEl}
        <div className={classes.inlineControl}>
          {labelEl}
          <div className={classes.inlineInput}>
            {controlEl}
            {labelActions && (
              <span className={classes.inlineLabelActions}>{labelActions}</span>
            )}
          </div>
        </div>
        {descriptionBottomEl}
        {errorsEl}
      </fieldset>
    );
  }

  return (
    <fieldset
      aria-labelledby={isLegend ? id : undefined}
      className={cx(classes.root, className)}
      data-part="form-field"
      data-size={size}
    >
      {hasHeader ? (
        <div className={classes.header}>
          <div className={classes.headerText}>
            {labelEl}
            {descriptionEl}
          </div>
          <span className={classes.headerActions}>{labelActions}</span>
        </div>
      ) : (
        <>
          {labelEl}
          {descriptionEl}
        </>
      )}
      {controlEl}
      {descriptionBottomEl}
      {errorsEl}
    </fieldset>
  );
};

// Stable name for the docs Stage code serializer under minification
FormField.displayName = "Form.Field";

FormField.Label = Label;
FormField.Description = Description;
FormField.Errors = Errors;

export { FormField };
