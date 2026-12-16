import { Form } from "@hashintel/ds-components";
import {
  metricCodesAfterEdit,
  readMetricExpression,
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
 * lowered from it, so the simulator compiles what it always did.
 */
export const MetricExpressionField: React.FC = () => {
  const { metric, metrics } = useMetricPropertiesContext();
  const { updateMetric } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const assistant = useExpressionAssistant();
  const model = useNetExpressionModel(metrics);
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
        onChange={(text) => {
          for (const { id, code } of metricCodesAfterEdit(
            metrics,
            metric.id,
            text,
            model,
          )) {
            updateMetric({ metricId: id, update: { code } });
          }
        }}
      />
    </Form.Field>
  );
};
