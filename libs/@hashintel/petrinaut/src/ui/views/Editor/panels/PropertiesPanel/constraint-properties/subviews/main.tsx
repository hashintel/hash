import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { validateDisplayName } from "@hashintel/petrinaut-core";

import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { usePetrinautPresentation } from "../../../../../../presentation/presentation-context";
import { DescriptionField } from "../../description-field";
import { DraftFieldInput } from "../../draft-field-input";
import { useConstraintPropertiesContext } from "../context";
import { ConstraintExpressionField } from "./expression-field";

const constraintFieldsStyle = css({
  paddingTop: "3",
});

export const ConstraintMainContent: React.FC = () => {
  const { constraint, otherConstraintNames } = useConstraintPropertiesContext();
  const { updateConstraint } = usePetrinautMutations();
  const presentation = usePetrinautPresentation();
  const isReadOnly = useIsReadOnly();

  return (
    <Form.Section className={constraintFieldsStyle}>
      <DraftFieldInput
        label="Name"
        sourceId={constraint.id}
        sourceValue={constraint.name}
        validate={(draft) => {
          const result = validateDisplayName(draft);
          return result.valid && otherConstraintNames.has(result.name)
            ? {
                valid: false,
                error: `A constraint named "${result.name}" already exists.`,
              }
            : result;
        }}
        onCommit={(name) =>
          updateConstraint({ constraintId: constraint.id, update: { name } })
        }
      />

      <DescriptionField
        sourceId={constraint.id}
        sourceValue={constraint.description}
        onCommit={(description) =>
          updateConstraint({
            constraintId: constraint.id,
            update: { description },
          })
        }
        disabled={isReadOnly}
      />

      {presentation.showSourceCode && <ConstraintExpressionField />}
    </Form.Section>
  );
};
