import { useEffect, useState } from "react";

import { Button, LoadingSpinner } from "@hashintel/ds-components";

import { useSlideStack } from "../../slide-stack";
import { summarizeValues } from "../lookup";
import { rank, RankingTooLarge } from "../rank";
import { hint, row } from "../styles";
import { displayValue } from "./display-value";
import { metricTitle, scores } from "./metrics";
import { Stat } from "./stats";

import type { Metric } from "../model";
import type { LinkRank, Score } from "../rank";
import type { MetricContext, Result } from "./metrics";
import type { BaseUrl, EntityId } from "@blockprotocol/type-system";

const Winner = ({
  entries,
  order,
  label,
  field,
  context,
}: {
  entries: Score<Result>[];
  order: "highest" | "lowest";
  label: string;
  field?: BaseUrl;
  context: MetricContext;
}) => {
  const { pushToSlideStack } = useSlideStack();
  const best = rank(order, entries);
  if (!best || best === "mixed") {
    return (
      <Stat
        editing={context.editing}
        label={label}
        value={best === "mixed" ? "Mixed units" : "—"}
        detail={
          best === "mixed"
            ? "Choose a property with consistent units"
            : "No comparable values"
        }
      />
    );
  }
  const { row: result, value, ties } = best;
  const detail = `${displayValue(value, field)} ${field ? context.titleFor(field) : value === 1 ? "connection" : "connections"}${ties ? ` · ${ties} more tied` : ""}`;
  return (
    <Stat
      editing={context.editing}
      label={label}
      value={result.label}
      detail={detail}
      onOpen={
        context.editing
          ? undefined
          : () =>
              pushToSlideStack({
                kind: "entity",
                itemId: result.item.entityId,
                fromType: context.fromType,
                onEntityDbChange: context.refresh,
              })
      }
    />
  );
};

const ConnectionWinner = ({
  metric,
  label,
  context,
}: {
  metric: LinkRank;
  label: string;
  context: MetricContext;
}) => {
  const { results, connections } = context;
  const { linkType, direction } = metric;
  const [attempt, retry] = useState(0);
  const [response, setResponse] = useState<{
    results: Result[];
    counts?: Map<EntityId, number>;
    error?: string;
  }>();
  useEffect(() => {
    if (!connections) {
      return;
    }
    let active = true;
    const scan = connections({ direction, linkType });
    setResponse(undefined);
    void scan.counts
      .then((counts) => {
        if (active) {
          setResponse({ results, counts });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setResponse({
            results,
            error:
              error instanceof RankingTooLarge
                ? "Too many links. Narrow the filters."
                : "Couldn’t count connections.",
          });
        }
      });
    return () => {
      active = false;
      scan.release();
    };
  }, [connections, results, linkType, direction, attempt]);
  if (!response || response.results !== results) {
    return (
      <span className={row} role="status">
        <LoadingSpinner /> Counting connections…
      </span>
    );
  }
  if (response.error) {
    return (
      <div className={hint} role="alert">
        {response.error}{" "}
        <Button
          size="xs"
          variant="ghost"
          tone="neutral"
          onClick={() => retry(attempt + 1)}
        >
          Retry
        </Button>
      </div>
    );
  }
  return (
    <Winner
      entries={results.map((result) => ({
        row: result,
        value: response.counts?.get(result.item.entityId),
      }))}
      order={metric.operation}
      label={label}
      context={context}
    />
  );
};

export const MetricValue = ({
  metric,
  context,
}: {
  metric: Metric;
  context: MetricContext;
}) => {
  const { results, hasMore, editing, unavailable } = context;
  const label = metric.label ?? metricTitle(metric, context);
  if (unavailable) {
    return <Stat label={label} value="—" editing={editing} />;
  }
  if (metric.operation === "count") {
    return (
      <Stat
        icon="list"
        editing={editing}
        label={label}
        value={displayValue(context.total ?? results.length)}
        detail={
          hasMore && (context.total === undefined || !results.length)
            ? "Rows counted so far"
            : undefined
        }
      />
    );
  }
  if (hasMore) {
    return (
      <Stat
        editing={editing}
        label={label}
        value="—"
        detail="Load all rows to calculate"
      />
    );
  }
  if ("linkType" in metric) {
    return (
      <ConnectionWinner
        key={metric.direction + metric.linkType}
        context={context}
        metric={metric}
        label={label}
      />
    );
  }
  const entries = scores(results, metric.property);
  if (metric.operation === "highest" || metric.operation === "lowest") {
    return (
      <Winner
        entries={entries}
        order={metric.operation}
        context={context}
        field={metric.property}
        label={label}
      />
    );
  }
  const total = summarizeValues(entries);
  return (
    <Stat
      editing={editing}
      icon={metric.operation === "sum" ? "chartBar" : "function"}
      label={label}
      value={
        total === "mixed"
          ? "Mixed units"
          : displayValue(total?.[metric.operation])
      }
      detail={
        total && total !== "mixed" && total.count < results.length
          ? `${total.count} numeric values`
          : undefined
      }
    />
  );
};
