import { css } from "@hashintel/ds-helpers/css";
import { isTypeScriptMetric } from "@hashintel/petrinaut-core";

import { useMetricPropertiesContext } from "../context";
import { MetricCodeField } from "./code-field";
import { MetricExpressionField } from "./expression-field";

const noteStyle = css({
  fontSize: "xs",
  lineHeight: "[1.4]",
  color: "neutral.s80",
});

/**
 * What a metric computes. A metric is written as an expression. One whose
 * code is TypeScript written by hand, from a model saved before, is shown
 * and not edited.
 */
export const MetricCodeSection: React.FC = () => {
  const { metric } = useMetricPropertiesContext();

  if (isTypeScriptMetric(metric.code)) {
    return (
      <MetricCodeField
        description={
          <span className={noteStyle}>
            This metric is written in TypeScript. It runs as before, and other
            metrics and constraints can read it by its name, but it cannot be
            edited. To change it, delete it and write a metric as an expression.
          </span>
        }
      />
    );
  }

  return <MetricExpressionField />;
};
