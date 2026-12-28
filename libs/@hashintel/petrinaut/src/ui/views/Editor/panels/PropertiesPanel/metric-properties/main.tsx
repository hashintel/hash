import { VerticalSubViewsContainer } from "../../../../../sub-view/vertical-sub-views-container";
import { MetricPropertiesContext } from "./context";
import { metricMainSubView } from "./sub-views";

import type { SubView } from "../../../../../sub-view/types";
import type { Metric } from "@hashintel/petrinaut-core";

interface MetricPropertiesProps {
  metric: Metric;
}

/** The properties panel of a metric: its name, its title and what it computes. */
export const MetricProperties: React.FC<MetricPropertiesProps> = ({
  metric,
}) => {
  const subViews: SubView[] = [
    {
      ...metricMainSubView,
      title: `${metricMainSubView.title} ${metric.name}`,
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
