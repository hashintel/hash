import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useEntityNames } from "../../../../../../../react/editing/use-entity-names";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { usePetrinautPresentation } from "../../../../../../presentation/presentation-context";
import { DescriptionField } from "../../description-field";
import { DraftFieldInput } from "../../draft-field-input";
import { TitleField } from "../../title-field";
import { useConstraintPropertiesContext } from "../context";
import { ConstraintExpressionField } from "./expression-field";

const constraintFieldsStyle = css({
  paddingTop: "3",
});

/** The fields of a constraint: name, title, description and the condition. */
export const ConstraintMainContent: React.FC = () => {
  const { constraint } = useConstraintPropertiesContext();
  const { updateConstraint } = usePetrinautMutations();
  const names = useEntityNames();
  const presentation = usePetrinautPresentation();
  const isReadOnly = useIsReadOnly();

  return (
    <Form.Section className={constraintFieldsStyle}>
      <DraftFieldInput
        label="Name"
        sourceId={constraint.id}
        sourceValue={constraint.name}
        validate={(value) =>
          names.validate({ kind: "constraint" }, value, constraint.id)
        }
        onCommit={(name) =>
          updateConstraint({ constraintId: constraint.id, update: { name } })
        }
        monospace
      />

      <TitleField
        sourceId={constraint.id}
        sourceValue={constraint.title}
        onCommit={(title) =>
          updateConstraint({ constraintId: constraint.id, update: { title } })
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
