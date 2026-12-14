import { Form } from "@hashintel/ds-components";

import { useEntityNames } from "../../../../../../../react/editing/use-entity-names";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { usePetrinautPresentation } from "../../../../../../presentation/presentation-context";
import { SectionList } from "../../../../../../shared/section";
import { DescriptionField } from "../../description-field";
import { DraftFieldInput } from "../../draft-field-input";
import { fieldsSectionStyle } from "../../styles";
import { TitleField } from "../../title-field";
import { useEnumPropertiesContext } from "../context";
import { EnumValuesTable } from "./enum-values-table";

export const EnumMainContent: React.FC = () => {
  const { definition } = useEnumPropertiesContext();
  const { updateEnum } = usePetrinautMutations();
  const names = useEntityNames();
  const isDisabled = useIsReadOnly();
  const presentation = usePetrinautPresentation();

  return (
    <SectionList>
      <Form.Section className={fieldsSectionStyle}>
        <DraftFieldInput
          label="Name"
          sourceId={definition.id}
          sourceValue={definition.name}
          validate={(value) =>
            names.validate({ kind: "enum" }, value, definition.id)
          }
          onCommit={(name) =>
            updateEnum({ enumId: definition.id, update: { name } })
          }
          monospace
        />

        <TitleField
          sourceId={definition.id}
          sourceValue={definition.title}
          onCommit={(title) =>
            updateEnum({ enumId: definition.id, update: { title } })
          }
        />

        <DescriptionField
          sourceId={definition.id}
          sourceValue={definition.description}
          onCommit={(description) =>
            updateEnum({ enumId: definition.id, update: { description } })
          }
        />
      </Form.Section>

      <Form.Section className={fieldsSectionStyle}>
        <Form.Field
          as="legend"
          label="Values"
          size="sm"
          disabled={isDisabled}
          labelTooltip={`An enum is an ordered list of values. A dimension of this enum holds one of them, written in code as a string such as "${definition.values[0]?.name ?? "value_1"}". The first value is the default. Renaming a value updates the tokens that hold it.`}
        >
          <EnumValuesTable
            values={definition.values}
            onChange={(values) =>
              updateEnum({ enumId: definition.id, update: { values } })
            }
            readOnly={!presentation.showMutationActions || isDisabled}
          />
        </Form.Field>
      </Form.Section>
    </SectionList>
  );
};
