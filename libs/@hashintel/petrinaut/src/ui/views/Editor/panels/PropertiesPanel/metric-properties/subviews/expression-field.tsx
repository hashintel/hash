import { Form } from "@hashintel/ds-components";
import {
  metricCodesAfterEdit,
  type ExpressionDialect,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { ExpressionField } from "../../../../../../expression-editor/expression-field";
import { metricExpressionTextIn } from "../../../../../../expression-editor/metric-expression-text";
import { useExpressionAssistant } from "../../../../../../expression-editor/use-expression-assistant";
import { useNetExpressionModel } from "../../../../../../expression-editor/use-net-expression-model";
import { useMetricPropertiesContext } from "../context";

/**
 * The metric as an expression over the names of the root net and the other
 * metrics, in the style asked for. The metric's code keeps the text in its
 * first lines and the body lowered from it, so the simulator compiles what
 * it always did. A text kept in the other style is shown converted, and is
 * kept in this one from the first edit.
 */
export const MetricExpressionField: React.FC<{
  dialect: ExpressionDialect;
  labelActions?: React.ReactNode;
}> = ({ dialect, labelActions }) => {
  const { metric, metrics } = useMetricPropertiesContext();
  const { updateMetric } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const assistant = useExpressionAssistant();
  const model = useNetExpressionModel(metrics);
  const target: ExpressionTarget = { kind: "metric", self: metric.name };

  return (
    <Form.Field
      as="legend"
      label="Expression"
      size="sm"
      labelActions={labelActions}
    >
      <ExpressionField
        label="Metric expression"
        value={metricExpressionTextIn(metric.code, dialect, model, target)}
        model={model}
        target={target}
        dialect={dialect}
        valueContext="the initial marking"
        readOnly={isReadOnly}
        assistant={assistant}
        onChange={(text) => {
          for (const { id, code } of metricCodesAfterEdit(
            metrics,
            metric.id,
            text,
            dialect,
            model,
          )) {
            updateMetric({ metricId: id, update: { code } });
          }
        }}
      />
    </Form.Field>
  );
};
