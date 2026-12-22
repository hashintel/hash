import { Fragment, useId, useState } from "react";

import { cx } from "@hashintel/ds-helpers/css";

import { isInteractiveTarget } from "../../util/interactive-target";
import { Chip, type ChipProps } from "../Chip/chip";
import { Icon, type IconName } from "../Icon/icon";
import { TextMark } from "../TextMark/text-mark";
import { styles } from "./integration-table.recipe";

/** One piece of a result: a chip that names a type, or the words around it. */
export type IntegrationTablePart =
  | {
      /** The sort of type that the chip names, which sets its color. */
      kind: "entity" | "link" | "property" | "dataType" | "model";
      label: string;
    }
  /** A word or two between chips. */
  | { kind: "text"; text: string }
  /** The name of a source field. */
  | { kind: "field"; text: string };

export type IntegrationTableRow = {
  /** Identifies the row among the table's rows. */
  id: string;
  /** Text shown across the table above the row, to introduce it. A table with a labelled row keeps the order of its rows, and has no sort button. */
  label?: string;
  /** The field: its name, the type of its values, and whether it must have one, which puts a mark after its name. */
  field: { name: string; type: string; required?: boolean };
  /** The parts of each result that the field is mapped to. An empty list marks the field as unmapped. */
  results: IntegrationTablePart[][];
  /** Whether the field has a fault, which marks its row in red. */
  invalid?: boolean;
};

export type IntegrationTableProps = {
  /** The name of the model or type, shown at the top of the box. */
  title: string;
  /** A word shown after the title, in small text, to say what kind of thing it is. */
  titleLabel?: string;
  /** Which side of a mapping the fields are on. `source` puts them on the left, in a code font, with their results on the right. `result` puts them on the right, as titles, with their sources on the left. */
  variant?: "source" | "result";
  /** The rows of the table, one per field. */
  rows: IntegrationTableRow[];
  /** Whether the unmapped fields are shown at first. A bar at the bottom of the box shows and hides them. */
  defaultExpanded?: boolean;
  /** Faults in the mapping, each listed on a line beneath the title. With any, the border and the header are red. */
  errors?: string[];
  /** Fields of other tables that the field column is also made wide enough for, so that the columns of several tables line up. */
  sizingFields?: IntegrationTableRow["field"][];
  /** Whether the border is a little darker, to pick the box out from those around it. */
  highlighted?: boolean;
  /** Called when the title bar is clicked anywhere but on its buttons. The title is then a button that does the same, for the keyboard. */
  onTitleBarClick?: () => void;
  /** Called when the trash button in the title bar is clicked. Omit to leave the button out. */
  onDelete?: () => void;
  className?: string;
};

const chipStyles = {
  entity: { color: "blue", variant: "soft" },
  link: { color: "purple", variant: "soft" },
  property: { color: "grey", variant: "soft" },
  dataType: { color: "grey", variant: "outline" },
  model: { color: "grey", variant: "soft" },
} satisfies Record<string, Pick<ChipProps, "color" | "variant">>;

type SortOrder = "none" | "ascending" | "descending";

// Each click of the sort button moves on to the next order.
const nextSortOrder: Record<SortOrder, SortOrder> = {
  none: "ascending",
  ascending: "descending",
  descending: "none",
};

const sortIcons: Record<SortOrder, IconName> = {
  none: "sortDownAlphabetical",
  ascending: "sortDownAlphabetical",
  descending: "sortUpAlphabetical",
};

const sortOrderNames: Record<SortOrder, string> = {
  none: "not sorted",
  ascending: "ascending",
  descending: "descending",
};

const sortByFieldName = (rows: IntegrationTableRow[], order: SortOrder) =>
  order === "none"
    ? rows
    : [...rows].sort(
        (a, b) =>
          a.field.name.localeCompare(b.field.name, "en", {
            sensitivity: "base",
          }) * (order === "ascending" ? 1 : -1),
      );

// Starts a new group at each labelled row, so that a label heads its rows.
const groupRows = (rows: IntegrationTableRow[]) => {
  const groups: IntegrationTableRow[][] = [];

  for (const row of rows) {
    const group = groups.at(-1);

    if (group && !row.label) {
      group.push(row);
    } else {
      groups.push([row]);
    }
  }

  return groups;
};

const Row = ({
  row,
  mirrored,
  classes,
}: {
  row: IntegrationTableRow;
  mirrored: boolean;
  classes: ReturnType<typeof styles>;
}) => {
  const fieldCell = (
    <th scope="row" className={cx(classes.cell, classes.field)}>
      <span className={classes.fieldName}>
        {row.field.name}
        {row.field.required && (
          <TextMark className={classes.required}>
            <span className={classes.requiredLabel}>required</span>
          </TextMark>
        )}
      </span>
      <span className={classes.fieldType}>{row.field.type}</span>
    </th>
  );
  const resultsCell = (
    <td className={cx(classes.cell, classes.result)}>
      {row.results.map((line, lineIndex) => (
        // eslint-disable-next-line react/no-array-index-key -- lines can repeat and never reorder
        <div key={lineIndex} className={classes.line}>
          {line.map((part, partIndex) => {
            // Parts can repeat and never reorder
            const key = `${partIndex}-${part.kind}`;

            if (part.kind === "text") {
              return (
                <span key={key} className={classes.text}>
                  {part.text}
                </span>
              );
            }

            if (part.kind === "field") {
              // The fields named beside a result are the point of its rows,
              // so they are chips there. Beside a source field they are asides.
              return mirrored ? (
                <Chip key={key} size="xs" color="grey" variant="outline">
                  <code className={classes.fieldChip}>{part.text}</code>
                </Chip>
              ) : (
                <code key={key} className={classes.fieldRef}>
                  {part.text}
                </code>
              );
            }

            return (
              <Chip key={key} size="xs" {...chipStyles[part.kind]}>
                {part.label}
              </Chip>
            );
          })}
        </div>
      ))}
    </td>
  );

  return (
    <>
      {row.label && (
        <tr className={classes.labelRow}>
          <th scope="rowgroup" colSpan={3} className={classes.label}>
            {row.label}
          </th>
        </tr>
      )}
      <tr data-part="row" data-invalid={row.invalid ? "" : undefined}>
        {mirrored ? resultsCell : fieldCell}
        <td aria-hidden="true" className={classes.gap}>
          {row.results.length > 0 && (
            <span className={classes.arrow}>
              <Icon name="arrowRight" size="xs" />
            </span>
          )}
        </td>
        {mirrored ? fieldCell : resultsCell}
      </tr>
    </>
  );
};

/**
 * A labelled box that lists the fields of a source model beside the results
 * they are mapped to, with each result built from chips and short words. An
 * arrow in the gap between the two marks each field that is mapped.
 *
 * Unmapped fields come after the mapped ones and start hidden, behind a bar
 * at the bottom of the box that says how many fields are mapped. A table with
 * no mapped fields shows them all, in the order given, and has no bar.
 *
 * A button before the title sorts the fields by name: ascending, descending,
 * then back to the order given. Mapped fields still come first.
 *
 * Faults in the mapping are listed beneath the title, and turn the border and
 * the header red.
 */
export const IntegrationTable = ({
  title,
  titleLabel,
  variant = "source",
  rows,
  defaultExpanded = false,
  errors = [],
  sizingFields = [],
  highlighted,
  onTitleBarClick,
  onDelete,
  className,
}: IntegrationTableProps) => {
  const invalid = errors.length > 0;
  const mirrored = variant === "result";
  const classes = styles({ invalid, highlighted, variant });
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [sortOrder, setSortOrder] = useState<SortOrder>("none");
  const tableId = useId();

  const mappedCount = rows.filter((row) => row.results.length > 0).length;
  // An unmapped field is hidden, unless it has a fault to show.
  const isHidden = (row: IntegrationTableRow) =>
    row.results.length === 0 && !row.invalid;
  const shownRows = rows.filter((row) => !isHidden(row));
  const hiddenRows = rows.filter(isHidden);
  const canCollapse = mappedCount > 0 && hiddenRows.length > 0;
  // Hidden fields go last, so that showing them moves nothing above them.
  const leadingRows = sortByFieldName(
    canCollapse ? shownRows : rows,
    sortOrder,
  );
  const trailingRows = sortByFieldName(
    canCollapse && expanded ? hiddenRows : [],
    sortOrder,
  );
  const canSort = rows.every((row) => !row.label);
  // The field column is as wide as it will be once the hidden fields are
  // shown, and as wide as the fields of the other tables it lines up with.
  const sizerFields = [
    ...(canCollapse && !expanded ? hiddenRows.map((row) => row.field) : []),
    ...sizingFields,
  ];

  return (
    <div
      className={cx(classes.root, className)}
      data-scope="integration-table"
      data-part="root"
      data-invalid={invalid ? "" : undefined}
      data-highlighted={highlighted ? "" : undefined}
    >
      <table id={tableId} className={classes.table}>
        {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- the title is a button that does the same */}
        <caption
          className={classes.header}
          onClick={
            onTitleBarClick &&
            ((event) => {
              // The buttons act for themselves, and a drag that selects text
              // is not a click.
              if (
                !isInteractiveTarget(event.target, event.currentTarget) &&
                !window.getSelection()?.toString()
              ) {
                onTitleBarClick();
              }
            })
          }
        >
          <div className={classes.headerContent}>
            {canSort && (
              <button
                type="button"
                className={cx(classes.iconButton, classes.sortButton)}
                aria-pressed={sortOrder !== "none"}
                aria-label={`Sort ${title} fields: ${sortOrderNames[sortOrder]}`}
                onClick={() => setSortOrder(nextSortOrder[sortOrder])}
              >
                <Icon name={sortIcons[sortOrder]} size="xs" />
              </button>
            )}
            <div className={classes.heading}>
              <div className={classes.titleRow}>
                {onTitleBarClick ? (
                  <button
                    type="button"
                    className={cx(classes.title, classes.titleButton)}
                    data-part="title"
                    onClick={onTitleBarClick}
                  >
                    {title}
                  </button>
                ) : (
                  <div className={classes.title} data-part="title">
                    {title}
                  </div>
                )}
                {titleLabel && (
                  <span className={classes.titleLabel}>{titleLabel}</span>
                )}
              </div>
              {invalid && (
                <ul className={classes.errors} data-part="errors">
                  {errors.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              )}
            </div>
            {onDelete && (
              <button
                type="button"
                className={cx(classes.iconButton, classes.deleteButton)}
                aria-label={`Delete ${title}`}
                onClick={onDelete}
              >
                <Icon name="trash" size="xs" />
              </button>
            )}
          </div>
        </caption>
        <colgroup>
          <col className={mirrored ? undefined : classes.fieldColumn} />
          <col className={classes.gapColumn} />
          <col className={mirrored ? classes.fieldColumn : undefined} />
        </colgroup>
        <thead className={classes.columnHeaders}>
          <tr>
            <th scope="col">{mirrored ? "Source" : "Field"}</th>
            <td aria-hidden="true" />
            <th scope="col">{mirrored ? "Field" : "Result"}</th>
          </tr>
        </thead>
        {[...groupRows(leadingRows), ...groupRows(trailingRows)].map(
          (group) => (
            <tbody key={group[0]?.id}>
              {group.map((row) => (
                <Row
                  key={row.id}
                  row={row}
                  mirrored={mirrored}
                  classes={classes}
                />
              ))}
            </tbody>
          ),
        )}
        {sizerFields.length > 0 && (
          // Holds fields at no height, to set the width of the field column.
          <tbody aria-hidden="true">
            <tr>
              {mirrored && (
                <>
                  <td aria-hidden="true" className={classes.sizerSpacer} />
                  <td aria-hidden="true" className={classes.sizerSpacer} />
                </>
              )}
              <td className={classes.sizerCell}>
                <div className={classes.sizer}>
                  {sizerFields.map((field, index) => (
                    // eslint-disable-next-line react/no-array-index-key -- fields can repeat and are never shown
                    <Fragment key={index}>
                      <span className={classes.fieldName}>
                        {field.name}
                        {field.required && (
                          <TextMark className={classes.required} />
                        )}
                      </span>
                      <span className={classes.fieldType}>{field.type}</span>
                    </Fragment>
                  ))}
                </div>
              </td>
              {!mirrored && (
                <>
                  <td aria-hidden="true" className={classes.sizerSpacer} />
                  <td aria-hidden="true" className={classes.sizerSpacer} />
                </>
              )}
            </tr>
          </tbody>
        )}
      </table>
      {canCollapse && (
        <div className={classes.footer}>
          <button
            type="button"
            className={classes.toggle}
            aria-expanded={expanded}
            aria-controls={tableId}
            onClick={() => setExpanded(!expanded)}
          >
            <span className={classes.toggleIcon}>
              <Icon name={expanded ? "chevronUp" : "chevronDown"} size="sm" />
            </span>
            <span className={classes.toggleCount}>
              <span className={classes.toggleLabel}>Unmapped fields: </span>
              {mappedCount}/{rows.length} fields mapped
            </span>
          </button>
        </div>
      )}
    </div>
  );
};

// Stable name for the docs Stage code serializer under minification
IntegrationTable.displayName = "IntegrationTable";
