import { useState } from "react";

import {
  SegmentedControl,
  type SegmentedControlItem,
} from "@hashintel/ds-components";
import {
  DEFAULT_METRIC_CODE,
  readMetricExpression,
} from "@hashintel/petrinaut-core";

import { useUserSettings } from "../../../../../../../react/state/user-settings-context";
import { useMetricPropertiesContext } from "../context";
import { MetricCodeField } from "./code-field";
import { MetricExpressionField } from "./expression-field";

type CodeForm = "formula" | "fluent" | "typescript";

const codeForms: SegmentedControlItem<CodeForm>[] = [
  { value: "formula", label: "Formula" },
  { value: "fluent", label: "Fluent" },
  { value: "typescript", label: "TypeScript" },
];

/** The form a metric's code opens in: the style of the expression it holds, or TypeScript. */
const formOf = (code: string): CodeForm => {
  const expression = readMetricExpression(code);
  if (expression) {
    return expression.dialect;
  }
  return code.trim() === "" || code === DEFAULT_METRIC_CODE
    ? "formula"
    : "typescript";
};

/**
 * A metric's code. With the Metric expressions setting on it has three
 * forms: an expression in either of its two styles, or TypeScript. It opens
 * on the style of the expression the code holds, and as a formula where it
 * holds nothing yet.
 */
export const MetricCodeSection: React.FC = () => {
  const { metric } = useMetricPropertiesContext();
  const expressionsOn = useUserSettings(
    (settings) => settings.enableMetricExpressions,
  );
  const [form, setForm] = useState<CodeForm>(() => formOf(metric.code));

  if (!expressionsOn) {
    return <MetricCodeField />;
  }

  const formSwitch = (
    <SegmentedControl
      aria-label="Write the metric as"
      size="xxs"
      value={form}
      items={codeForms}
      onChange={setForm}
    />
  );

  return form === "typescript" ? (
    <MetricCodeField labelActions={formSwitch} />
  ) : (
    <MetricExpressionField
      dialect={form}
      replacesCode={formOf(metric.code) === "typescript"}
      labelActions={formSwitch}
    />
  );
};
