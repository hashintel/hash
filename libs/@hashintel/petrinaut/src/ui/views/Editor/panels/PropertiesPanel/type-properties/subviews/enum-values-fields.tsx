/**
 * The values of the enum dimensions of a type, one field per dimension
 * under the Dimensions table: a comma-separated list, as wide as the panel.
 * A dimension that takes its values from an enum of the net has no field:
 * the type select names the enum, which holds them.
 */

import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { DraftFieldInput } from "../../draft-field-input";
import {
  enumValuesFromText,
  enumValuesText,
  enumValuesTextError,
} from "../../enum-values";
import { useTypePropertiesContext } from "../context";

interface EnumValuesFieldsProps {
  /** The values cannot be changed. */
  readOnly: boolean;
}

export const EnumValuesFields: React.FC<EnumValuesFieldsProps> = ({
  readOnly,
}) => {
  const { type } = useTypePropertiesContext();
  const { updateTypeElement } = usePetrinautMutations();

  return type.elements
    .filter(
      (element) => element.type === "enum" && element.enumId === undefined,
    )
    .map((element) => {
      const values = element.values ?? [];
      return (
        <DraftFieldInput
          key={element.id}
          label={`Values of ${element.name}`}
          tooltip="The values this enum can take, separated by commas. The first is the default. Replacing one name with another renames the value."
          sourceId={element.id}
          sourceValue={enumValuesText(values)}
          validate={(text) => {
            const error = enumValuesTextError(text);
            return error === null
              ? { valid: true, name: text }
              : { valid: false, error };
          }}
          onCommit={(text) =>
            updateTypeElement({
              typeId: type.id,
              elementId: element.id,
              update: { values: enumValuesFromText(values, text) },
            })
          }
          disabled={readOnly}
          monospace
        />
      );
    });
};
