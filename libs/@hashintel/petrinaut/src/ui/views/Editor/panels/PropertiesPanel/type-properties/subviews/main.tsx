import { Form, Tooltip } from "@hashintel/ds-components";
import { isEnumType } from "@hashintel/petrinaut-core";

import { useEntityNames } from "../../../../../../../react/editing/use-entity-names";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { usePetrinautPresentation } from "../../../../../../presentation/presentation-context";
import { ColorSelect } from "../../../../../../shared/color-select";
import { SectionList } from "../../../../../../shared/section";
import { UI_MESSAGES } from "../../../../shared/ui-messages";
import { DescriptionField } from "../../description-field";
import { DraftFieldInput } from "../../draft-field-input";
import { fieldsSectionStyle } from "../../styles";
import { TitleField } from "../../title-field";
import { useTypePropertiesContext } from "../context";
import { DimensionsTable } from "./dimensions-table";
import { EnumValuesFields } from "./enum-values-fields";
import { EnumValuesTable } from "./enum-values-table";

export const TypeMainContent: React.FC = () => {
  const { type } = useTypePropertiesContext();
  const { updateType } = usePetrinautMutations();
  const names = useEntityNames();
  const isDisabled = useIsReadOnly();
  const presentation = usePetrinautPresentation();

  return (
    <SectionList>
      <Form.Section className={fieldsSectionStyle}>
        <DraftFieldInput
          label="Name"
          sourceId={type.id}
          sourceValue={type.name}
          validate={(value) => names.validate({ kind: "type" }, value, type.id)}
          onCommit={(name) =>
            updateType({
              typeId: type.id,
              update: { name },
            })
          }
          monospace
        />

        <TitleField
          sourceId={type.id}
          sourceValue={type.title}
          onCommit={(title) =>
            updateType({
              typeId: type.id,
              update: { title },
            })
          }
        />

        <DescriptionField
          sourceId={type.id}
          sourceValue={type.description}
          onCommit={(description) =>
            updateType({
              typeId: type.id,
              update: { description },
            })
          }
        />

        <Form.Field label="Color" size="md" disabled={isDisabled}>
          <Tooltip
            content={isDisabled ? UI_MESSAGES.READ_ONLY_MODE : ""}
            disableTooltip={!isDisabled}
          >
            <ColorSelect
              value={type.displayColor}
              onChange={(color) => {
                updateType({
                  typeId: type.id,
                  update: { displayColor: color },
                });
              }}
              disabled={isDisabled}
            />
          </Tooltip>
        </Form.Field>
      </Form.Section>

      <Form.Section className={fieldsSectionStyle}>
        {isEnumType(type) ? (
          <Form.Field
            as="legend"
            label="Values"
            size="md"
            disabled={isDisabled}
            labelTooltip={`An enum type is an ordered list of values. An attribute of this type holds one of them, written in code as a string such as "${type.values?.[0]?.name ?? "value_1"}". The first value is the default. Renaming a value updates the tokens that hold it.`}
          >
            <EnumValuesTable
              readOnly={!presentation.showMutationActions || isDisabled}
            />
          </Form.Field>
        ) : (
          <Form.Field
            as="legend"
            label="Dimensions"
            size="md"
            disabled={isDisabled}
            labelTooltip="A type is an ordered tuple of token attributes. Real attributes can be updated by dynamics; the other kinds are discrete. An enum attribute holds one of a fixed list of values. Drag a row's gutter, or press Alt with an arrow key, to reorder."
          >
            <DimensionsTable
              readOnly={!presentation.showMutationActions || isDisabled}
            />
          </Form.Field>
        )}
        <EnumValuesFields
          readOnly={!presentation.showMutationActions || isDisabled}
        />
      </Form.Section>
    </SectionList>
  );
};
