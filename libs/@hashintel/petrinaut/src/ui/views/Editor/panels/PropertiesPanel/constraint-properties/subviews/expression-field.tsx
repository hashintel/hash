import { Form } from "@hashintel/ds-components";

import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { ExpressionEditor } from "../../../../../../expression-editor/expression-editor";
import { useExpressionAssistant } from "../../../../../../expression-editor/use-expression-assistant";
import { useNetExpressionModel } from "../../../../../../expression-editor/use-net-expression-model";
import {
  useConstraintVerdict,
  useUnjudgedSimulation,
} from "../../../../shared/constraint-verdict";
import { useConstraintPropertiesContext } from "../context";

import type { ExpressionTarget } from "@hashintel/petrinaut-core";

const target: ExpressionTarget = { kind: "constraint" };

/**
 * The constraint as a condition over the names of the root net and its
 * metrics. The text is what the document keeps. While a run exists the row
 * under the field says what the run makes of the constraint, and under a
 * simulation that judges no constraint it says so, with the reason.
 */
export const ConstraintExpressionField: React.FC = () => {
  const { constraint } = useConstraintPropertiesContext();
  const { updateConstraint } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const assistant = useExpressionAssistant(`Constraint "${constraint.name}"`);
  const model = useNetExpressionModel();
  const verdict = useConstraintVerdict(constraint.id);
  const unjudgedSimulation = useUnjudgedSimulation();

  return (
    <Form.Field as="legend" label="Condition" size="sm">
      <ExpressionEditor
        label="Constraint condition"
        value={constraint.expression}
        model={model}
        target={target}
        valueContext="the initial marking"
        verdict={verdict ?? unjudgedSimulation ?? undefined}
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
