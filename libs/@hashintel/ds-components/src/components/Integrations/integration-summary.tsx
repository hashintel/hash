import { cx } from "@hashintel/ds-helpers/css";

import { styles } from "./integration-summary.recipe";

export type IntegrationSummaryProps = {
  /** The name of the model or type that the box stands for. */
  title: string;
  /** A word shown after the title, in small text, to say what kind of thing it is. */
  label?: string;
  /** How many of its fields are mapped. */
  mappedFieldCount: number;
  /** How many fields it has. */
  fieldCount: number;
  /** Faults in its mappings, each listed on a line beneath the title. With any, the box is red. */
  errors?: string[];
  /** Whether the box is a little darker, to pick it out from those around it. */
  highlighted?: boolean;
} & Omit<React.ComponentProps<"button">, "title" | "children" | "type">;

/**
 * A short box that stands for a model or a type whose fields are not listed:
 * its name, how many of its fields are mapped, and any faults. It is a button.
 */
export const IntegrationSummary = ({
  title,
  label,
  mappedFieldCount,
  fieldCount,
  errors = [],
  highlighted,
  className,
  ...buttonProps
}: IntegrationSummaryProps) => {
  const classes = styles();

  return (
    <button
      type="button"
      className={cx(classes.root, className)}
      data-scope="integration-summary"
      data-part="root"
      data-invalid={errors.length > 0 ? "" : undefined}
      data-highlighted={highlighted ? "" : undefined}
      {...buttonProps}
    >
      <span className={classes.row}>
        <span className={classes.heading}>
          <span className={classes.title} data-part="title">
            {title}
          </span>
          {label && <span className={classes.label}>{label}</span>}
        </span>
        <span className={classes.count}>
          {mappedFieldCount}/{fieldCount} mapped
        </span>
      </span>
      {errors.map((error) => (
        <span key={error} className={classes.error} data-part="error">
          {error}
        </span>
      ))}
    </button>
  );
};

// Stable name for the docs Stage code serializer under minification
IntegrationSummary.displayName = "IntegrationSummary";
