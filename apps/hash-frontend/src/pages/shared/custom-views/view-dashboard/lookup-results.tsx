import { useState } from "react";

import { Banner, Button, LoadingSpinner } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { useLatestEntityTypesOptional } from "../../../../shared/entity-types-context/hooks";
import {
  checkedFilters,
  hasIncompleteFilters,
  isMatchValue,
  summarizeValues,
} from "../lookup";
import {
  lookupParts,
  metricKey,
  updateLabels,
  updateSchedules,
} from "../model";
import { stack, row, heading, hint, surface } from "../styles";
import { AddItems } from "./add-items";
import { displayValue } from "./display-value";
import { EditItem } from "./edit-item";
import { LookupFilters } from "./lookup-filters";
import { MetricBuilder } from "./metric-builder";
import { MetricValue } from "./metric-value";
import { metricTitle, scores, modeFor } from "./metrics";
import { PanelGrid } from "./panel-grid";
import { ResultTable } from "./result-table";
import { Stats } from "./stats";
import { TableControls } from "./table-controls";
import { useLookupPage } from "./use-lookup-page";
import { useScheduleStatus } from "./use-schedule-status";

import type { Editing } from "../editing-dashboard";
import type { Lookup, Metric, Schedule } from "../model";
import type { MetricMode, MetricContext } from "./metrics";
import type { Panel } from "./panel-grid";
import type { BaseUrl, EntityId } from "@blockprotocol/type-system";

const LoadMore = ({
  page,
  label,
}: {
  page: ReturnType<typeof useLookupPage>;
  label: string;
}) => (
  <Button
    size="sm"
    variant="subtle"
    tone="neutral"
    disabled={page.loading}
    onClick={page.loadMore}
  >
    {page.loading
      ? "Loading…"
      : page.results.length
        ? label
        : "Continue search"}
  </Button>
);

export const LookupResults = ({
  lookup,
  editing,
  entityId,
  sourceValue,
  fromType,
  titleFor,
  isDate,
}: {
  lookup: Lookup;
  editing?: Editing;
  entityId?: EntityId;
  sourceValue?: unknown;
  fromType?: BaseUrl;
  titleFor: (field: BaseUrl) => string;
  isDate: (field: BaseUrl) => boolean;
}) => {
  const [builder, setBuilder] = useState<{ mode: MetricMode; key?: string }>();
  const { latestEntityTypes } = useLatestEntityTypesOptional({
    includeArchived: true,
  });
  const type = latestEntityTypes?.find(
    ({ metadata }) => metadata.recordId.baseUrl === lookup.typeBaseUrl,
  )?.schema;
  const noSample = lookup.direction !== "instances" && !entityId;
  const { metrics, columns } = lookupParts(lookup);
  const showTable = lookup.showTable !== false;
  const separateTable = showTable && !!lookup.table?.filters?.length;
  const shared = { ...lookup, table: undefined };
  const incomplete = hasIncompleteFilters(shared);
  const incompleteTable = separateTable && hasIncompleteFilters(lookup);
  const { comparison } = lookup;
  const missingValue =
    lookup.direction === "matching" && !isMatchValue(sourceValue);
  const skip = noSample || incomplete || missingValue;
  // Reuse the view's page unless table filters require an independent cursor.
  const needsRows =
    !!builder ||
    (showTable && !separateTable) ||
    metrics.some(({ operation }) => operation !== "count");
  const needsCount =
    !!builder || metrics.some(({ operation }) => operation === "count");
  const viewPage = useLookupPage(
    shared,
    entityId,
    sourceValue,
    skip || (!needsRows && !needsCount),
    needsCount ? (needsRows ? "withRows" : "only") : undefined,
  );
  const filteredPage = useLookupPage(
    lookup,
    entityId,
    sourceValue,
    skip || !separateTable || incompleteTable,
  );
  const tablePage = separateTable ? filteredPage : viewPage;
  const schedule = useScheduleStatus(
    tablePage.results.map(({ item }) => item),
    showTable ? lookup.columnSchedules : undefined,
  );
  const { data, results, hasMore, loading, error } = viewPage;
  const refresh = () => {
    viewPage.refresh();
    if (separateTable) {
      filteredPage.refresh();
    }
  };
  const title = type?.titlePlural ?? type?.title ?? "Results";
  const setParts = (
    parts: Partial<Lookup>,
    columnEdit?: { field: BaseUrl; label?: string; schedule?: Schedule },
  ) => {
    if (!editing) {
      return;
    }
    const { editor } = editing;
    editor.updateLayout({
      ...editor.current.layout,
      lookup: {
        ...lookup,
        metrics,
        columns,
        ...parts,
        columnLabels: updateLabels(
          parts.columns ?? columns,
          lookup.columnLabels,
          columnEdit,
        ),
        columnSchedules: updateSchedules(
          parts.columns ?? columns,
          lookup.columnSchedules,
          columnEdit,
        ),
      },
    });
  };
  const availableColumns =
    editing?.columns.filter((field) => !columns.includes(field.url)) ?? [];
  const columnSample = (field: BaseUrl) =>
    displayValue(tablePage.results[0]?.item.properties[field], field);
  const highlighted = metrics.find(
    (item) => "property" in item && columns.includes(item.property),
  );
  const metric =
    highlighted && "property" in highlighted ? highlighted.property : undefined;
  const summary =
    metric && !tablePage.hasMore
      ? summarizeValues(scores(tablePage.results, metric))
      : null;
  const context: MetricContext = {
    results,
    total: data?.total,
    connections: viewPage.connections,
    title,
    singular: type?.title ?? "entity",
    titleFor,
    linkTitle: (url) =>
      latestEntityTypes?.find(
        (candidate) => candidate.metadata.recordId.baseUrl === url,
      )?.schema.title ?? titleFor(url),
    hasMore,
    unavailable: noSample || missingValue,
    editing: !!editing,
    fromType,
    refresh,
  };
  const describeScope = () => {
    if (lookup.through) {
      const { typeBaseUrl } = lookup.through;
      const middle = latestEntityTypes?.find(
        ({ metadata }) => metadata.recordId.baseUrl === typeBaseUrl,
      )?.schema;
      return `Linked through ${middle?.titlePlural ?? middle?.title ?? "another entity"}`;
    }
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
        {!checkedFilters(shared).success
          ? "This query is too large. Shorten the filter values or select fewer options."
          : "Complete or remove each filter to preview and save this view."}
      </p>
    );
  }
  if (error && !data) {
    return (
      <Banner tone="error" role="alert">
        <Banner.Description>
          Could not load results for this view.
        </Banner.Description>
        <Banner.Actions>
          <Button size="sm" tone="neutral" variant="subtle" onClick={refresh}>
            Retry
          </Button>
        </Banner.Actions>
      </Banner>
    );
  }
  if (loading && !data) {
    return (
      <span role="status" aria-label="Loading results">
        <LoadingSpinner />
      </span>
    );
  }
  const columnTitle = (field: BaseUrl) =>
    lookup.columnLabels?.[field] ?? titleFor(field);
  const table = (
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
      <LookupFilters
        table
        lookup={lookup}
        options={editing?.filterable}
        onChange={(next) => setParts({ table: next.table })}
      >
        <TableControls
          settings={lookup.table}
          editing={editing}
          titleFor={columnTitle}
          onChange={(settings) => setParts({ table: settings })}
        />
      </LookupFilters>
      {tablePage.hasMore && (lookup.table?.sort || lookup.table?.groupBy) && (
        <p className={hint}>
          Sorting and grouping apply to the rows loaded so far.
        </p>
      )}
      {incompleteTable ? (
        <p role="status" className={hint}>
          {checkedFilters(lookup).success
            ? "Complete or remove each table filter to preview and save this view."
            : "Shorten filter values or remove some filters from the table or view."}
        </p>
      ) : tablePage.loading && !tablePage.data ? (
        <span role="status" aria-label="Loading table">
          <LoadingSpinner />
        </span>
      ) : tablePage.error && !tablePage.data ? (
        <Banner tone="error" role="alert">
          <Banner.Description>Could not load this table.</Banner.Description>
          <Banner.Actions>
            <Button
              size="sm"
              tone="neutral"
              variant="subtle"
              onClick={tablePage.refresh}
            >
              Retry
            </Button>
          </Banner.Actions>
        </Banner>
      ) : (
        <ResultTable
          settings={lookup.table}
          title={title}
          hasMore={tablePage.hasMore}
          columns={columns}
          metric={metric}
          titleFor={columnTitle}
          renderColumnEditor={(field) => (
            <EditItem
              kind="column"
              item={field}
              label={lookup.columnLabels?.[field]}
              schedule={lookup.columnSchedules?.[field]}
              scheduleOptions={(editing?.columns ?? [])
                .filter(({ url }) => isDate(url))
                .map(({ url, title: text }) => ({
                  schedule: { property: url },
                  text,
                }))}
              isDate={isDate}
              alternatives={availableColumns.map(({ url }) => url)}
              titleFor={titleFor}
              sampleFor={columnSample}
              onApply={(next, options) =>
                setParts(
                  {
                    columns: columns.map((other) =>
                      other === field ? next : other,
                    ),
                  },
                  { field: next, ...options },
                )
              }
            />
          )}
          statusFor={schedule.statusFor}
          onEntityDbChange={refresh}
          results={tablePage.results}
          maximum={summary === "mixed" ? undefined : summary?.maximum}
          onColumnsChange={
            editing ? (items) => setParts({ columns: items }) : undefined
          }
          fromType={fromType}
        />
      )}
      {schedule.error && (
        <p className={hint} role="status">
          Could not compare these dates with their schedule.
        </p>
      )}
      {separateTable && tablePage.hasMore && (
        <>
          {tablePage.error && (
            <p className={hint} role="alert">
              Could not load more rows. Try again.
            </p>
          )}
          <LoadMore page={tablePage} label="Load more rows" />
        </>
      )}
    </div>
  );
  const withoutPanel = (key: string) =>
    lookup.grid?.filter(({ i }) => i !== key);
  const panels: Panel[] = metrics.map((item) => {
    const id = metricKey(item);
    return {
      id,
      title: item.label ?? metricTitle(item, context),
      content: <MetricValue metric={item} context={context} />,
      edit: () => setBuilder({ key: id, mode: modeFor(item) }),
      remove: () =>
        setParts({
          metrics: metrics.filter((other) => other !== item),
          grid: withoutPanel(id),
        }),
    };
  });
  const initial = metrics.find((item) => metricKey(item) === builder?.key);
  const apply = (item: Metric) => {
    setParts({
      metrics: initial
        ? metrics.map((other) => (other === initial ? item : other))
        : [...metrics, item],
      grid: lookup.grid?.map((position) =>
        position.i === builder?.key
          ? { ...position, i: metricKey(item) }
          : position,
      ),
    });
    setBuilder(undefined);
  };
  const blank = !metrics.length && !showTable;
  const numeric = editing?.columns.find((field) => field.numeric);
  const full = metrics.length >= 6;
  const choices = [
    {
      label: "Summary",
      icon: "chartBar",
      detail: numeric
        ? `Count ${title.toLowerCase()} or show a total or average for ${numeric.title}.`
        : "Count the entities that match your filters.",
      show: true,
      disabled: full,
      add: () => setBuilder({ mode: "summary" }),
    },
    {
      label: "Highest or lowest",
      icon: "arrowUp",
      detail: `Find the ${context.singular} with the highest or lowest ${numeric?.title}.`,
      show: !!numeric,
      disabled: full,
      add: () => setBuilder({ mode: "rank" }),
    },
    {
      label: "By link count",
      icon: "arrowRight",
      detail:
        "Find the entity with the most or fewest connections of a particular kind.",
      show: true,
      disabled: full,
      add: () => setBuilder({ mode: "connections" }),
    },
    {
      label: "Table",
      icon: "plus",
      detail:
        "Compare results side by side. Choose and rename the columns you need.",
      show: !showTable,
      disabled: false,
      add: () =>
        setParts({
          showTable: true,
          columns: columns.length
            ? columns
            : (editing?.columns ?? [])
                .filter(({ title: label }) => label !== "Name")
                .slice(0, 3)
                .map(({ url }) => url),
        }),
    },
  ] as const;
  return (
    <div className={stack}>
      {missingValue && comparison?.source && (
        <p className={hint} role="status">
          Choose an example with a value for {titleFor(comparison.source)} to
          preview this lookup.
        </p>
      )}

      {editing &&
        (builder && (!builder.key || initial) ? (
          <MetricBuilder
            key={builder.key ?? builder.mode}
            initial={initial}
            mode={builder.mode}
            editing={editing}
            metrics={metrics}
            context={context}
            onApply={apply}
            onCancel={() => setBuilder(undefined)}
          />
        ) : (
          <div className={stack}>
            <div className={row}>
              <h3 className={heading}>
                {blank ? "Start from scratch" : "Layout"}
              </h3>
              {lookup.grid?.length ? (
                <Button
                  size="sm"
                  tone="neutral"
                  variant="ghost"
                  onClick={() => setParts({ grid: undefined })}
                >
                  Reset layout
                </Button>
              ) : null}
              {!blank && (
                <span className={hint}>
                  Drag the handle to move a panel or its bottom-right corner to
                  resize.
                </span>
              )}
            </div>
            <div
              className={
                blank
                  ? css({
                      display: "grid",
                      gap: "3",
                      gridTemplateColumns:
                        "[repeat(auto-fit,minmax(min(100%,210px),1fr))]",
                    })
                  : row
              }
            >
              {choices
                .filter((choice) => choice.show)
                .map((choice) => (
                  <div
                    key={choice.label}
                    className={
                      blank
                        ? cx(
                            surface,
                            stack,
                            css({ p: "4", alignItems: "flex-start", gap: "2" }),
                          )
                        : undefined
                    }
                  >
                    <Button
                      size="sm"
                      variant="subtle"
                      tone="brand"
                      iconName={choice.icon}
                      disabled={choice.disabled}
                      onClick={choice.add}
                    >
                      {choice.label}
                    </Button>
                    {blank && <p className={hint}>{choice.detail}</p>}
                  </div>
                ))}
            </div>
          </div>
        ))}
      {hasMore && metrics.some((item) => item.operation !== "count") && (
        <p className={hint}>
          Load all rows to calculate totals, averages and rankings.
        </p>
      )}
      {editing || lookup.grid?.length ? (
        !blank && (
          <PanelGrid
            panels={
              showTable
                ? [
                    ...panels,
                    {
                      id: "table",
                      title: "table",
                      content: table,
                      remove: () =>
                        setParts({
                          showTable: false,
                          table: undefined,
                          grid: withoutPanel("table"),
                        }),
                    },
                  ]
                : panels
            }
            grid={lookup.grid}
            onChange={editing ? (grid) => setParts({ grid }) : undefined}
          />
        )
      ) : (
        <>
          {!!metrics.length && (
            <Stats>
              {panels.map((panel) => (
                <div key={panel.id} className={css({ bg: "bgSolid.min" })}>
                  {panel.content}
                </div>
              ))}
            </Stats>
          )}
          {showTable && table}
        </>
      )}
      {error && (
        <Banner tone="error">
          <Banner.Description>
            Could not load more results. Try again.
          </Banner.Description>
        </Banner>
      )}
      {hasMore && (
        <LoadMore
          page={viewPage}
          label={separateTable ? "Load more for metrics" : "Load more"}
        />
      )}
    </div>
  );
};
