import { Form } from "@hashintel/ds-components";
import {
  convertExpressionText,
  type ExpressionDialect,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import {
  ExpressionField,
  ExpressionFieldSwitches,
} from "../../../../../../expression-editor/expression-field";
import { useExpressionAssistant } from "../../../../../../expression-editor/use-expression-assistant";
import { useNetExpressionModel } from "../../../../../../expression-editor/use-net-expression-model";
import { useConstraintPropertiesContext } from "../context";

const target: ExpressionTarget = { kind: "constraint" };

/**
 * The constraint as a condition over the names of the root net and its
 * metrics. The text is what the document keeps, with the style it is
 * written in: choosing the other style rewrites the text in it.
 */
export const ConstraintExpressionField: React.FC = () => {
  const { constraint } = useConstraintPropertiesContext();
  const { updateConstraint } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const assistant = useExpressionAssistant();
  const model = useNetExpressionModel();
  const dialect: ExpressionDialect = constraint.dialect ?? "formula";

  return (
    <Form.Field
      as="legend"
      label="Condition"
      size="sm"
      labelActions={
        <ExpressionFieldSwitches
          dialect={dialect}
          disabled={isReadOnly}
          onDialectChange={(next) =>
            updateConstraint({
              constraintId: constraint.id,
              update: {
                // A text that does not parse keeps its words in the new style.
                expression:
                  convertExpressionText(
                    constraint.expression,
                    model,
                    target,
                    dialect,
                    next,
                  ) ?? constraint.expression,
                dialect: next,
              },
            })
          }
        />
      }
    >
      <ExpressionField
        // The other style is another text: the field starts again on it.
        key={dialect}
        label="Constraint condition"
        value={constraint.expression}
        model={model}
        target={target}
        dialect={dialect}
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
