import { Box, Stack, Typography, useTheme } from "@mui/material";
import { useRouter } from "next/router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { atLeastOne } from "@blockprotocol/type-system";
import { typedEntries } from "@local/advanced-types/typed-entries";
import { getClosedMultiEntityTypeFromMap } from "@local/hash-graph-sdk/entity";
import {
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { useEntityTypesContextRequired } from "../../shared/entity-types-context/hooks/use-entity-types-context-required";
import { HEADER_HEIGHT } from "../../shared/layout/layout-with-header/page-header";
import { tableContentSx } from "../../shared/table-content";
import { BulkActionsDropdown } from "../../shared/table-header/bulk-actions-dropdown";
import { ExportToCsvButton } from "../../shared/table-header/export-to-csv-button";
import { Button } from "../../shared/ui";
import { EntitiesTable } from "./entities-visualizer/entities-table";
import { GridView } from "./entities-visualizer/grid-view";
import { FilterRibbon } from "./entities-visualizer/header";
import { NetworkGraphView } from "./entities-visualizer/network-graph-view";
import { buildEntitiesFilter } from "./entities-visualizer/shared/build-filter";
import { displaysFilesOnly } from "./entities-visualizer/shared/displays-files-only";
import {
  createDefaultFilterState,
  updateEntityFilters,
} from "./entities-visualizer/shared/filter-state";
import {
  type SummarySource,
  useAvailableTypes,
} from "./entities-visualizer/shared/use-available-types";
import { useEntitiesTableQuery } from "./entities-visualizer/use-entities-table-query";
import { useEntitiesVisualizerData } from "./entities-visualizer/use-entities-visualizer-data";
import {
  defaultPillSx,
  SearchPill,
  useInternalWebs,
  VisualizerHeader,
  visualizerHeaderHeight,
} from "./filter-bar";
import { ListLoadingSpinner, ListTableSkeleton } from "./list-loading";
import {
  encodeEntityFilters,
  readEntityFilters,
  readListQuery,
} from "./list-query";
import { QueryCount } from "./query-count";
import { useSlideStack } from "./slide-stack";
import { TableHeaderToggle } from "./table-header-toggle";
import { TableSortMenu, TableViewMenu } from "./table-view-menu";
import { TOP_CONTEXT_BAR_HEIGHT } from "./top-context-bar";
import { useListQuery } from "./use-list-query";
import { useTableColumns, useTableView, withTableView } from "./use-table-view";

import type { ColumnSort } from "../../components/grid/utils/sorting";
import type { ArchivableEntity } from "../../shared/is-archived";
import type { GenerateCsvFileFunction } from "../../shared/table-header/export-to-csv-button";
import type {
  EntitiesTableRow,
  SortableEntitiesTableColumnKey,
} from "./entities-visualizer/entities-table-data";
import type { EntitiesFilterState } from "./entities-visualizer/shared/filter-state";
import type { TypeColorOverrides } from "./entities-visualizer/shared/type-colors";
import type { ScopedEntityTableSummary } from "./entities-visualizer/use-entities-table-query";
import type { EntityEditorProps } from "./entity/entity-editor";
import type { ListHeaderProps } from "./list-page";
import type { VisualizerView } from "./visualizer-views";
import type {
  BaseUrl,
  ClosedMultiEntityType,
  EntityId,
  PropertyObject,
  VersionedUrl,
} from "@blockprotocol/type-system";
import type { SizedGridColumn } from "@glideapps/glide-data-grid";
import type { Sorter } from "@hashintel/ds-components";
import type {
  EntityQueryCursor,
  EntityQuerySortingPath,
  EntityQuerySortingRecord,
  EntityQuerySortingToken,
  EntityTableSorting,
  NullOrdering,
  Ordering,
} from "@local/hash-graph-client";
import type { Dispatch, FunctionComponent, SetStateAction } from "react";

// Stable empty sets so a non-graph view passes the same "nothing hidden"
// references every render.
const EMPTY_TYPE_ID_SET: ReadonlySet<VersionedUrl> = new Set();
const EMPTY_BASE_URL_SET: ReadonlySet<BaseUrl> = new Set();

/**
 * Property columns are deliberately omitted: sorting by a property compiles
 * to an unindexed ORDER BY on the JSONB properties column in the graph.
 * Property sorting can be re-enabled once properties are indexed.
 */
const entitySorters: ReadonlyArray<Sorter<SortableEntitiesTableColumnKey>> = [
  { name: "Entity", sortKey: "entityLabel" },
  { name: "Last Edited", sortKey: "lastEdited", sortIcon: "generic" },
  { name: "Created", sortKey: "created", sortIcon: "generic" },
  { name: "Entity Type", sortKey: "entityTypes" },
  { name: "Archived", sortKey: "archived", sortIcon: "generic" },
];

const entityViewFromQuery = (query: URLSearchParams): VisualizerView => {
  switch (query.get("view")) {
    case "graph":
      return "NetworkGraph";
    case "grid":
      return "Grid";
    default:
      return "Table";
  }
};

const defaultEntitySort: ColumnSort<SortableEntitiesTableColumnKey> = {
  columnKey: "entityLabel",
  direction: "asc",
};

const tableSortKeyByColumnKey = {
  entityLabel: "label",
  lastEdited: "editionCreatedAtDecisionTime",
  created: "createdAtDecisionTime",
  entityTypes: "typeTitle",
  archived: "archived",
} as const satisfies Record<
  SortableEntitiesTableColumnKey,
  EntityTableSorting["key"]
>;

const generateGraphSort = (
  columnKey: SortableEntitiesTableColumnKey,
  direction: "asc" | "desc",
): EntityQuerySortingRecord => {
  const nulls: NullOrdering = direction === "asc" ? "last" : "first";
  const ordering: Ordering = direction === "asc" ? "ascending" : "descending";

  let path: EntityQuerySortingPath;

  switch (columnKey) {
    case "entityLabel":
      path = ["label" satisfies EntityQuerySortingToken];
      break;
    case "lastEdited":
      path = [
        "editionCreatedAtTransactionTime" satisfies EntityQuerySortingToken,
      ];
      break;
    case "created":
      path = ["createdAtTransactionTime" satisfies EntityQuerySortingToken];
      break;
    case "entityTypes":
      path = ["typeTitle" satisfies EntityQuerySortingToken];
      break;
    case "archived":
      path = ["archived" satisfies EntityQuerySortingToken];
      break;
    default:
      throw new Error(
        `Unexpected sorting column key: ${columnKey satisfies never}`,
      );
  }

  return {
    path,
    nulls,
    ordering,
  };
};

export const EntitiesVisualizer: FunctionComponent<{
  listHeader?: ListHeaderProps;
  /**
   * Limit the entities displayed to only those matching any version of this type
   */
  entityTypeBaseUrl?: BaseUrl;
  /**
   * Limit the entities displayed to only those matching this exact type version
   */
  entityTypeId?: VersionedUrl;
  /**
   * Limit the entities displayed to only those matching any of these exact
   * type versions. Takes precedence over `entityTypeId`.
   */
  entityTypeIds?: [VersionedUrl, ...VersionedUrl[]];
  /**
   * Whether every entity displayed is a page (a block page or a dashboard), so
   * that clicking a row opens the page itself rather than its entity.
   */
  isViewingPages?: boolean;
  /**
   * Hide specific columns from the table
   */
  hideColumns?: (keyof EntitiesTableRow)[];
}> = ({
  entityTypeBaseUrl,
  entityTypeId,
  entityTypeIds: providedEntityTypeIds,
  listHeader,
  isViewingPages = false,
  hideColumns,
}) => {
  const fullWidth = !!listHeader;
  const theme = useTheme();
  const requestedEntityTypeIds = useMemo(
    () => providedEntityTypeIds ?? (entityTypeId ? [entityTypeId] : undefined),
    [providedEntityTypeIds, entityTypeId],
  );

  const { isSpecialEntityTypeLookup } = useEntityTypesContextRequired();

  const internalWebs = useInternalWebs();
  const router = useRouter();
  const incoming = useMemo(
    () => readListQuery(fullWidth ? router.asPath : "/"),
    [fullWidth, router.asPath],
  );
  const webIds = internalWebs.map(({ webId }) => webId);

  const [{ filterState, pruneAfterScopeChange }, _setFilterState] = useState(
    () => ({
      filterState: fullWidth
        ? readEntityFilters(incoming, webIds)
        : createDefaultFilterState(webIds),
      pruneAfterScopeChange: false,
    }),
  );

  // The table query owns its own cursor: it drops it when the request changes,
  // so only the subgraph path needs one here.
  const [subgraphCursor, setSubgraphCursor] = useState<EntityQueryCursor>();

  const resetCursors = useCallback(() => {
    setSubgraphCursor(undefined);
  }, []);
  const [activeConversionsWithoutTitle, _setActiveConversions] = useState<{
    [columnBaseUrl: BaseUrl]: VersionedUrl;
  } | null>(null);

  const setActiveConversions = useCallback<
    Dispatch<
      SetStateAction<{
        [columnBaseUrl: BaseUrl]: VersionedUrl;
      } | null>
    >
  >(
    (newConversionsOrUpdater) => {
      _setActiveConversions(newConversionsOrUpdater);
      resetCursors();
    },
    [resetCursors],
  );

  const setFilterState = useCallback(
    (
      newFilterStateOrUpdater:
        | EntitiesFilterState
        | ((prev: EntitiesFilterState) => EntitiesFilterState),
    ) => {
      _setFilterState((prev) =>
        updateEntityFilters(prev, newFilterStateOrUpdater),
      );
      resetCursors();
    },
    [resetCursors],
  );

  const isFiltered = useMemo(
    () =>
      filterState.web.includeOtherWebs ||
      filterState.web.selectedInternalWebIds.size !== internalWebs.length ||
      internalWebs.some(
        ({ webId }) => !filterState.web.selectedInternalWebIds.has(webId),
      ) ||
      filterState.type.selectedTypeIds !== null ||
      filterState.includeArchived ||
      filterState.propertyFilters.length > 0,
    [filterState, internalWebs],
  );

  const [typeColorOverrides, setTypeColorOverrides] =
    useState<TypeColorOverrides>(() => new Map());

  const setTypeColor = useCallback((typeId: VersionedUrl, color: string) => {
    setTypeColorOverrides((prev) => {
      const next = new Map(prev);
      next.set(typeId, color);
      return next;
    });
  }, []);

  const [view, _setView] = useState<VisualizerView>(() =>
    entityViewFromQuery(incoming),
  );
  const [explicitTable, setExplicitTable] = useState(
    () => incoming.get("view") === "table",
  );

  const [showTableSearch, setShowTableSearch] = useState(false);
  const [showGridSearch, setShowGridSearch] = useState(false);
  const [showGraphSearch, setShowGraphSearch] = useState(false);

  // The search popups are per-view, so leaving a view closes them.
  const setView = useCallback(
    (newView: VisualizerView) => {
      _setView(newView);
      resetCursors();
      setShowTableSearch(false);
      setShowGridSearch(false);
      setShowGraphSearch(false);
    },
    [resetCursors],
  );

  // The latest view, for the files-only auto-view effect to read without taking
  // `view` as a dependency (which would fight a manual view selection).
  const viewRef = useRef(view);
  viewRef.current = view;

  const tableView = useTableView({
    list: fullWidth ? "entities" : undefined,
    initialQuery: incoming,
    sorters: entitySorters,
    defaultSort: defaultEntitySort,
    onSortChange: resetCursors,
  });
  const { sort, setSort } = tableView;

  const graphSort = useMemo(
    () => generateGraphSort(sort.columnKey, sort.direction),
    [sort],
  );

  const tableSort = useMemo<EntityTableSorting>(
    () => ({
      key: tableSortKeyByColumnKey[sort.columnKey],
      ordering: sort.direction === "asc" ? "ascending" : "descending",
    }),
    [sort],
  );

  const isTypePinned = !!entityTypeBaseUrl || !!requestedEntityTypeIds?.length;
  const usesTableEndpoint = view === "Table";

  /**
   * The table endpoint's first page carries the type summary. Mirroring it
   * into state lets `useAvailableTypes` (called before the table query, which
   * needs its resolved pins) derive the filter chips from it without a fetch
   * of its own.
   */
  const [tableSummary, setTableSummary] =
    useState<ScopedEntityTableSummary | null>(null);
  const [tableSummaryError, setTableSummaryError] = useState<Error>();

  /**
   * What a table summary describes. The endpoint spans its type maps over the
   * scope rather than the narrowed filter, so a type selection or a re-sort
   * leaves a summary still answering. Only the webs, archived entities and a
   * pinned type change what it covers: a pin lifts the system-type exclusions.
   *
   * Kept in step with the scope the table query sends.
   */
  const summaryScopeKey = useMemo(
    () =>
      JSON.stringify([
        filterState.web.includeOtherWebs,
        [...filterState.web.selectedInternalWebIds].toSorted(),
        filterState.includeArchived,
        isTypePinned,
      ]),
    [filterState.web, filterState.includeArchived, isTypePinned],
  );

  /**
   * The table's summary keeps answering for the other views once it has
   * arrived, rather than sending them to fetch one of their own. A view that
   * never saw the Table has none to reuse.
   */
  const summarySource = useMemo<SummarySource>(() => {
    if (isTypePinned) {
      return { mode: "fetch" };
    }

    const scopedSummary =
      tableSummary?.scopeKey === summaryScopeKey ? tableSummary.summary : null;

    return usesTableEndpoint || scopedSummary
      ? { mode: "external", summary: scopedSummary, error: tableSummaryError }
      : { mode: "fetch" };
  }, [
    usesTableEndpoint,
    isTypePinned,
    tableSummary,
    summaryScopeKey,
    tableSummaryError,
  ]);

  const {
    availableEntityTypes,
    pinnedEntityTypeIds,
    propertyFilterData,
    linkEntityTypeIds,
    linkOnlyPropertyBaseUrls,
    loading: availableTypesLoading,
    typeUniverse,
    typeUniverseError,
    refetchTypeUniverse,
  } = useAvailableTypes({
    filterState,
    internalWebs,
    entityTypeBaseUrl,
    entityTypeIds: requestedEntityTypeIds,
    summarySource,
  });

  const conversions = useMemo(
    () =>
      activeConversionsWithoutTitle
        ? typedEntries(activeConversionsWithoutTitle).map(
            ([columnBaseUrl, dataTypeId]) => ({
              path: [columnBaseUrl],
              dataTypeId,
            }),
          )
        : undefined,
    [activeConversionsWithoutTitle],
  );

  const tableQuery = useEntitiesTableQuery({
    conversions,
    enabled: usesTableEndpoint,
    filterState,
    hideArchivedColumn: !filterState.includeArchived,
    hideColumns,
    hasPinnedTypes: isTypePinned,
    internalWebs,
    limit: 500,
    resolvedPinnedEntityTypeIds: pinnedEntityTypeIds,
    sort: tableSort,
    summaryScopeKey,
  });

  useListQuery({
    router,
    incoming,
    desired: fullWidth
      ? withTableView(
          encodeEntityFilters(filterState, webIds),
          tableView,
          view === "NetworkGraph"
            ? "graph"
            : view === "Grid"
              ? "grid"
              : explicitTable
                ? "table"
                : undefined,
          tableQuery.canLoadMore ? undefined : tableQuery.tableData?.columns,
        )
      : undefined,
    onNavigate: (query) => {
      setFilterState(readEntityFilters(query, webIds));
      tableView.restore(query);
      setExplicitTable(query.get("view") === "table");
      setView(entityViewFromQuery(query));
    },
  });

  const entitiesData = useEntitiesVisualizerData({
    conversions,
    cursor: subgraphCursor,
    entityTypeBaseUrl,
    entityTypeIds: requestedEntityTypeIds,
    filterState,
    internalWebs,
    limit: 500,
    sort: graphSort,
    typeUniverse,
    typeUniverseError,
    view,
  });

  useEffect(() => {
    if (tableQuery.summary) {
      setTableSummary(tableQuery.summary);
    }
  }, [tableQuery.summary]);

  useEffect(() => {
    setTableSummaryError(tableQuery.error);
  }, [tableQuery.error]);

  const [dataLoading, setDataLoading] = useState(entitiesData.loading);
  const [visualizerData, setVisualizerData] = useState(entitiesData);

  const {
    cursor: nextCursor,
    definitions,
    entities,
    closedMultiEntityTypes: closedMultiEntityTypesRootMap,
    subgraph,
  } = visualizerData;

  /**
   * The types of the entities on display.
   *
   * Which read to take them from is deliberately not keyed on the active view:
   * the view switches on this answer, so a view-dependent source would feed
   * that switch its own output — a page of files switches to Grid, whose read
   * has no rows yet, which switches back.
   *
   * The table read keeps its rows while it is disabled, which is why they are
   * guarded on `dataIsStale`. The subgraph rows are the held previous result
   * and carry no such guard.
   */
  const closedMultiEntityTypes = useMemo(() => {
    const { typesRootMap, rowTypeIdLists } =
      tableQuery.tableData && !tableQuery.dataIsStale
        ? {
            typesRootMap: tableQuery.closedMultiEntityTypes,
            rowTypeIdLists: tableQuery.tableData.rows.map((row) =>
              row.entityTypes.map(
                (rowEntityType) => rowEntityType.entityTypeId,
              ),
            ),
          }
        : {
            typesRootMap: closedMultiEntityTypesRootMap,
            rowTypeIdLists:
              entities?.map((entity) => entity.metadata.entityTypeIds) ?? [],
          };

    if (!typesRootMap) {
      return [];
    }

    const relevantEntityTypesMap = new Map<string, ClosedMultiEntityType>();

    for (const rowTypeIds of rowTypeIdLists) {
      // The endpoint's rows carry a plain list, so an entity without types is
      // representable and has nothing to look up.
      const entityTypeIds = atLeastOne(rowTypeIds);

      if (!entityTypeIds) {
        continue;
      }

      const key = entityTypeIds.toSorted().join(",");

      if (!relevantEntityTypesMap.has(key)) {
        relevantEntityTypesMap.set(
          key,
          getClosedMultiEntityTypeFromMap(typesRootMap, entityTypeIds),
        );
      }
    }

    return Array.from(relevantEntityTypesMap.values());
  }, [
    tableQuery.closedMultiEntityTypes,
    tableQuery.tableData,
    tableQuery.dataIsStale,
    entities,
    closedMultiEntityTypesRootMap,
  ]);

  const activeConversions = useMemo(() => {
    const activeDefinitions = usesTableEndpoint
      ? tableQuery.definitions
      : definitions;

    // The definitions arrive with the rows, so a sequence reading its first
    // page again — after a retry or a bulk action — has none to resolve the
    // conversions' titles against yet. The conversions themselves ride in the
    // request regardless; only their column headers wait.
    if (!activeConversionsWithoutTitle || !activeDefinitions) {
      return null;
    }

    return Object.fromEntries(
      typedEntries(activeConversionsWithoutTitle).map(
        ([columnBaseUrl, dataTypeId]) => {
          const dataType = activeDefinitions.dataTypes[dataTypeId];

          if (!dataType) {
            throw new Error(
              `No data type found for column base URL: ${columnBaseUrl}`,
            );
          }

          return [
            columnBaseUrl,
            {
              dataTypeId,
              title: dataType.schema.title,
            },
          ];
        },
      ),
    );
  }, [
    activeConversionsWithoutTitle,
    usesTableEndpoint,
    tableQuery.definitions,
    definitions,
  ]);

  /**
   * The subgraph hook clears its data when a new request starts. Holding the
   * last loaded state here keeps the Grid and Graph views' previous results on
   * screen while the next ones load. The Table view does not need this — its
   * query hook accumulates pages itself.
   */
  useEffect(() => {
    setDataLoading(entitiesData.loading);

    // A standing-by query reports an empty result, which would overwrite the
    // held rows and cold-start the view they were held for.
    if (!entitiesData.loading && !entitiesData.skipped) {
      setVisualizerData(entitiesData);
    }
  }, [entitiesData]);

  // The graph filters and colours nodes (non-link entities); its edges (links)
  // aren't filterable. So in the graph view the filter bar hides link types and
  // link-only properties, and the graph query drops them — but this is display /
  // query only: `filterState` keeps them, so a link filter set in the table view
  // is still there when the user switches back.
  const isGraphView = view === "NetworkGraph";
  const hiddenTypeIds = isGraphView ? linkEntityTypeIds : EMPTY_TYPE_ID_SET;
  const hiddenPropertyBaseUrls = isGraphView
    ? linkOnlyPropertyBaseUrls
    : EMPTY_BASE_URL_SET;

  // The network graph reads the same filter the table does, serialized to the exact bytes the atlas
  // manifest is POSTed — those bytes seal the view into the graph's session (see `NetworkGraphView`).
  // Stable across renders for an unchanged filter so the session is not needlessly rebound. Link-type
  // selections and link-only property filters are dropped from the graph's query — its nodes are
  // non-link entities, so a link-type clause matches nothing and a link-only property clause would
  // empty the graph — while `filterState` keeps them for the table view.
  const graphFilter = useMemo(() => {
    const selectedTypeIds = filterState.type.selectedTypeIds
      ? new Set(
          [...filterState.type.selectedTypeIds].filter(
            (typeId) => !linkEntityTypeIds.has(typeId),
          ),
        )
      : null;
    const propertyFilters = filterState.propertyFilters.filter(
      (propertyFilter) => !linkOnlyPropertyBaseUrls.has(propertyFilter.baseUrl),
    );
    return JSON.stringify(
      buildEntitiesFilter({
        filterState: {
          ...filterState,
          type: { selectedTypeIds },
          propertyFilters,
        },
        internalWebIds: internalWebs.map(({ webId }) => webId),
        pinnedEntityTypeBaseUrl: entityTypeBaseUrl,
        pinnedEntityTypeIds: requestedEntityTypeIds,
      }),
    );
  }, [
    filterState,
    internalWebs,
    entityTypeBaseUrl,
    requestedEntityTypeIds,
    linkEntityTypeIds,
    linkOnlyPropertyBaseUrls,
  ]);

  // The graph colours nodes by their (non-link) entity type, so its palette omits
  // link types.
  const graphEntityTypes = useMemo(
    () =>
      availableEntityTypes.filter(
        (type) => !linkEntityTypeIds.has(type.entityTypeId),
      ),
    [availableEntityTypes, linkEntityTypeIds],
  );

  useEffect(() => {
    if (!pruneAfterScopeChange || availableTypesLoading || typeUniverseError) {
      return;
    }

    let nextSelectedTypeIds = filterState.type.selectedTypeIds;

    if (!isTypePinned && filterState.type.selectedTypeIds) {
      const availableEntityTypeIds = new Set(
        availableEntityTypes.map(
          ({ entityTypeId: availableEntityTypeId }) => availableEntityTypeId,
        ),
      );

      const retainedSelectedTypeIds = [
        ...filterState.type.selectedTypeIds,
      ].filter((selectedTypeId) => availableEntityTypeIds.has(selectedTypeId));

      if (
        retainedSelectedTypeIds.length !== filterState.type.selectedTypeIds.size
      ) {
        nextSelectedTypeIds =
          retainedSelectedTypeIds.length === 0
            ? null
            : new Set(retainedSelectedTypeIds);
      }
    }

    let nextPropertyFilters = filterState.propertyFilters;
    if (filterState.propertyFilters.length) {
      const filterablePropertyKindsByBaseUrl = new Map(
        propertyFilterData
          .filter((property) => property.filterable)
          .map((property) => [property.baseUrl, property.kind]),
      );

      nextPropertyFilters = filterState.propertyFilters.filter(
        ({ baseUrl, kind }) =>
          baseUrl === systemPropertyTypes.archived.propertyTypeBaseUrl ||
          filterablePropertyKindsByBaseUrl.get(baseUrl) === kind,
      );
    }

    const typeFilterChanged =
      nextSelectedTypeIds !== filterState.type.selectedTypeIds;
    const propertyFiltersChanged =
      nextPropertyFilters.length !== filterState.propertyFilters.length;

    _setFilterState((current) => {
      if (current.filterState !== filterState) {
        return current;
      }
      return {
        pruneAfterScopeChange: false,
        filterState:
          !typeFilterChanged && !propertyFiltersChanged
            ? filterState
            : {
                ...filterState,
                type: typeFilterChanged
                  ? { selectedTypeIds: nextSelectedTypeIds }
                  : filterState.type,
                propertyFilters: propertyFiltersChanged
                  ? nextPropertyFilters
                  : filterState.propertyFilters,
              },
      };
    });
    if (typeFilterChanged || propertyFiltersChanged) {
      resetCursors();
    }
  }, [
    availableEntityTypes,
    availableTypesLoading,
    filterState,
    isTypePinned,
    propertyFilterData,
    pruneAfterScopeChange,
    resetCursors,
    typeUniverseError,
  ]);

  const isDisplayingFilesOnly = useMemo(
    () =>
      displaysFilesOnly({
        closedMultiEntityTypes,
        entityTypeBaseUrl,
        entityTypeId,
        isSpecialEntityTypeLookup,
      }),
    [
      entityTypeBaseUrl,
      entityTypeId,
      closedMultiEntityTypes,
      isSpecialEntityTypeLookup,
    ],
  );

  const supportGridView = isDisplayingFilesOnly;
  const gridEligibilityKnown =
    closedMultiEntityTypes.length > 0 || (!dataLoading && !!subgraph);

  // Prefer the gallery Grid view for files-only content, and leave it again once
  // the content is no longer files-only (Grid is offered only then). An explicit
  // NetworkGraph selection is never overridden: the graph is a valid view for any
  // content, so a filter that narrows the result set — or empties it — must not
  // eject the user from it (it shows its own "no results" state instead).
  useEffect(() => {
    if (viewRef.current === "NetworkGraph" || explicitTable) {
      return;
    }
    if (isDisplayingFilesOnly && viewRef.current !== "Grid") {
      setView("Grid");
    } else if (
      !isDisplayingFilesOnly &&
      viewRef.current === "Grid" &&
      gridEligibilityKnown
    ) {
      setView("Table");
    }
  }, [isDisplayingFilesOnly, setView, explicitTable, gridEligibilityKnown]);

  const isViewingOnlyPages =
    isViewingPages ||
    entityTypeBaseUrl === systemEntityTypes.page.entityTypeBaseUrl ||
    entityTypeId === systemEntityTypes.page.entityTypeId;

  const { pushToSlideStack } = useSlideStack();

  const handleEntityClick = useCallback(
    (
      entityId: EntityId,
      options?: Pick<EntityEditorProps, "defaultOutgoingLinkFilters">,
    ) => {
      pushToSlideStack({
        kind: "entity",
        itemId: entityId,
        defaultOutgoingLinkFilters: options?.defaultOutgoingLinkFilters,
      });
    },
    [pushToSlideStack],
  );

  const handleEntityTypeClick = useCallback(
    ({ entityTypeId: itemId }: { entityTypeId: VersionedUrl }) => {
      pushToSlideStack({ kind: "entityType", itemId });
    },
    [pushToSlideStack],
  );

  const currentlyDisplayedColumnsRef = useRef<SizedGridColumn[] | null>(null);
  const currentlyDisplayedRowsRef = useRef<EntitiesTableRow[] | null>(null);

  const generateCsvFileRef = useRef<GenerateCsvFileFunction | null>(null);

  const [contentTop, setContentTop] = useState<number | null>(null);

  const availableHeight = `calc(100vh - ${
    contentTop != null
      ? `${contentTop}px - ${theme.spacing(fullWidth ? 0 : 5)}`
      : `(${
          HEADER_HEIGHT + TOP_CONTEXT_BAR_HEIGHT + 230 + visualizerHeaderHeight
        }px + ${theme.spacing(5)} + ${theme.spacing(5)})`
  })`;

  const tableHeight = fullWidth
    ? availableHeight
    : `min(${availableHeight}, 1000px)`;

  const [selectedTableRows, setSelectedTableRows] = useState<
    EntitiesTableRow[]
  >([]);

  const tableRows = tableQuery.tableData?.rows;
  const tableColumns = useTableColumns(
    tableQuery.tableData?.columns ?? [],
    tableView,
  );

  /**
   * A query change that drops rows from the table drops them from the
   * selection with it so a selected row would misreport the selection.
   */
  useEffect(() => {
    if (!tableRows) {
      return;
    }
    const visibleRowIds = new Set(tableRows.map((row) => row.rowId));
    setSelectedTableRows((prev) =>
      prev.some((row) => !visibleRowIds.has(row.rowId))
        ? prev.filter((row) => visibleRowIds.has(row.rowId))
        : prev,
    );
  }, [tableRows]);

  const nextPage = useCallback(() => {
    if (usesTableEndpoint) {
      tableQuery.loadMore();
    } else {
      setSubgraphCursor(nextCursor ?? undefined);
    }
  }, [usesTableEndpoint, tableQuery, nextCursor]);

  const selectedEntities = useMemo<ArchivableEntity[]>(() => {
    if (view !== "Table") {
      return [];
    }

    return selectedTableRows.map((row) => ({
      metadata: {
        recordId: { entityId: row.entityId },
        entityTypeIds: row.entityTypes.map(
          (rowEntityType) => rowEntityType.entityTypeId,
        ),
        archived: row.archived,
      },
      properties: Object.fromEntries(
        row.applicableProperties.map((baseUrl) => [
          baseUrl,
          row[baseUrl]?.value,
        ]),
      ) as PropertyObject,
    }));
  }, [selectedTableRows, view]);

  const handleBulkActionCompleted = useCallback(() => {
    // A rejected read needs no handling here — the failure comes back through
    // the hook's error state.
    if (usesTableEndpoint) {
      tableQuery.restart().catch(() => {});
    } else {
      entitiesData.refetch().catch(() => {});
    }
    setSelectedTableRows([]);
  }, [usesTableEndpoint, tableQuery, entitiesData]);

  // The universe only feeds the default view — with a pinned type or an
  // explicit selection the main query runs on its own type clause, so a failed
  // summary must not blank results that still load.
  const typeUniverseBlocksResults =
    !!typeUniverseError &&
    !isTypePinned &&
    filterState.type.selectedTypeIds === null;

  // Read from the live read rather than the held one: the held state carries
  // the rows to keep on screen, not a verdict on the request in flight.
  const activeError = usesTableEndpoint ? tableQuery.error : entitiesData.error;

  // A failed page query with nothing to show gets the error state. With data
  // on screen the stale results stay visible alongside a retry banner instead.
  const queryBlocksResults =
    !!activeError && (usesTableEndpoint ? !tableQuery.tableData : !subgraph);

  const blockingError = typeUniverseBlocksResults
    ? typeUniverseError
    : activeError;

  // Unresolvable pins only clear when the pinned types change, so offering a
  // retry would be a dead button.
  const errorIsRetryable = !(usesTableEndpoint && tableQuery.unresolvablePins);

  // The table incorporates the response in an effect, one render after Apollo
  // finishes loading. Keep the dots in place until the new rows and count agree.
  const resultsLoading = usesTableEndpoint
    ? tableQuery.loading || (tableQuery.dataIsStale && !tableQuery.error)
    : dataLoading;

  const showLoading = usesTableEndpoint
    ? !tableQuery.tableData ||
      (fullWidth &&
        resultsLoading &&
        !activeError &&
        tableQuery.tableData.rows.length === 0)
    : !subgraph || !closedMultiEntityTypesRootMap;

  const totalResultCount = usesTableEndpoint
    ? tableQuery.totalResultCount
    : visualizerData.totalResultCount;

  const layoutSwitcher = (
    <TableHeaderToggle
      inPanel={fullWidth}
      value={view}
      setValue={(mode: VisualizerView) => {
        setExplicitTable(fullWidth && mode === "Table");
        setView(mode);
      }}
      options={
        supportGridView
          ? ["Grid", "Table", "NetworkGraph"]
          : ["Table", "NetworkGraph"]
      }
    />
  );

  const searchControl = (
    <SearchPill
      inHeader={fullWidth}
      title={
        view === "Table"
          ? "Search for text in visible rows"
          : view === "Grid"
            ? "Search for text in visible files"
            : "Search for an entity in the graph"
      }
      onClick={() => {
        if (view === "Table") {
          setShowTableSearch(!showTableSearch);
        } else if (view === "Grid") {
          setShowGridSearch(!showGridSearch);
        } else {
          setShowGraphSearch(!showGraphSearch);
        }
      }}
    />
  );

  return (
    <Box>
      <VisualizerHeader
        listHeader={listHeader}
        topLeft={
          <>
            <QueryCount
              compact={fullWidth}
              count={totalResultCount}
              loading={resultsLoading}
              noun={{ singular: "entity", plural: "entities" }}
            />
            {fullWidth && searchControl}
          </>
        }
        topRight={
          <>
            {view === "Table" ? (
              <ExportToCsvButton
                listAction={fullWidth}
                generateCsvFile={() => generateCsvFileRef.current?.() ?? null}
                sx={{ px: 1.5, borderRadius: "4px" }}
              />
            ) : null}
            {fullWidth ? (
              <TableViewMenu
                view={tableView}
                columns={view === "Table" ? tableColumns : undefined}
              >
                {layoutSwitcher}
              </TableViewMenu>
            ) : (
              layoutSwitcher
            )}
          </>
        }
        onContentTopChange={setContentTop}
        isFiltered={isFiltered}
        bulkActions={
          selectedEntities.length > 0 && (
            <Box
              sx={{
                display: "inline-block",
                verticalAlign: "middle",
                mr: 1,
                my: 0.5,
              }}
            >
              <BulkActionsDropdown
                selectedItems={selectedEntities}
                onBulkActionCompleted={handleBulkActionCompleted}
                sx={defaultPillSx}
              />
            </Box>
          )
        }
        bottomLeft={
          <FilterRibbon
            availableEntityTypes={availableEntityTypes}
            availableTypesLoading={availableTypesLoading}
            propertyFilterMetadata={propertyFilterData}
            filterState={filterState}
            internalWebs={internalWebs}
            isTypePinned={isTypePinned}
            searchControl={fullWidth ? undefined : searchControl}
            setFilterState={(updater) => setFilterState(updater)}
            showTypeColors={view === "NetworkGraph"}
            typeColorOverrides={typeColorOverrides}
            setTypeColor={setTypeColor}
            hiddenTypeIds={hiddenTypeIds}
            hiddenPropertyBaseUrls={hiddenPropertyBaseUrls}
          />
        }
        bottomRight={
          !fullWidth && view === "Table" ? (
            <TableSortMenu embedded view={tableView} />
          ) : undefined
        }
      />
      {view === "NetworkGraph" ? (
        <Box
          height={availableHeight}
          sx={fullWidth ? undefined : tableContentSx}
        >
          <NetworkGraphView
            availableEntityTypes={graphEntityTypes}
            typeColorOverrides={typeColorOverrides}
            filter={graphFilter}
            onOpenEntity={handleEntityClick}
            searchOpen={showGraphSearch}
            onSearchClose={() => setShowGraphSearch(false)}
          />
        </Box>
      ) : typeUniverseBlocksResults || queryBlocksResults ? (
        <Stack
          gap={2}
          sx={[
            {
              alignItems: "center",
              justifyContent: "center",
              height: tableHeight,
              width: "100%",
            },
            !fullWidth && tableContentSx,
          ]}
        >
          <Typography>Something went wrong loading entities.</Typography>
          {blockingError ? (
            <Typography
              variant="smallTextParagraphs"
              sx={{ color: ({ palette }) => palette.gray[70] }}
            >
              {blockingError.message}
            </Typography>
          ) : null}
          {errorIsRetryable ? (
            <Button
              onClick={() => {
                // A rejected read needs no handling here — the failure comes
                // back through the hook's error state. The table path is
                // checked first: its own query is what failed, and the type
                // universe it reports comes from that same failure.
                if (usesTableEndpoint) {
                  tableQuery.restart().catch(() => {});
                } else if (typeUniverseBlocksResults) {
                  refetchTypeUniverse().catch(() => {});
                } else {
                  entitiesData.refetch().catch(() => {});
                }
              }}
              size="small"
            >
              Try again
            </Button>
          ) : null}
        </Stack>
      ) : showLoading && fullWidth && usesTableEndpoint ? (
        <ListTableSkeleton label="Loading entities" height={tableHeight} />
      ) : showLoading ? (
        <Box height={tableHeight} sx={fullWidth ? undefined : tableContentSx}>
          <ListLoadingSpinner label="Loading entities" />
        </Box>
      ) : view === "Grid" ? (
        <GridView
          entities={entities}
          onEntityClick={handleEntityClick}
          showSearch={showGridSearch}
          onSearchClose={() => setShowGridSearch(false)}
        />
      ) : (
        <>
          {activeError ? (
            <Stack
              direction="row"
              gap={1.5}
              sx={{ alignItems: "center", mb: 1 }}
            >
              <Typography variant="smallTextParagraphs">
                {tableQuery.dataIsStale
                  ? "Something went wrong refreshing entities — showing the previous results."
                  : "Something went wrong loading more entities."}
              </Typography>
              {errorIsRetryable ? (
                <Button
                  onClick={() => {
                    // A rejected read needs no handling here — the failure
                    // comes back through the hook's error state.
                    tableQuery.restart().catch(() => {});
                  }}
                  size="xs"
                >
                  Try again
                </Button>
              ) : null}
            </Stack>
          ) : null}
          <EntitiesTable
            fullWidth={fullWidth}
            groupBy={tableView.groupBy}
            activeConversions={activeConversions}
            csvFileTitle="Entities"
            currentlyDisplayedColumnsRef={currentlyDisplayedColumnsRef}
            currentlyDisplayedRowsRef={currentlyDisplayedRowsRef}
            generateCsvFileRef={generateCsvFileRef}
            handleEntityClick={handleEntityClick}
            hasMoreRowsAvailable={tableQuery.canLoadMore}
            isFiltered={isFiltered}
            loading={resultsLoading}
            isViewingOnlyPages={isViewingOnlyPages}
            maxHeight={tableHeight}
            loadMoreRows={tableQuery.canLoadMore ? nextPage : undefined}
            setActiveConversions={setActiveConversions}
            setSelectedEntityType={handleEntityTypeClick}
            setSelectedRows={setSelectedTableRows}
            selectedRows={selectedTableRows}
            showSearch={showTableSearch}
            setShowSearch={setShowTableSearch}
            sort={sort}
            setSort={setSort}
            columns={tableColumns.visible}
            freezeColumns={tableView.freezeColumns}
            onFreezeLimitChange={tableView.onFreezeLimitChange}
            tableData={tableQuery.tableData}
            totalResultCount={totalResultCount}
          />
        </>
      )}
    </Box>
  );
};
