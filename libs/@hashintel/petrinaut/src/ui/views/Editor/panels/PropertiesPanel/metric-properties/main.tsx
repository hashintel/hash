import { VerticalSubViewsContainer } from "../../../../../sub-view/vertical-sub-views-container";
import { MetricPropertiesContext } from "./context";
import { metricMainSubView } from "./sub-views";

import type { SubView } from "../../../../../sub-view/types";
import type { Metric } from "@hashintel/petrinaut-core";

export const MetricProperties: React.FC<{ metric: Metric }> = ({ metric }) => {
  const subViews: SubView[] = [
    {
      ...metricMainSubView,
      title: `${metricMainSubView.title} ${metric.id}`,
    },
  ];

  return (
    <MetricPropertiesContext value={{ metric }}>
      <VerticalSubViewsContainer
        key={metric.id}
        name="metric-properties"
        subViews={subViews}
      />
    </MetricPropertiesContext>
  );
};
