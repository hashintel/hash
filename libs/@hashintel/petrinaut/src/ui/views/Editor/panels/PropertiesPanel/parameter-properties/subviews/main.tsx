import { Form, TextInput, Tooltip } from "@hashintel/ds-components";

import { useEntityNames } from "../../../../../../../react/editing/use-entity-names";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { useNameChangeEffects } from "../../../../../../../react/editing/use-name-change-effects";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { UI_MESSAGES } from "../../../../shared/ui-messages";
import { describeRenameEffects } from "../../describe-rename-effects";
import { DraftFieldInput } from "../../draft-field-input";
import { fieldsSectionStyle } from "../../styles";
import { TitleField } from "../../title-field";
import { useParameterPropertiesContext } from "../context";

export const ParameterMainContent: React.FC = () => {
  const { parameter } = useParameterPropertiesContext();
  const { updateParameter } = usePetrinautMutations();
  const names = useEntityNames();
  const renameEffects = useNameChangeEffects();
  const isDisabled = useIsReadOnly();

  const handleUpdateDefaultValue = (defaultValue: string) => {
    updateParameter({
      parameterId: parameter.id,
      update: { defaultValue },
    });
  };

  const readOnlyTooltip = isDisabled ? UI_MESSAGES.READ_ONLY_MODE : undefined;

  return (
    <Form.Section className={fieldsSectionStyle}>
      <DraftFieldInput
        label="Name"
        sourceId={parameter.id}
        sourceValue={parameter.name}
        validate={(value) =>
          names.validate({ kind: "parameter" }, value, parameter.id)
        }
        onCommit={(name) =>
          updateParameter({
            parameterId: parameter.id,
            update: { name },
          })
        }
        describeDraft={(draft) => {
          const effects = renameEffects(
            { kind: "parameter", id: parameter.id, name: parameter.name },
            draft,
          );
          return effects === null ? null : describeRenameEffects(effects);
        }}
        monospace
      />

      <TitleField
        sourceId={parameter.id}
        sourceValue={parameter.title}
        onCommit={(title) =>
          updateParameter({
            parameterId: parameter.id,
            update: { title },
          })
        }
      />

      <Form.Field label="Default Value" size="sm" disabled={isDisabled}>
        <Tooltip content={readOnlyTooltip ?? ""} disableTooltip={!isDisabled}>
          <TextInput
            value={parameter.defaultValue}
            onChange={handleUpdateDefaultValue}
            disabled={isDisabled}
            size="sm"
          />
        </Tooltip>
      </Form.Field>
    </Form.Section>
  );
};
