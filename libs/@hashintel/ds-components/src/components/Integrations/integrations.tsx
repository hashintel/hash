import { useId, useState } from "react";

import { cx } from "@hashintel/ds-helpers/css";

import { Button } from "../Button/button";
import { IntegrationModel } from "./integration-model";
import { isModelMapped } from "./integration-model-util";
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
 * they are mapped on import. The list scrolls when its container is shorter
 * than its content.
 *
 * Unmapped models come after the mapped ones and start hidden, behind a button
 * at the end of the list that says how many there are. The first of them shows
 * through as a faded preview. A source with no mapped models shows them all,
 * in the order given, and has no button.
 */
export const Integrations = ({
  models,
  mapping,
  hashTypes,
  onDeleteModel,
  className,
}: IntegrationsProps) => {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();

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
  const showMoreLabel = `Show ${unmappedEntries.length} more ${
    unmappedEntries.length === 1 ? "model" : "models"
  }`;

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
      onDelete={onDeleteModel && mapped ? () => onDeleteModel(name) : undefined}
    />
  );

  return (
    <div
      className={cx(classes.root, className)}
      data-scope="integrations"
      data-part="root"
    >
      <ul id={listId} className={classes.list}>
        {listedEntries.map((entry) => (
          <li key={entry.name}>{renderModel(entry)}</li>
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
              {expanded ? "Show fewer models" : showMoreLabel}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

// Stable name for the docs Stage code serializer under minification
Integrations.displayName = "Integrations";
