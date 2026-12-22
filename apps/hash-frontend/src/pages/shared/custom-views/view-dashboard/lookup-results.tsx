import { useQuery } from "@apollo/client";
import { mergeDeep } from "@apollo/client/utilities";
import { useMemo, useState } from "react";

import { Banner, Button, LoadingSpinner } from "@hashintel/ds-components";
import {
  deserializeQueryEntitiesResponse,
  getClosedMultiEntityTypeFromMap,
} from "@local/hash-graph-sdk/entity";
import { generateEntityLabel } from "@local/hash-isomorphic-utils/generate-entity-label";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";

import { queryEntitiesQuery } from "../../../../graphql/queries/knowledge/entity.queries";
import { useLatestEntityTypesOptional } from "../../../../shared/entity-types-context/hooks";
import {
  hasIncompleteFilters,
  isMatchValue,
  visibleLinkFilter,
  linkedEndpoints,
  lookupFilter,
  summarizeValues,
} from "../lookup";
import { filterSchema, lookupParts, metricKey, updateLabels } from "../model";
import { stack, row, heading, hint } from "../styles";
import { AddItems } from "./add-items";
import { displayValue } from "./display-value";
import { EditItem } from "./edit-item";
import { ResultTable } from "./result-table";
import { EditableItem, Reorder } from "./sortable";
import { Stat, Stats } from "./stats";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
} from "../../../../graphql/api-types.gen";
import type { Editing } from "../editing-dashboard";
import type { Lookup, Metric } from "../model";
import type { BaseUrl, EntityId } from "@blockprotocol/type-system";

export const LookupResults = ({
  lookup,
  editing,
  entityId,
  sourceValue,
  fromType,
  titleFor,
}: {
  lookup: Lookup;
  editing?: Editing;
  entityId?: EntityId;
  sourceValue?: unknown;
  fromType?: BaseUrl;
  titleFor: (field: BaseUrl) => string;
}) => {
  const { latestEntityTypes } = useLatestEntityTypesOptional({
    includeArchived: true,
  });
  const type = latestEntityTypes?.find(
    ({ metadata }) => metadata.recordId.baseUrl === lookup.typeBaseUrl,
  )?.schema;
  const [paginationError, setPaginationError] = useState(false);
  const noSample = lookup.direction !== "instances" && !entityId;
  const incomplete = hasIncompleteFilters(lookup);
  const { comparison } = lookup;
  const missingValue =
    lookup.direction === "matching" && !isMatchValue(sourceValue);
  // Authorize link records as results before looking up their endpoints. An
  // endpoint predicate alone does not check whether the link is visible.
  const linked =
    lookup.direction === "incoming" || lookup.direction === "outgoing";
  const links = useQuery<QueryEntitiesQuery, QueryEntitiesQueryVariables>(
    queryEntitiesQuery,
    {
      skip: !linked || !entityId || incomplete,
      fetchPolicy: "network-only",
      variables: {
        request: {
          filter:
            entityId && linked
              ? visibleLinkFilter(lookup.direction, entityId)
              : { any: [] },
          temporalAxes: currentTimeInstantTemporalAxes,
          includePermissions: false,
          includeDrafts: false,
        },
      },
    },
  );
  const endpoints = useMemo(
    () =>
      linked && entityId && links.data
        ? linkedEndpoints(
            lookup.direction,
            entityId,
            deserializeQueryEntitiesResponse(links.data.queryEntities).entities,
          )
        : [],
    [linked, entityId, links.data, lookup.direction],
  );
  const skipResults =
    noSample ||
    incomplete ||
    missingValue ||
    (linked && (!endpoints.length || !!links.error || links.loading));
  const request: QueryEntitiesQueryVariables["request"] = {
    filter: noSample
      ? { any: [] }
      : lookupFilter(lookup, entityId, sourceValue, endpoints),
    temporalAxes: currentTimeInstantTemporalAxes,
    limit: 200,
    includeEntityTypes: "closed",
    includePermissions: false,
    includeDrafts: false,
  };
  const { data, loading, error, fetchMore, refetch } = useQuery<
    QueryEntitiesQuery,
    QueryEntitiesQueryVariables
  >(queryEntitiesQuery, {
    skip: skipResults,
    fetchPolicy: "cache-and-network",
    notifyOnNetworkStatusChange: true,
    variables: { request },
  });
  const results = useMemo(() => {
    if (!data || skipResults) {
      return [];
    }
    const { entities, closedMultiEntityTypes } =
      deserializeQueryEntitiesResponse(data.queryEntities);
    return entities
      .map((item) => ({
        item,
        label: generateEntityLabel(
          closedMultiEntityTypes
            ? getClosedMultiEntityTypeFromMap(
                closedMultiEntityTypes,
                item.metadata.entityTypeIds,
              )
            : null,
          item,
        ),
      }))
      .sort((left, right) =>
        left.label.localeCompare(right.label, undefined, { numeric: true }),
      );
  }, [data, skipResults]);
  const cursor = skipResults ? undefined : data?.queryEntities.cursor;
  const { metrics, columns } = lookupParts(lookup);
  const title = type?.titlePlural ?? type?.title ?? "Results";
  const setParts = (
    parts: { metrics?: Metric[]; columns?: BaseUrl[] },
    columnEdit?: { field: BaseUrl; label?: string },
  ) => {
    if (!editing) {
      return;
    }
    const { editor } = editing;
    editor.updateLayout({
      ...editor.current.layout,
      lookup: {
        ...lookup,
        metric: undefined,
        metrics,
        columns,
        ...parts,
        columnLabels: updateLabels(
          parts.columns ?? columns,
          lookup.columnLabels,
          columnEdit,
        ),
      },
    });
  };
  const setMetrics = editing
    ? (items: Metric[]) => setParts({ metrics: items })
    : undefined;
  const candidates: Metric[] = [{ operation: "count" }];
  for (const field of editing?.columns ?? []) {
    if (field.numeric) {
      candidates.push(
        { operation: "sum", property: field.url },
        { operation: "average", property: field.url },
      );
    }
  }
  const availableMetrics = candidates.filter(
    (candidate) =>
      !metrics.some((shown) => metricKey(shown) === metricKey(candidate)),
  );
  const availableColumns =
    editing?.columns.filter((field) => !columns.includes(field.url)) ?? [];
  const columnSample = (field: BaseUrl) =>
    displayValue(results[0]?.item.properties[field], field);
  const totals = new Map<BaseUrl, ReturnType<typeof summarizeValues>>();
  const summarize = (property: BaseUrl) => {
    if (cursor) {
      return null;
    }
    if (!totals.has(property)) {
      totals.set(
        property,
        summarizeValues(
          results.map(({ item }) => {
            const metadata = item.propertyMetadata([property])?.metadata;
            return {
              value: item.properties[property],
              dataTypeId:
                metadata && "dataTypeId" in metadata
                  ? metadata.dataTypeId
                  : undefined,
            };
          }),
        ),
      );
    }
    return totals.get(property);
  };
  const describe = (item: Metric) => {
    if (item.operation === "count") {
      return {
        label: cursor ? "Rows loaded" : title,
        value: noSample || missingValue ? "—" : displayValue(results.length),
        icon: "list" as const,
      };
    }
    const total = summarize(item.property);
    return {
      label: `${item.operation === "sum" ? "Total" : "Average"} · ${titleFor(
        item.property,
      )}`,
      value:
        total === "mixed"
          ? "Mixed units"
          : displayValue(total?.[item.operation]),
      icon:
        item.operation === "sum"
          ? ("chartBar" as const)
          : ("function" as const),
      detail:
        total && total !== "mixed" && total.count < results.length
          ? `${total.count} numeric values`
          : undefined,
    };
  };
  const highlighted = metrics.find(
    (item) => item.operation !== "count" && columns.includes(item.property),
  );
  const metric =
    highlighted && highlighted.operation !== "count"
      ? highlighted.property
      : undefined;
  const summary = metric ? summarize(metric) : null;
  const describeScope = () => {
    switch (lookup.direction) {
      case "instances":
        return lookup.filters?.length
          ? "Matching entities"
          : "All visible entities";
      case "outgoing":
        return "Linked from this entity";
      case "incoming":
        return "Linking to this entity";
      case "matching": {
        if (!comparison?.source) {
          return;
        }
        const label =
          comparison.source === comparison.target
            ? `Same ${titleFor(comparison.target)}`
            : `${titleFor(comparison.target)} matches this entity’s ${titleFor(comparison.source)}`;
        return `${label} · ${displayValue(sourceValue, comparison.source)}`;
      }
    }
  };
  if (lookup.direction === "matching" && !comparison?.source) {
    return (
      <p className={hint} role="status">
        Choose the properties to match to preview and save this view.
      </p>
    );
  }
  if (missingValue && comparison?.source && !editing) {
    return (
      <p className={hint} role="status">
        Cannot look up {title} because this entity has no comparable value for{" "}
        {titleFor(comparison.source)}.
      </p>
    );
  }
  if (incomplete) {
    return (
      <p role="status" className={hint}>
        {lookup.filters && !filterSchema.safeParse(lookup.filters).success
          ? "This query is too large. Shorten the filter values or select fewer options."
          : "Complete or remove each filter to preview and save this view."}
      </p>
    );
  }
  const refresh = async () => {
    setPaginationError(false);
    if (linked) {
      await links.refetch();
    }
    if (!skipResults) {
      await refetch();
    }
  };
  if ((linked && links.error) || (!skipResults && error)) {
    return (
      <Banner tone="error" role="alert">
        <Banner.Description>
          Could not load results for this view.
        </Banner.Description>
        <Banner.Actions>
          <Button
            size="sm"
            tone="neutral"
            variant="subtle"
            onClick={() => {
              void refresh().catch(() => {});
            }}
          >
            Retry
          </Button>
        </Banner.Actions>
      </Banner>
    );
  }
  if ((linked && links.loading) || (!skipResults && loading && !data)) {
    return (
      <span role="status" aria-label="Loading results">
        <LoadingSpinner />
      </span>
    );
  }
  return (
    <div className={stack}>
      {missingValue && comparison?.source && (
        <p className={hint} role="status">
          Choose an example with a value for {titleFor(comparison.source)} to
          preview this lookup.
        </p>
      )}
      {editing && (
        <AddItems
          title="Summary"
          action="Add metric"
          limit={metrics.length >= 6}
          options={availableMetrics.map((item) => {
            const stat = describe(item);
            return {
              id: metricKey(item),
              label: item.operation === "count" ? "Count" : stat.label,
              sample: stat.value,
              onAdd: () => setMetrics?.([...metrics, item]),
            };
          })}
        />
      )}
      {metrics.length > 0 && (
        <Reorder items={metrics} id={metricKey} onChange={setMetrics}>
          <Stats>
            {metrics.map((item) => {
              const stat = describe(item);
              const key = metricKey(item);
              const content = (
                <Stat
                  key={key}
                  label={item.label ?? stat.label}
                  value={stat.value}
                  detail={stat.detail}
                  editing={!!editing}
                  icon={stat.icon}
                />
              );
              return setMetrics ? (
                <EditableItem
                  key={key}
                  id={key}
                  title={item.label ?? stat.label}
                  edit={
                    <EditItem<Metric>
                      kind="metric"
                      item={item}
                      label={item.label}
                      alternatives={availableMetrics}
                      titleFor={(value) => describe(value).label}
                      sampleFor={(value) => describe(value).value}
                      onApply={(next, label) =>
                        setMetrics(
                          metrics.map((other) =>
                            other === item ? { ...next, label } : other,
                          ),
                        )
                      }
                    />
                  }
                  onRemove={() =>
                    setMetrics(metrics.filter((other) => other !== item))
                  }
                >
                  {content}
                </EditableItem>
              ) : (
                content
              );
            })}
          </Stats>
        </Reorder>
      )}
      {metrics.some(
        (item) =>
          item.operation !== "count" && summarize(item.property) === "mixed",
      ) && (
        <Banner tone="neutral">
          <Banner.Description>
            Totals and averages are unavailable for properties with different
            data types.
          </Banner.Description>
        </Banner>
      )}
      {cursor && metrics.some((item) => item.operation !== "count") && (
        <p className={hint}>Load all rows to calculate totals and averages.</p>
      )}
      <div className={stack}>
        {editing ? (
          <AddItems
            title={title}
            action="Add column"
            limit={columns.length >= 7}
            options={availableColumns.map((field) => ({
              id: field.url,
              label: field.title,
              sample: columnSample(field.url),
              onAdd: () => setParts({ columns: [...columns, field.url] }),
            }))}
          />
        ) : (
          <div className={row}>
            <h3 className={heading}>{title}</h3>
            <p className={hint}>{describeScope()}</p>
          </div>
        )}
        <ResultTable
          title={title}
          columns={columns}
          metric={metric}
          titleFor={(field) => lookup.columnLabels?.[field] ?? titleFor(field)}
          renderColumnEditor={(field) => (
            <EditItem
              kind="column"
              item={field}
              label={lookup.columnLabels?.[field]}
              alternatives={availableColumns.map(({ url }) => url)}
              titleFor={titleFor}
              sampleFor={columnSample}
              onApply={(next, label) =>
                setParts(
                  {
                    columns: columns.map((other) =>
                      other === field ? next : other,
                    ),
                  },
                  { field: next, label },
                )
              }
            />
          )}
          onEntityDbChange={() => {
            void refresh().catch(() => {});
          }}
          results={results}
          maximum={summary === "mixed" ? undefined : summary?.maximum}
          onColumnsChange={
            editing ? (items) => setParts({ columns: items }) : undefined
          }
          fromType={fromType}
        />
        {paginationError && (
          <Banner tone="error">
            <Banner.Description>
              Could not load more results. Try again.
            </Banner.Description>
          </Banner>
        )}
        {cursor && (
          <Button
            size="sm"
            variant="subtle"
            tone="neutral"
            disabled={loading}
            onClick={() => {
              setPaginationError(false);
              void fetchMore({
                variables: { request: { ...request, cursor } },
                updateQuery: (previous, { fetchMoreResult }) => ({
                  queryEntities: {
                    ...fetchMoreResult.queryEntities,
                    entities: [
                      ...previous.queryEntities.entities,
                      ...fetchMoreResult.queryEntities.entities,
                    ],
                    closedMultiEntityTypes: mergeDeep(
                      previous.queryEntities.closedMultiEntityTypes ?? {},
                      fetchMoreResult.queryEntities.closedMultiEntityTypes ??
                        {},
                    ),
                  },
                }),
              }).catch(() => setPaginationError(true));
            }}
          >
            Load more
            {metrics.some((item) => item.operation !== "count")
              ? " to calculate totals"
              : ""}
          </Button>
        )}
      </div>
    </div>
  );
};
