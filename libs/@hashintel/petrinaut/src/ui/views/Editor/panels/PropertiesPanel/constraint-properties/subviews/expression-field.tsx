import { Form } from "@hashintel/ds-components";

import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { ExpressionEditor } from "../../../../../../expression-editor/expression-editor";
import { useExpressionAssistant } from "../../../../../../expression-editor/use-expression-assistant";
import { useNetExpressionModel } from "../../../../../../expression-editor/use-net-expression-model";
import { useConstraintPropertiesContext } from "../context";

import type { ExpressionTarget } from "@hashintel/petrinaut-core";

const target: ExpressionTarget = { kind: "constraint" };

/**
 * The constraint as a condition over the names of the root net and its
 * metrics. The text is what the document keeps.
 */
export const ConstraintExpressionField: React.FC = () => {
  const { constraint } = useConstraintPropertiesContext();
  const { updateConstraint } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const assistant = useExpressionAssistant(`Constraint "${constraint.name}"`);
  const model = useNetExpressionModel();

  return (
    <Form.Field as="legend" label="Condition" size="sm">
      <ExpressionEditor
        label="Constraint condition"
        value={constraint.expression}
        model={model}
        target={target}
        valueContext="the initial marking"
        readOnly={isReadOnly}
        assistant={assistant}
        onChange={(expression) =>
          updateConstraint({
            constraintId: constraint.id,
            update: { expression },
          })
        }
      />
    </Form.Field>
  );
};
