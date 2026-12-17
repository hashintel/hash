import { Form } from "@hashintel/ds-components";
import {
  readMetricExpression,
  writeMetricExpression,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { ExpressionEditor } from "../../../../../../expression-editor/expression-editor";
import { useExpressionAssistant } from "../../../../../../expression-editor/use-expression-assistant";
import { useNetExpressionModel } from "../../../../../../expression-editor/use-net-expression-model";
import { useMetricPropertiesContext } from "../context";

/**
 * The metric as an expression over the names of the root net and the other
 * metrics. The metric's code keeps the text in its first lines and the body
 * lowered from it, so the simulator compiles what it always did. The field
 * writes the text, and Core writes the body in the same change.
 */
export const MetricExpressionField: React.FC = () => {
  const { metric } = useMetricPropertiesContext();
  const { updateMetric } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const assistant = useExpressionAssistant(`Metric "${metric.name}"`);
  const model = useNetExpressionModel();
  const target: ExpressionTarget = { kind: "metric", self: metric.name };

  return (
    <Form.Field as="legend" label="Expression" size="sm">
      <ExpressionEditor
        label="Metric expression"
        value={readMetricExpression(metric.code) ?? ""}
        model={model}
        target={target}
        valueContext="the initial marking"
        readOnly={isReadOnly}
        assistant={assistant}
        onChange={(text) =>
          updateMetric({
            metricId: metric.id,
            update: { code: writeMetricExpression(text, null, metric.code) },
          })
        }
      />
    </Form.Field>
  );
};
