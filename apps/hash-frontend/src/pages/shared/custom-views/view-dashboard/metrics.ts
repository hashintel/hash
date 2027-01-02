import { systemPropertyTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import type { Metric } from "../model";
import type { createConnectionScans } from "../rank";
import type { BaseUrl } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

export type Result = { item: HashEntity; label: string };
export type MetricContext = {
  results: Result[];
  total?: number;
  connections?: ReturnType<typeof createConnectionScans>;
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

export const numericUnit = (item: HashEntity, field: BaseUrl) => {
  if (typeof item.properties[field] !== "number") {
    return;
  }
  const metadata = item.propertyMetadata([field])?.metadata;
  const type =
    metadata && "dataTypeId" in metadata ? metadata.dataTypeId : undefined;
  const isAmount = field === systemPropertyTypes.netValue.propertyTypeBaseUrl;
  const qualifier =
    field === systemPropertyTypes.orderQuantity.propertyTypeBaseUrl
      ? item.properties[systemPropertyTypes.unitOfMeasure.propertyTypeBaseUrl]
      : isAmount
        ? item.properties[systemPropertyTypes.currencyCode.propertyTypeBaseUrl]
        : undefined;
  const slug = type?.split("/").at(-3);
  const unit =
    (typeof qualifier === "string" && qualifier.trim()) ||
    (slug && slug !== "number" && slug !== "integer"
      ? slug.replaceAll("-", " ")
      : undefined);
  const label = isAmount ? unit?.toUpperCase() : unit;
  return { key: JSON.stringify([type, label]), label };
};

export const scores = (results: Result[], property: BaseUrl) =>
  results.map((result) => ({
    row: result,
    value: result.item.properties[property],
    dataTypeId: numericUnit(result.item, property)?.key,
  }));

export type MetricMode = "summary" | "rank" | "connections";
export const modeFor = (metric: Metric): MetricMode =>
  "linkType" in metric
    ? "connections"
    : metric.operation === "highest" || metric.operation === "lowest"
      ? "rank"
      : "summary";
