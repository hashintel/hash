import { useId, useRef, useState } from "react";

import { cx } from "@hashintel/ds-helpers/css";

import { Button } from "../Button/button";
import { SegmentedControl } from "../SegmentedControl/segmented-control";
import { IntegrationConnectors } from "./integration-connectors";
import { nextScrollTop } from "./integration-connectors-util";
import { IntegrationModel } from "./integration-model";
import {
  describeModel,
  describeModelErrors,
  describeResults,
  describeSizingFields,
  isModelMapped,
  pickSizingFields,
} from "./integration-model-util";
import { IntegrationSummary } from "./integration-summary";
import { IntegrationTable } from "./integration-table";
import { styles } from "./integrations.recipe";

import type { ResultMapping } from "./fixtures.mapping";
import type { HashTypes, SourceRecordSchema } from "./fixtures.types";

/** Which side lists its fields, as a table for each box. The other is a column of short boxes. */
export type IntegrationsView = "source" | "result";

export type IntegrationsProps = {
  /** The models of the data source, keyed by name and listed in order. */
  models: Record<string, SourceRecordSchema>;
  /** The results that each model's records are imported as, keyed as `models` is. A model with no mapped field is unmapped, whether or not it has an entry. */
  mapping: Record<string, ResultMapping[]>;
  /** The HASH types that the mappings refer to, used to name them. */
  hashTypes: HashTypes;
  /** Which side lists its fields. `source` shows each model as a table of its fields, beside a short box for each type that the import makes. `result` shows each of those types as a table of its fields, beside a short box for each model that feeds one. */
  view?: IntegrationsView;
  /** Called with the view chosen in a switch shown above the columns, in the middle. Omit to leave the switch out. */
  onViewChange?: (view: IntegrationsView) => void;
  /** A heading shown above the models, such as the name of the data source. */
  sourceTitle?: string;
  /** A heading shown above the results, such as the name of where they are imported to. */
  resultTitle?: string;
  /** Content placed at the start of the bar above the columns, such as a search button. */
  barStart?: React.ReactNode;
  /** Content placed at the end of the bar above the columns, such as a menu of actions. */
  barEnd?: React.ReactNode;
  /** Called with a model's name when the trash button in its title bar is clicked. Only mapped models have the button, and only where models are tables. Omit to leave the buttons out. */
  onDeleteModel?: (name: string) => void;
  /** Called with the ID of a result when the trash button in its title bar is clicked. The button is there only where results are tables. Omit to leave the buttons out. */
  onDeleteResult?: (id: string) => void;
  className?: string;
};

/**
 * Lists the models of a data source, each as a table of its fields and how
 * they are mapped on import. Beside them is a box for each HASH type that the
 * import makes, with a line from each model to the types it feeds. The two
 * columns scroll separately when their container is shorter than they are.
 * Pointing at a model or a type picks out its lines and the boxes they lead
 * to. Clicking a type, or the title bar of a model, scrolls the other column
 * to the next of those boxes that is out of view.
 *
 * Unmapped models come after the mapped ones and start hidden, behind a button
 * at the end of the list that says how many there are. The first of them shows
 * through as a faded preview. A source with no mapped models shows them all,
 * in the order given, and has no button.
 *
 * The `result` view turns this round: each type is a table of its properties
 * and links beside the source fields mapped to them, and each model that feeds
 * a type is a short box. Unmapped models are left out of it.
 *
 * A bar above the columns can hold a switch between the views, in its middle,
 * a heading for each column, centred in the half of the bar on its side of the
 * switch, and whatever else is wanted at its two ends. With the bar, the
 * columns are centred.
 */
// As much of the top of a model as must show for it to count as in view.
const titleBarHeight = 42;

export const Integrations = ({
  models,
  mapping,
  hashTypes,
  view = "source",
  onViewChange,
  sourceTitle,
  resultTitle,
  barStart,
  barEnd,
  onDeleteModel,
  onDeleteResult,
  className,
}: IntegrationsProps) => {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const sourcesRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  // The model or result that the pointer is over.
  const [hovered, setHovered] = useState<{
    kind: "model" | "result";
    id: string;
  }>();

  const entries = Object.entries(models).map(([name, model]) => {
    const mappings = mapping[name] ?? [];

    return {
      name,
      model,
      mappings,
      mapped: isModelMapped(model, mappings, hashTypes),
    };
  });
  const mappedEntries = entries.filter((entry) => entry.mapped);
  const unmappedEntries = entries.filter((entry) => !entry.mapped);
  const canCollapse = mappedEntries.length > 0 && unmappedEntries.length > 0;
  const collapsed = canCollapse && !expanded;
  // Unmapped models go last, so that showing them moves nothing above them.
  const listedEntries = canCollapse
    ? [...mappedEntries, ...(expanded ? unmappedEntries : [])]
    : entries;
  const previewEntry = collapsed ? unmappedEntries[0] : undefined;
  const showMoreLabel = `Show ${unmappedEntries.length} unmapped ${
    unmappedEntries.length === 1 ? "model" : "models"
  }`;

  const { results, connections } = describeResults(models, mapping, hashTypes);
  const hasResults = results.length > 0;
  const hasHeader = Boolean(
    sourceTitle ?? resultTitle ?? onViewChange ?? barStart ?? barEnd,
  );
  // Which column is laid out as tables.
  const modelsAreTables = view === "source";
  const resultsAreTables = !modelsAreTables;
  // The tables of a column share the width of their field column, so that
  // their arrows and what follows them line up.
  const modelSizingFields = describeSizingFields(models);
  const resultSizingFields = pickSizingFields(
    results.flatMap((result) => result.rows.map((row) => row.field)),
  );

  // The lines that meet the box under the pointer. They are drawn a little
  // darker, as are the boxes at their ends.
  const highlightedFor = (kind: "model" | "result", id: string) =>
    connections.filter(
      ({ modelName, resultId }) =>
        (kind === "model" ? modelName : resultId) === id,
    );
  const highlighted = hovered ? highlightedFor(hovered.kind, hovered.id) : [];
  const hoverProps = (kind: "model" | "result", id: string) => ({
    onPointerEnter: () => setHovered({ kind, id }),
    // Leaves alone a box that the pointer has since moved on to.
    onPointerLeave: () =>
      setHovered((current) =>
        current?.kind === kind && current.id === id ? undefined : current,
      ),
  });

  // Scrolls the other column to the next box that a line joins this one to,
  // unless all of them are in view already.
  const showNextConnected = (kind: "model" | "result", id: string) => {
    const column = (kind === "model" ? resultsRef : sourcesRef).current;
    const attribute =
      kind === "model" ? "data-connector-result" : "data-connector-source";
    const connectedIds = highlightedFor(kind, id).map(
      ({ modelName, resultId }) => (kind === "model" ? resultId : modelName),
    );

    if (!column) {
      return;
    }

    // Whether the column to scroll is laid out as tables.
    const scrollsTables = kind === "model" ? resultsAreTables : modelsAreTables;
    const boxes = [...column.querySelectorAll(`[${attribute}]`)]
      .filter((box) => connectedIds.includes(box.getAttribute(attribute) ?? ""))
      .map((box) => {
        const { top, bottom } = box.getBoundingClientRect();

        // A table can be taller than its column, so its title bar stands for
        // it. A short box is shown whole.
        return scrollsTables
          ? { top, bottom: Math.min(bottom, top + titleBarHeight) }
          : { top, bottom };
      });
    const top = nextScrollTop({
      boxes,
      view: column.getBoundingClientRect(),
      scrollTop: column.scrollTop,
      align: scrollsTables ? "start" : "nearest",
    });

    if (top !== undefined) {
      column.scrollTo({
        top,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
    }
  };

  const isHighlighted = (kind: "model" | "result", id: string) =>
    highlighted.some(
      ({ modelName, resultId }) =>
        (kind === "model" ? modelName : resultId) === id,
    );

  const classes = styles({ collapsed, view, withHeader: hasHeader });

  // A picture of a view: a box for each column, large where it lists its
  // fields and small where it does not, either side of the gap between them.
  const viewIcon = (
    name: string,
    sourceBox: "viewIconLarge" | "viewIconSmall",
    resultBox: "viewIconLarge" | "viewIconSmall",
  ) => (
    <span className={classes.viewIcon}>
      <span className={classes[sourceBox]} />
      <span className={classes.viewIconLine} />
      <span className={classes[resultBox]} />
      <span className={classes.viewIconLabel}>{name}</span>
    </span>
  );
  const viewItems: {
    value: IntegrationsView;
    label: React.ReactNode;
    tooltip: string;
  }[] = [
    {
      value: "source",
      label: viewIcon("Source", "viewIconLarge", "viewIconSmall"),
      tooltip: "Source",
    },
    {
      value: "result",
      label: viewIcon("Result", "viewIconSmall", "viewIconLarge"),
      tooltip: "Result",
    },
  ];

  // An unmapped model has nothing to remove, so it has no trash button.
  const renderModel = ({
    name,
    model,
    mappings,
    mapped,
  }: (typeof entries)[number]) => (
    <IntegrationModel
      model={model}
      mappings={mappings}
      hashTypes={hashTypes}
      sizingFields={modelSizingFields}
      highlighted={isHighlighted("model", name)}
      onTitleBarClick={
        connections.some(({ modelName }) => modelName === name)
          ? () => showNextConnected("model", name)
          : undefined
      }
      onDelete={onDeleteModel && mapped ? () => onDeleteModel(name) : undefined}
    />
  );

  return (
    <div
      className={cx(classes.root, className)}
      data-scope="integrations"
      data-part="root"
    >
      <div className={classes.layout}>
        {hasHeader && (
          <div className={classes.titleBar} data-part="title-bar">
            <div className={classes.sourceSide}>
              <div className={classes.barStart}>{barStart}</div>
              {sourceTitle && <h2 className={classes.title}>{sourceTitle}</h2>}
            </div>
            {onViewChange && (
              <div className={classes.viewToggle}>
                <SegmentedControl
                  size="sm"
                  aria-label="View"
                  items={viewItems}
                  value={view}
                  onChange={onViewChange}
                />
              </div>
            )}
            <div className={classes.resultSide}>
              {resultTitle && <h2 className={classes.title}>{resultTitle}</h2>}
              <div className={classes.barEnd}>{barEnd}</div>
            </div>
          </div>
        )}
        <div className={classes.columns}>
          <div ref={sourcesRef} className={classes.sources} data-part="sources">
            {modelsAreTables ? (
              <>
                <ul id={listId} className={classes.list}>
                  {listedEntries.map((entry) => (
                    <li
                      key={entry.name}
                      data-connector-source={entry.name}
                      {...hoverProps("model", entry.name)}
                    >
                      {renderModel(entry)}
                    </li>
                  ))}
                </ul>
                {canCollapse && (
                  <div className={classes.footer}>
                    {previewEntry && (
                      // Shown only as a hint of what the button reveals.
                      <div
                        className={classes.preview}
                        data-part="preview"
                        aria-hidden="true"
                        inert
                      >
                        {renderModel(previewEntry)}
                      </div>
                    )}
                    <div className={classes.action}>
                      <Button
                        variant="solid"
                        tone="brand"
                        size="sm"
                        iconName={expanded ? "chevronUp" : "chevronDown"}
                        iconPosition="right"
                        aria-expanded={expanded}
                        aria-controls={listId}
                        onClick={() => setExpanded(!expanded)}
                      >
                        {expanded ? "Hide unmapped models" : showMoreLabel}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <ul className={classes.summaryList} aria-label="Models">
                {entries
                  .filter(({ name }) =>
                    connections.some(({ modelName }) => modelName === name),
                  )
                  .map(({ name, model, mappings }) => {
                    const rows = describeModel(model, mappings, hashTypes);
                    const faults = describeModelErrors(
                      model,
                      mappings,
                      hashTypes,
                    );

                    return (
                      <li key={name}>
                        <IntegrationSummary
                          title={model.title}
                          mappedFieldCount={
                            rows.filter((row) => row.results.length > 0).length
                          }
                          fieldCount={rows.length}
                          errors={[
                            ...new Set(faults.map((fault) => fault.message)),
                          ]}
                          highlighted={isHighlighted("model", name)}
                          data-connector-source={name}
                          onClick={() => showNextConnected("model", name)}
                          {...hoverProps("model", name)}
                        />
                      </li>
                    );
                  })}
              </ul>
            )}
          </div>
          {hasResults && (
            <div
              ref={resultsRef}
              className={classes.results}
              data-part="results"
            >
              {!resultsAreTables ? (
                <ul className={classes.summaryList} aria-label="Results">
                  {results.map((result) => (
                    <li key={result.id}>
                      <IntegrationSummary
                        title={result.title}
                        label={result.kind === "link" ? "Link" : undefined}
                        mappedFieldCount={result.mappedFieldCount}
                        fieldCount={result.fieldCount}
                        errors={result.errors}
                        highlighted={isHighlighted("result", result.id)}
                        data-connector-result={result.id}
                        onClick={() => showNextConnected("result", result.id)}
                        {...hoverProps("result", result.id)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className={classes.list} aria-label="Results">
                  {results.map((result) => (
                    <li
                      key={result.id}
                      data-connector-result={result.id}
                      {...hoverProps("result", result.id)}
                    >
                      <IntegrationTable
                        variant="result"
                        title={result.title}
                        titleLabel={result.kind === "link" ? "Link" : undefined}
                        rows={result.rows}
                        errors={result.errors}
                        sizingFields={resultSizingFields}
                        highlighted={isHighlighted("result", result.id)}
                        onTitleBarClick={() =>
                          showNextConnected("result", result.id)
                        }
                        onDelete={
                          onDeleteResult && (() => onDeleteResult(result.id))
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
      {hasResults && (
        <IntegrationConnectors
          sourcesRef={sourcesRef}
          resultsRef={resultsRef}
          connections={connections}
          highlighted={highlighted}
        />
      )}
    </div>
  );
};

// Stable name for the docs Stage code serializer under minification
Integrations.displayName = "Integrations";
