import { useId, useRef, useState } from "react";

import { cx } from "@hashintel/ds-helpers/css";

import { Button } from "../Button/button";
import { IntegrationConnectors } from "./integration-connectors";
import { nextScrollTop } from "./integration-connectors-util";
import { IntegrationModel } from "./integration-model";
import {
  describeResults,
  describeSizingFields,
  isModelMapped,
} from "./integration-model-util";
import { styles } from "./integrations.recipe";

import type { ResultMapping } from "./fixtures.mapping";
import type { HashTypes, SourceRecordSchema } from "./fixtures.types";

export type IntegrationsProps = {
  /** The models of the data source, keyed by name and listed in order. */
  models: Record<string, SourceRecordSchema>;
  /** The results that each model's records are imported as, keyed as `models` is. A model with no mapped field is unmapped, whether or not it has an entry. */
  mapping: Record<string, ResultMapping[]>;
  /** The HASH types that the mappings refer to, used to name them. */
  hashTypes: HashTypes;
  /** Called with a model's name when the trash button in its title bar is clicked. Only mapped models have the button. Omit to leave the buttons out. */
  onDeleteModel?: (name: string) => void;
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
 */
// As much of the top of a model as must show for it to count as in view.
const titleBarHeight = 42;

export const Integrations = ({
  models,
  mapping,
  hashTypes,
  onDeleteModel,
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
  const sizingFields = describeSizingFields(models);
  const hasResults = results.length > 0;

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

    const boxes = [...column.querySelectorAll(`[${attribute}]`)]
      .filter((box) => connectedIds.includes(box.getAttribute(attribute) ?? ""))
      .map((box) => {
        const { top, bottom } = box.getBoundingClientRect();

        // A model can be taller than its column, so its title bar stands for
        // it. A result is short, and is shown whole.
        return kind === "model"
          ? { top, bottom }
          : { top, bottom: Math.min(bottom, top + titleBarHeight) };
      });
    const top = nextScrollTop({
      boxes,
      view: column.getBoundingClientRect(),
      scrollTop: column.scrollTop,
      align: kind === "model" ? "nearest" : "start",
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

  const classes = styles({ collapsed });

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
      sizingFields={sizingFields}
      highlighted={highlighted.some(({ modelName }) => modelName === name)}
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
      <div ref={sourcesRef} className={classes.sources} data-part="sources">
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
      </div>
      {hasResults && (
        <>
          <div ref={resultsRef} className={classes.results} data-part="results">
            <ul className={classes.resultList} aria-label="Results">
              {results.map((result) => (
                <li key={result.id}>
                  <button
                    type="button"
                    className={classes.result}
                    data-connector-result={result.id}
                    data-invalid={result.errors.length > 0 ? "" : undefined}
                    data-highlighted={
                      highlighted.some(({ resultId }) => resultId === result.id)
                        ? ""
                        : undefined
                    }
                    onClick={() => showNextConnected("result", result.id)}
                    {...hoverProps("result", result.id)}
                  >
                    <span className={classes.resultRow}>
                      <span className={classes.resultHeading}>
                        <span className={classes.resultTitle} data-part="title">
                          {result.title}
                        </span>
                        {result.kind === "link" && (
                          <span className={classes.resultKind}>Link</span>
                        )}
                      </span>
                      <span className={classes.resultCount}>
                        {result.mappedFieldCount}/{result.fieldCount} mapped
                      </span>
                    </span>
                    {result.errors.map((error) => (
                      <span
                        key={error}
                        className={classes.resultError}
                        data-part="error"
                      >
                        {error}
                      </span>
                    ))}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <IntegrationConnectors
            sourcesRef={sourcesRef}
            resultsRef={resultsRef}
            connections={connections}
            highlighted={highlighted}
          />
        </>
      )}
    </div>
  );
};

// Stable name for the docs Stage code serializer under minification
Integrations.displayName = "Integrations";
