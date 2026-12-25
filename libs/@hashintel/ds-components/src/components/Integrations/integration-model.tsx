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
  /** Fields of other models that the field column is also made wide enough for, so that the columns of several models line up. */
  sizingFields?: { name: string; type: string }[];
  /** Whether the border is a little darker, to pick the box out from those around it. */
  highlighted?: boolean;
  /** Called when the title bar is clicked anywhere but on its buttons. The title is then a button that does the same, for the keyboard. */
  onTitleBarClick?: () => void;
  /** Called when the trash button in the title bar is clicked. Omit to leave the button out. */
  onDelete?: () => void;
  className?: string;
};

/**
 * Shows one model of a data source as a table of its fields, with the results
 * that each field is mapped to on import. A model whose mappings have faults
 * lists them beneath its title, in red, and marks the fields at fault.
 */
export const IntegrationModel = ({
  model,
  mappings,
  hashTypes,
  sizingFields,
  highlighted,
  onTitleBarClick,
  onDelete,
  className,
}: IntegrationModelProps) => {
  const faults = describeModelErrors(model, mappings, hashTypes);
  const faultyFieldNames = faults.map((fault) => fault.fieldName);

  return (
    <IntegrationTable
      className={className}
      title={model.title}
      sizingFields={sizingFields}
      highlighted={highlighted}
      onTitleBarClick={onTitleBarClick}
      onDelete={onDelete}
      rows={describeModel(model, mappings, hashTypes).map((row) =>
        faultyFieldNames.includes(row.id) ? { ...row, invalid: true } : row,
      )}
      errors={[...new Set(faults.map((fault) => fault.message))]}
    />
  );
};

// Stable name for the docs Stage code serializer under minification
IntegrationModel.displayName = "IntegrationModel";
