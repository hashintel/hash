import type { Metric } from "../model";
import type { BaseUrl } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

export type Result = { item: HashEntity; label: string };
export type MetricContext = {
  results: Result[];
  title: string;
  singular: string;
  titleFor: (field: BaseUrl) => string;
  linkTitle: (type: BaseUrl) => string;
  hasMore: boolean;
  unavailable: boolean;
  editing: boolean;
  fromType?: BaseUrl;
  refresh: () => void;
};

export const metricTitle = (
  metric: Metric,
  { title, titleFor, linkTitle }: MetricContext,
) => {
  if (metric.operation === "count") {
    return title;
  }
  if ("linkType" in metric) {
    return `${metric.operation === "highest" ? "Most" : "Fewest"} · ${linkTitle(metric.linkType)} (${metric.direction})`;
  }
  return `${{ sum: "Total", average: "Average", highest: "Highest", lowest: "Lowest" }[metric.operation]} · ${titleFor(metric.property)}`;
};

export const scores = (results: Result[], property: BaseUrl) =>
  results.map((result) => {
    const { item } = result;
    const metadata = item.propertyMetadata([property])?.metadata;
    return {
      row: result,
      value: item.properties[property],
      dataTypeId:
        metadata && "dataTypeId" in metadata ? metadata.dataTypeId : undefined,
    };
  });

export type MetricMode = "summary" | "rank" | "connections";
export const modeFor = (metric: Metric): MetricMode =>
  "linkType" in metric
    ? "connections"
    : metric.operation === "highest" || metric.operation === "lowest"
      ? "rank"
      : "summary";
