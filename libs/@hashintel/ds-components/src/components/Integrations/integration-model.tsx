import { describeModel, describeModelErrors } from "./integration-model-util";
import { IntegrationTable } from "./integration-table";

import type { ResultMapping } from "./fixtures.mapping";
import type { HashTypes, SourceRecordSchema } from "./fixtures.types";

export type IntegrationModelProps = {
  /** The source model whose fields are listed, one per row. */
  model: SourceRecordSchema;
  /** The results that the model's records are imported as. An empty list marks the model as not imported. */
  mappings: ResultMapping[];
  /** The HASH types that the mappings refer to, used to name them. */
  hashTypes: HashTypes;
  /** Called when the trash button in the title bar is clicked. Omit to leave the button out. */
  onDelete?: () => void;
  className?: string;
};

/**
 * Shows one model of a data source as a table of its fields, with the results
 * that each field is mapped to on import. A model whose mappings have faults
 * lists them beneath its title, in red.
 */
export const IntegrationModel = ({
  model,
  mappings,
  hashTypes,
  onDelete,
  className,
}: IntegrationModelProps) => (
  <IntegrationTable
    className={className}
    title={model.title}
    onDelete={onDelete}
    rows={describeModel(model, mappings, hashTypes)}
    errors={describeModelErrors(model, mappings, hashTypes)}
  />
);

// Stable name for the docs Stage code serializer under minification
IntegrationModel.displayName = "IntegrationModel";
