import { requiredContext } from "../../../../../shared/required-context";

import type { Metric } from "@hashintel/petrinaut-core";

export const [MetricPropertiesContext, useMetricPropertiesContext] =
  requiredContext<{
    metric: Metric;
    /** Every metric of the document, the shown one included. */
    metrics: readonly Metric[];
  }>("MetricProperties");
