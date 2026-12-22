import { useQuery } from "@apollo/client";
import { mergeDeep } from "@apollo/client/utilities";
import {
  faChartColumn,
  faHashtag,
  faCalculator,
} from "@fortawesome/free-solid-svg-icons";
import { Alert, Box, CircularProgress, Stack, Typography } from "@mui/material";
import { useMemo, useState } from "react";

import { FontAwesomeIcon } from "@hashintel/design-system";
import {
  deserializeQueryEntitiesResponse,
  getClosedMultiEntityTypeFromMap,
} from "@local/hash-graph-sdk/entity";
import { generateEntityLabel } from "@local/hash-isomorphic-utils/generate-entity-label";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";

import { queryEntitiesQuery } from "../../../graphql/queries/knowledge/entity.queries";
import { useLatestEntityTypesOptional } from "../../../shared/entity-types-context/hooks";
import { usePropertyTypes } from "../../../shared/property-types-context";
import { Button } from "../../../shared/ui";
import { lookupFilter, summarizeValues } from "./lookup";
import { displayValue } from "./view-dashboard/display-value";
import { ResultTable } from "./view-dashboard/result-table";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
} from "../../../graphql/api-types.gen";
import type { Lookup, View } from "./model";
import type { BaseUrl, EntityId } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";
import type { ReactNode } from "react";

const Stat = ({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon?: ReactNode;
}) => (
  <Stack
    spacing={1}
    sx={{ minWidth: 0, py: 2.5, px: 3, bgcolor: "common.white" }}
  >
    <Stack
      direction="row"
      alignItems="center"
      spacing={1}
      sx={{ color: "gray.70", fontSize: 14 }}
    >
      {icon}
      <Typography variant="smallTextLabels" sx={{ overflowWrap: "anywhere" }}>
        {label}
      </Typography>
    </Stack>
    <Typography
      sx={{
        fontSize: value.length > 24 ? 16 : 26,
        lineHeight: 1.3,
        fontWeight: 600,
        color: "gray.90",
        overflowWrap: "anywhere",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {value}
    </Typography>
  </Stack>
);

const Stats = ({ children }: { children: ReactNode }) => (
  <Box
    sx={{
      display: "grid",
      gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))",
      gap: "1px",
      bgcolor: "gray.20",
      border: 1,
      borderColor: "gray.20",
      borderRadius: 2,
      overflow: "hidden",
    }}
  >
    {children}
  </Box>
);

const LookupResults = ({
  lookup,
  entityId,
  fromType,
  titleFor,
}: {
  lookup: Lookup;
  entityId?: EntityId;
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
  const request: QueryEntitiesQueryVariables["request"] = {
    filter: lookupFilter(lookup, entityId),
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
    fetchPolicy: "cache-and-network",
    notifyOnNetworkStatusChange: true,
    variables: { request },
  });
  const results = useMemo(() => {
    if (!data) {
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
  }, [data]);
  const cursor = data?.queryEntities.cursor;
  const { metric } = lookup;
  const aggregate =
    metric && !cursor
      ? summarizeValues(
          results.map(({ item }) => {
            const metadata = item.propertyMetadata([metric])?.metadata;
            return {
              value: item.properties[metric],
              dataTypeId:
                metadata && "dataTypeId" in metadata
                  ? metadata.dataTypeId
                  : undefined,
            };
          }),
        )
      : null;
  const summary = aggregate === "mixed" ? null : aggregate;
  const metricTitle = metric ? titleFor(metric) : "";
  const title = type?.titlePlural ?? type?.title ?? "Results";
  const columns =
    metric && !lookup.columns.includes(metric)
      ? [...lookup.columns, metric]
      : lookup.columns;
  if (error) {
    return (
      <Alert
        severity="error"
        action={
          <Button
            size="small"
            variant="tertiary"
            onClick={() => {
              void refetch().catch(() => {});
            }}
          >
            Retry
          </Button>
        }
      >
        Could not load results for this view.
      </Alert>
    );
  }
  if (loading && !data) {
    return <CircularProgress size={24} aria-label="Loading results" />;
  }
  return (
    <Stack gap={2.5}>
      <Stats>
        <Stat
          label={cursor ? "Rows loaded" : title}
          value={displayValue(results.length)}
          icon={<FontAwesomeIcon icon={faHashtag} sx={{ fill: "blue.60" }} />}
        />
        {metric && !cursor && aggregate !== "mixed" && (
          <>
            <Stat
              label={`Total · ${metricTitle}`}
              value={displayValue(summary?.sum)}
              icon={
                <FontAwesomeIcon
                  icon={faChartColumn}
                  sx={{ fill: "blue.60" }}
                />
              }
            />
            <Stat
              label={`Average · ${metricTitle}`}
              value={displayValue(summary?.average)}
              icon={
                <FontAwesomeIcon icon={faCalculator} sx={{ fill: "blue.60" }} />
              }
            />
          </>
        )}
      </Stats>
      {aggregate === "mixed" && (
        <Alert severity="info">
          {metricTitle} uses different data types. Totals and averages are
          unavailable.
        </Alert>
      )}
      <Stack gap={1.5}>
        <Stack
          direction="row"
          alignItems="baseline"
          justifyContent="space-between"
          flexWrap="wrap"
          gap={1}
        >
          <Typography variant="h5">{title}</Typography>
          <Typography variant="smallTextLabels" sx={{ color: "gray.60" }}>
            {lookup.direction === "instances"
              ? "All visible entities"
              : lookup.direction === "outgoing"
                ? "Linked from this entity"
                : "Linking to this entity"}
            {summary && summary.count < results.length
              ? ` · ${summary.count} numeric values`
              : ""}
          </Typography>
        </Stack>
        <ResultTable
          title={title}
          columns={columns}
          metric={metric}
          titleFor={titleFor}
          results={results}
          maximum={summary?.maximum}
          fromType={fromType}
        />
        {paginationError && (
          <Alert severity="error">
            Could not load more results. Try again.
          </Alert>
        )}
        {cursor && (
          <Button
            size="small"
            variant="tertiary"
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
            Load more{metric ? " to calculate totals" : ""}
          </Button>
        )}
      </Stack>
    </Stack>
  );
};

export const ViewDashboard = ({
  view,
  entity,
}: {
  view: View;
  entity?: HashEntity;
}) => {
  const { propertyTypes } = usePropertyTypes({
    latestOnly: true,
    includeArchived: true,
  });
  const titles = useMemo(
    () =>
      new Map(
        Object.values(propertyTypes ?? {}).map(({ schema, metadata }) => [
          metadata.recordId.baseUrl,
          schema.title,
        ]),
      ),
    [propertyTypes],
  );
  const titleFor = (field: BaseUrl) =>
    titles.get(field) ??
    field.split("/").at(-2)?.replaceAll("-", " ") ??
    "Property";
  const { layout } = view;
  return (
    <Stack gap={3}>
      {entity && layout.fields.length > 0 && (
        <Stats>
          {layout.fields.map((field) => (
            <Stat
              key={field}
              label={titleFor(field)}
              value={displayValue(entity.properties[field])}
            />
          ))}
        </Stats>
      )}
      {layout.lookup && (
        <LookupResults
          key={`${entity?.entityId}-${layout.lookup.typeBaseUrl}-${layout.lookup.direction}`}
          lookup={layout.lookup}
          entityId={entity?.entityId}
          fromType={
            view.kind === "type"
              ? view.type.metadata.recordId.baseUrl
              : undefined
          }
          titleFor={titleFor}
        />
      )}
    </Stack>
  );
};
