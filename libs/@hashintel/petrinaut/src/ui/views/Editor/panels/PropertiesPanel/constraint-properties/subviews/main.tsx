import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { usePetrinautPresentation } from "../../../../../../presentation/presentation-context";
import { DescriptionField } from "../../description-field";
import { EntityIdField } from "../../entity-id-field";
import { useConstraintPropertiesContext } from "../context";
import { ConstraintExpressionField } from "./expression-field";

const constraintFieldsStyle = css({
  paddingTop: "3",
});

export const ConstraintMainContent: React.FC = () => {
  const { constraint } = useConstraintPropertiesContext();
  const { updateConstraint } = usePetrinautMutations();
  const presentation = usePetrinautPresentation();
  const isReadOnly = useIsReadOnly();

  return (
    <Form.Section className={constraintFieldsStyle}>
      <EntityIdField kind="constraint" id={constraint.id} />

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
