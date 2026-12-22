import { GridCellKind } from "@glideapps/glide-data-grid";
import { Box, Stack, Typography, useTheme } from "@mui/material";
import { format } from "date-fns";
import { useRouter } from "next/router";
import { useCallback, useMemo, useRef, useState } from "react";

import {
  type DataTypeWithMetadata,
  type EntityTypeWithMetadata,
  isExternalOntologyElementMetadata,
  type PropertyTypeWithMetadata,
  type VersionedUrl,
  type WebId,
} from "@blockprotocol/type-system";
import { faListTree, FontAwesomeIcon } from "@hashintel/design-system";
import { gridRowHeight } from "@local/hash-isomorphic-utils/data-grid";

import {
  Grid,
  gridHeaderHeightWithBorder,
  gridHorizontalScrollbarHeight,
  type GridSort,
} from "../../components/grid/grid";
import {
  getCellSearchableText,
  listGridSpacing,
} from "../../components/grid/utils";
import { useGridTooltip } from "../../components/grid/utils/use-grid-tooltip";
import { useOrgs } from "../../components/hooks/use-orgs";
import { useUsers } from "../../components/hooks/use-users";
import { extractWebId } from "../../lib/user-and-org";
import { useEntityTypesContextRequired } from "../../shared/entity-types-context/hooks/use-entity-types-context-required";
import { isTypeArchived } from "../../shared/is-archived";
import { HEADER_HEIGHT } from "../../shared/layout/layout-with-header/page-header";
import { tableContentSx } from "../../shared/table-content";
import { BulkActionsDropdown } from "../../shared/table-header/bulk-actions-dropdown";
import { ExportToCsvButton } from "../../shared/table-header/export-to-csv-button";
import { generateCsvFile as buildCsvFile } from "../../shared/table-header/generate-csv-file";
import { Button } from "../../shared/ui/button";
import {
  isAiMachineActor,
  type MinimalActor,
  useActors,
} from "../../shared/use-actors";
import { createRenderChipCell } from "./chip-cell";
import { useDataTypesContext } from "./data-types-context";
import {
  SearchPill,
  useInternalWebs,
  VisualizerHeader,
  visualizerHeaderHeight,
  WebFilterPill,
  type WebFilterState,
} from "./filter-bar";
import { ListTableSkeleton } from "./list-loading";
import {
  encodeTypeFilters,
  readTypeFilters,
  readWebFilter,
  readListQuery,
} from "./list-query";
import { QueryCount } from "./query-count";
import { useSlideStack } from "./slide-stack";
import { TableHeaderToggle } from "./table-header-toggle";
import { TableViewMenu } from "./table-view-menu";
import { createRenderTextIconCell } from "./text-icon-cell";
import { TOP_CONTEXT_BAR_HEIGHT } from "./top-context-bar";
import { TypeGraphVisualizer } from "./type-graph-visualizer";
import { DataTypeLabelTooltip } from "./types-table/data-type-label-tooltip";
import {
  buildDataTypeTree,
  type DataTypeTreePosition,
} from "./types-table/data-type-tree";
import {
  renderDataTypeTreeCell,
  type DataTypeTreeCell,
} from "./types-table/data-type-tree-cell";
import { TypesFilterRibbon } from "./types-table/filter-ribbon";
import {
  getDataTypeLabelPreview,
  type DataTypeLabelPart,
} from "./types-table/shared/data-type-label-preview";
import {
  createTypeFilterPredicate,
  getTypeKind,
  pruneTypeFiltersForKind,
} from "./types-table/shared/type-filters";
import { TypesEmptyState } from "./types-table/types-empty-state";
import { useListCellTransition } from "./use-list-cell-transition";
import { useListQuery } from "./use-list-query";
import { useTableColumns, useTableView } from "./use-table-view";
import { visualizerViewIcons } from "./visualizer-views";

import type { CustomIcon } from "../../components/grid/utils/custom-grid-icons";
import type { GenerateCsvFileFunction } from "../../shared/table-header/export-to-csv-button";
import type { ChipCell } from "./chip-cell";
import type { ListHeaderProps } from "./list-page";
import type { TextIconCell } from "./text-icon-cell";
import type {
  TypeFilter,
  TypesTableKind,
  TypesTableTypeKind,
} from "./types-table/shared/type-filters";
import type { VisualizerView } from "./visualizer-views";
import type {
  DataEditorRef,
  Item,
  SizedGridColumn,
  TextCell,
} from "@glideapps/glide-data-grid";
import type { Sorter } from "@hashintel/ds-components";
import type { FunctionComponent } from "react";

export type {
  TypesTableKind,
  TypesTableTypeKind,
} from "./types-table/shared/type-filters";

export type TypesTableColumnId =
  | "title"
  | "kind"
  | "webShortname"
  | "archived"
  | "lastEdited"
  | "lastEditedBy";

type TypesTableColumn = {
  id: TypesTableColumnId;
} & SizedGridColumn;

export type TypesTableRow = {
  rowId: string;
  kind: TypesTableTypeKind;
  lastEdited: string;
  lastEditedBy?: MinimalActor;
  icon?: string;
  typeId: VersionedUrl;
  parentIds: VersionedUrl[];
  hierarchy?: DataTypeTreePosition;
  title: string;
  labelPreview?: DataTypeLabelPart[];
  external: boolean;
  webShortname?: string;
  archived: boolean;
};

const typeNamespaceFromTypeId = (typeId: VersionedUrl): string => {
  const url = new URL(typeId);
  const domain = url.hostname;
  const firstPathSegment = url.pathname.split("/")[1];
  return `${domain}/${firstPathSegment}`;
};

const typesTablesToTitle: Record<TypesTableKind, string> = {
  all: "Types",
  "entity-type": "Entity Types",
  "property-type": "Property Types",
  "link-type": "Link Types",
  "data-type": "Data Types",
};

const typeKindLabels: Record<TypesTableTypeKind, string> = {
  "entity-type": "Entity Type",
  "link-type": "Link Type",
  "property-type": "Property Type",
  "data-type": "Data Type",
};

const { firstColumnLeftPadding, rowMarkerWidth } = listGridSpacing;

const createEntityTypeHref = "/new/types/entity-type";

type TypesTableType =
  | EntityTypeWithMetadata
  | PropertyTypeWithMetadata
  | DataTypeWithMetadata;

const getInternalWebId = (
  type: TypesTableType,
  internalWebIds: WebId[],
): WebId | undefined =>
  !isExternalOntologyElementMetadata(type.metadata) &&
  internalWebIds.includes(type.metadata.webId)
    ? type.metadata.webId
    : undefined;

const isInWebFilter = (
  type: TypesTableType,
  webFilter: WebFilterState,
  internalWebIds: WebId[],
) => {
  if (isExternalOntologyElementMetadata(type.metadata)) {
    return webFilter.includeOtherWebs;
  }
  const { webId } = type.metadata;
  return (
    webFilter.selectedInternalWebIds.has(webId) ||
    (webFilter.includeOtherWebs && !internalWebIds.includes(webId))
  );
};

const getDefaultWebFilter = (internalWebIds: WebId[]): WebFilterState => ({
  selectedInternalWebIds: new Set(internalWebIds),
  includeOtherWebs: false,
});

const defaultTypesTableSort: GridSort<TypesTableColumnId> = {
  columnKey: "title",
  direction: "asc",
};

const sortTypesTableRows = (
  rows: TypesTableRow[],
  sort: GridSort<TypesTableColumnId>,
): TypesTableRow[] =>
  rows.toSorted((a, b) => {
    const isActorSort = (key: string): key is "lastEditedBy" =>
      key === "lastEditedBy";

    const value1: string = isActorSort(sort.columnKey)
      ? (a[sort.columnKey]?.displayName ?? "")
      : String(a[sort.columnKey]);

    const value2: string = isActorSort(sort.columnKey)
      ? (b[sort.columnKey]?.displayName ?? "")
      : String(b[sort.columnKey]);

    let comparison = value1.localeCompare(value2);

    if (sort.direction === "desc") {
      comparison = -comparison;
    }

    return comparison;
  });

export const TypesTable: FunctionComponent<
  {
    listHeader?: ListHeaderProps;
    loading?: boolean;
    types?: TypesTableType[];
    kind: TypesTableKind;
    initialKindFilter?: TypesTableTypeKind;
  } & (
    | { onlyOneWeb: true; allTypes?: never }
    | {
        onlyOneWeb?: false;
        /**
         * The types of every kind, whichever kind the table shows, to tell
         * whether the user's webs have any types at all. `undefined` while
         * they load, and `null` if some of them could not be loaded.
         */
        allTypes: TypesTableType[] | null | undefined;
      }
  )
> = ({
  types,
  allTypes,
  kind,
  onlyOneWeb,
  listHeader,
  loading = false,
  initialKindFilter,
}) => {
  const fullWidth = !!listHeader;
  const drawCell = useListCellTransition(fullWidth ? kind : undefined);
  const router = useRouter();
  const gridRef = useRef<DataEditorRef>(null);
  const { tooltipElement, showTooltip } = useGridTooltip(gridRef);

  const [view, _setView] = useState<VisualizerView>("Table");

  const [dataTypeLayout, setDataTypeLayout] = useState<"Nested" | "Flat">(
    "Nested",
  );
  const [searchValue, setSearchValue] = useState("");
  const [expandedRows, setExpandedRows] = useState<Set<string>>(
    () => new Set(),
  );
  const [toggledSearchRows, setToggledSearchRows] = useState<Set<string>>(
    () => new Set(),
  );
  const onSearchValueChange = useCallback((value: string) => {
    setSearchValue(value);
    setToggledSearchRows(new Set());
  }, []);

  const [showSearch, setShowSearch] = useState<boolean>(false);
  const [showGraphSearch, setShowGraphSearch] = useState<boolean>(false);

  const setView = useCallback((newView: VisualizerView) => {
    _setView(newView);
    setShowSearch(false);
    setShowGraphSearch(false);
    setSearchValue("");
  }, []);

  const [selectedRows, setSelectedRows] = useState<TypesTableRow[]>([]);

  const internalWebs = useInternalWebs();
  const incoming = useMemo(
    () => readListQuery(fullWidth ? router.asPath : "/"),
    [fullWidth, router.asPath],
  );
  const internalWebIds = useMemo(
    () => internalWebs.map(({ webId }) => webId),
    [internalWebs],
  );
  const { entityTypes, isSpecialEntityTypeLookup } =
    useEntityTypesContextRequired();
  const { dataTypes } = useDataTypesContext();

  const [webFilter, setWebFilter] = useState<WebFilterState>(() =>
    readWebFilter(incoming, internalWebIds),
  );

  const [typeFilters, setTypeFilters] = useState<TypeFilter[]>(() =>
    initialKindFilter
      ? [
          {
            id: "initial-kind",
            field: "kind",
            operator: "anyOf",
            values: [initialKindFilter],
          },
        ]
      : pruneTypeFiltersForKind(readTypeFilters(incoming), kind, {
          entityTypes,
          dataTypes,
        }),
  );

  // Filters survive tab switches, but a filter the new tab's types can never
  // match would silently hide every row — drop unavailable fields, and prune
  // inherits-from selections to the tab's type family. The family source may
  // not have loaded when the tab switches (the prune then can't classify the
  // selections), so the prune re-runs once it arrives.
  const inheritsFromFamilyLoaded =
    kind === "entity-type" || kind === "link-type"
      ? !!entityTypes
      : kind === "data-type"
        ? !!dataTypes
        : true;

  const [prunedFor, setPrunedFor] = useState(() => ({
    kind,
    familyLoaded: inheritsFromFamilyLoaded,
  }));
  if (
    kind !== prunedFor.kind ||
    (inheritsFromFamilyLoaded && !prunedFor.familyLoaded)
  ) {
    setPrunedFor({ kind, familyLoaded: inheritsFromFamilyLoaded });
    setTypeFilters((prev) =>
      pruneTypeFiltersForKind(prev, kind, { entityTypes, dataTypes }),
    );
  }

  const includeArchived = typeFilters.some(
    (filter) => filter.field === "archived",
  );

  const typeFilterPredicate = useMemo(
    () =>
      createTypeFilterPredicate(typeFilters, {
        entityTypes,
        dataTypes,
        isSpecialEntityTypeLookup,
      }),
    [typeFilters, entityTypes, dataTypes, isSpecialEntityTypeLookup],
  );

  const availableColumns = useMemo<TypesTableColumn[]>(
    () => [
      {
        id: "title",
        title: "Title",
        width: kind === "data-type" ? 480 : 252,
        grow: 2,
      },
      ...(kind === "all"
        ? [
            {
              id: "kind",
              title: "Type",
              width: 200,
            } as const,
          ]
        : []),
      ...(onlyOneWeb
        ? []
        : [
            {
              id: "webShortname",
              title: "Web",
              width: 280,
            } as const,
          ]),
      ...(includeArchived
        ? [
            {
              id: "archived",
              title: "Archived",
              width: 200,
            } as const,
          ]
        : []),
      {
        title: "Last Edited",
        id: "lastEdited",
        width: 200,
      },
      {
        title: "Last Edited By",
        id: "lastEditedBy",
        width: 200,
      },
    ],
    [includeArchived, kind, onlyOneWeb],
  );

  const sorters = useMemo<ReadonlyArray<Sorter<TypesTableColumnId>>>(
    () =>
      availableColumns.map((column) => ({
        name: column.title,
        sortKey: column.id,
        ...(column.id === "lastEdited" || column.id === "archived"
          ? { sortIcon: "generic" as const }
          : {}),
      })),
    [availableColumns],
  );

  const tableView = useTableView({
    list: fullWidth ? "types" : undefined,
    singleTypeKind: kind !== "all",
    defaultSort: defaultTypesTableSort,
    sorters,
  });
  const { sort: activeSort, setSort } = tableView;
  const hierarchical =
    kind === "data-type" &&
    dataTypeLayout === "Nested" &&
    tableView.groupBy === "none";
  const getRowGroup = useMemo(() => {
    switch (tableView.groupBy) {
      case "type":
        return (row: TypesTableRow) => ({
          key: row.kind,
          label: typeKindLabels[row.kind],
        });
      case "web":
        return (row: TypesTableRow) => {
          const label = row.webShortname
            ? `@${row.webShortname}`
            : typeNamespaceFromTypeId(row.typeId);
          return { key: label, label };
        };
      case "lastEditedBy":
        return (row: TypesTableRow) => ({
          key: row.lastEditedBy?.accountId ?? "unknown",
          label: row.lastEditedBy?.displayName ?? "Unknown user",
        });
      default:
        return undefined;
    }
  }, [tableView.groupBy]);
  const tableColumns = useTableColumns(availableColumns, tableView);
  const typesTableColumns = tableColumns.visible;

  const currentlyDisplayedColumnsRef = useRef<TypesTableColumn[] | null>(null);
  currentlyDisplayedColumnsRef.current = typesTableColumns;

  const { users } = useUsers();
  const { orgs } = useOrgs();

  const editorActorIds = useMemo(
    () =>
      types?.flatMap(({ metadata }) => [
        metadata.provenance.edition.createdById,
      ]),
    [types],
  );

  const { actors } = useActors({ accountIds: editorActorIds });

  const namespaces = useMemo(
    () => (users && orgs ? [...users, ...orgs] : undefined),
    [users, orgs],
  );

  useListQuery({
    router,
    incoming,
    desired: fullWidth
      ? encodeTypeFilters(webFilter, internalWebIds, typeFilters)
      : undefined,
    onNavigate: (query) => {
      setWebFilter(readWebFilter(query, internalWebIds));
      setTypeFilters(
        pruneTypeFiltersForKind(readTypeFilters(query), kind, {
          entityTypes,
          dataTypes,
        }),
      );
    },
  });

  const filteredTypes = useMemo(() => {
    const filtered: (TypesTableType & {
      isExternal: boolean;
      webShortname?: string;
      archived: boolean;
      kind: TypesTableTypeKind;
    })[] = [];

    for (const type of types ?? []) {
      const isExternal = !getInternalWebId(type, internalWebIds);

      const namespaceWebId = isExternalOntologyElementMetadata(type.metadata)
        ? undefined
        : type.metadata.webId;

      const webShortname = namespaces?.find(
        (workspace) => extractWebId(workspace) === namespaceWebId,
      )?.shortname;

      const isArchived = isTypeArchived(type);

      const webAllowed = onlyOneWeb
        ? true
        : isInWebFilter(type, webFilter, internalWebIds);

      if (
        webAllowed &&
        (includeArchived ? true : !isArchived) &&
        typeFilterPredicate(type)
      ) {
        filtered.push({
          ...type,
          isExternal,
          webShortname,
          archived: isArchived,
          kind: getTypeKind(type, isSpecialEntityTypeLookup),
        });
      }
    }

    return filtered;
  }, [
    types,
    webFilter,
    includeArchived,
    namespaces,
    internalWebIds,
    onlyOneWeb,
    typeFilterPredicate,
    isSpecialEntityTypeLookup,
  ]);

  const emptyState = useMemo(() => {
    if (
      onlyOneWeb ||
      !types ||
      allTypes === undefined ||
      filteredTypes.length > 0
    ) {
      return undefined;
    }

    const hasNoOwnTypes =
      allTypes !== null &&
      !allTypes.some(
        (type) =>
          getInternalWebId(type, internalWebIds) !== undefined &&
          !isTypeArchived(type),
      );

    const filtersNarrowResults =
      typeFilters.length > 0 ||
      internalWebIds.some(
        (webId) => !webFilter.selectedInternalWebIds.has(webId),
      );

    const defaultWebFilter = getDefaultWebFilter(internalWebIds);

    const clearingFiltersShowsTypes =
      filtersNarrowResults &&
      types.some(
        (type) =>
          isInWebFilter(type, defaultWebFilter, internalWebIds) &&
          !isTypeArchived(type),
      );

    const widenedWebFilter = { ...webFilter, includeOtherWebs: true };

    const includingPublicTypesShowsTypes =
      !webFilter.includeOtherWebs &&
      types.some(
        (type) =>
          isInWebFilter(type, widenedWebFilter, internalWebIds) &&
          (includeArchived || !isTypeArchived(type)) &&
          typeFilterPredicate(type),
      );

    return {
      hasNoOwnTypes,
      filtersNarrowResults,
      clearingFiltersShowsTypes,
      includingPublicTypesShowsTypes,
    };
  }, [
    onlyOneWeb,
    types,
    allTypes,
    filteredTypes,
    internalWebIds,
    typeFilters,
    webFilter,
    includeArchived,
    typeFilterPredicate,
  ]);

  const filteredRows = useMemo<TypesTableRow[] | undefined>(
    () =>
      filteredTypes.map((type) => {
        const lastEdited = format(
          new Date(
            type.metadata.temporalVersioning.transactionTime.start.limit,
          ),
          "yyyy-MM-dd HH:mm",
        );

        const lastEditedBy = actors?.find(
          ({ accountId }) =>
            accountId === type.metadata.provenance.edition.createdById,
        );

        return {
          rowId: type.schema.$id,
          typeId: type.schema.$id,
          title: type.schema.title,
          labelPreview:
            kind === "data-type" && type.schema.kind === "dataType"
              ? getDataTypeLabelPreview(type.schema, dataTypes ?? {})
              : undefined,
          parentIds:
            type.schema.kind === "dataType"
              ? (type.schema.allOf ?? []).map(({ $ref }) => $ref)
              : [],
          icon: "icon" in type.schema ? type.schema.icon : undefined,
          lastEdited,
          lastEditedBy,
          kind: type.kind,
          external: type.isExternal,
          webShortname: type.webShortname,
          archived: type.archived,
        } as const;
      }),
    [actors, filteredTypes, kind, dataTypes],
  );

  const sortedRows = useMemo(
    () =>
      filteredRows ? sortTypesTableRows(filteredRows, activeSort) : undefined,
    [filteredRows, activeSort],
  );

  const treeSearchValue = kind === "data-type" && showSearch ? searchValue : "";
  const toggleRow = useCallback(
    (rowId: string) => {
      const setRows = treeSearchValue ? setToggledSearchRows : setExpandedRows;
      setRows((previous) => {
        const next = new Set(previous);
        if (next.has(rowId)) {
          next.delete(rowId);
        } else {
          next.add(rowId);
        }
        return next;
      });
    },
    [treeSearchValue],
  );

  const { pushToSlideStack } = useSlideStack();

  const theme = useTheme();

  const createGetCellContent = useCallback(
    (rows: TypesTableRow[]) =>
      ([colIndex, rowIndex]: Item):
        | TextCell
        | TextIconCell
        | ChipCell
        | DataTypeTreeCell => {
        const row = rows[rowIndex];

        if (!row) {
          throw new Error("row not found");
        }

        const column = typesTableColumns[colIndex];

        if (!column) {
          throw new Error("column not found");
        }

        const themeOverride =
          row.hierarchy?.matchesSearch === false
            ? {
                textDark: theme.palette.gray[70],
                textHeader: theme.palette.gray[70],
              }
            : undefined;

        switch (column.id) {
          case "title": {
            const copyData = [
              row.title,
              row.labelPreview?.map(({ text }) => text).join(""),
            ]
              .filter(Boolean)
              .join(" ");
            if (kind === "data-type") {
              return {
                kind: GridCellKind.Custom,
                themeOverride,
                readonly: true,
                allowOverlay: false,
                copyData,
                cursor: "pointer",
                data: {
                  kind: "data-type-tree-cell",
                  hierarchical,
                  leftPadding: firstColumnLeftPadding,
                  title: row.title,
                  labelPreview: row.labelPreview,
                  showLabelExample: (tooltip) => {
                    const schema = dataTypes?.[row.typeId]?.schema;
                    if (schema) {
                      showTooltip({
                        ...tooltip,
                        colIndex,
                        rowIndex,
                        content: (
                          <DataTypeLabelTooltip
                            schema={schema}
                            dataTypes={dataTypes}
                          />
                        ),
                      });
                    }
                  },
                  icon: row.icon,
                  ...(row.hierarchy ?? {
                    depth: 0,
                    continuationDepths: [],
                    hasNextSibling: false,
                    expanded: false,
                    hasChildren: false,
                  }),
                  muted: row.hierarchy?.matchesSearch === false,
                  onToggle: () => toggleRow(row.rowId),
                  onOpen: () =>
                    pushToSlideStack({ kind: "dataType", itemId: row.typeId }),
                },
              };
            }
            const isClickable =
              row.kind === "entity-type" ||
              row.kind === "link-type" ||
              row.kind === "data-type";

            return {
              kind: GridCellKind.Custom,
              themeOverride,
              readonly: true,
              allowOverlay: false,
              copyData,
              cursor: isClickable ? "pointer" : "default",
              data: {
                kind: "chip-cell",
                chips: [
                  {
                    icon: row.icon
                      ? { entityTypeIcon: row.icon }
                      : {
                          inbuiltIcon:
                            row.kind === "link-type" ? "bpLink" : "bpAsterisk",
                        },
                    text: row.title,
                    onClick: isClickable
                      ? () => {
                          pushToSlideStack({
                            kind:
                              row.kind === "data-type"
                                ? "dataType"
                                : "entityType",
                            itemId: row.typeId,
                          });
                        }
                      : undefined,
                    iconFill: theme.palette.blue[70],
                  },
                ],
                color: "white",
                variant: "outlined",
              },
            };
          }
          case "kind":
            return {
              kind: GridCellKind.Text,
              themeOverride,
              readonly: true,
              allowOverlay: false,
              displayData: typeKindLabels[row.kind],
              data: typeKindLabels[row.kind],
            };
          case "webShortname": {
            const value = row.webShortname
              ? `@${row.webShortname}`
              : typeNamespaceFromTypeId(row.typeId);

            const isClickable = row.webShortname !== undefined;

            return {
              kind: GridCellKind.Custom,
              themeOverride,
              allowOverlay: false,
              readonly: true,
              cursor: isClickable ? "pointer" : "default",
              copyData: value,
              data: {
                kind: "text-icon-cell",
                icon: null,
                value,
                onClick: isClickable
                  ? () => {
                      void router.push(`/${value}`);
                    }
                  : undefined,
              },
            };
          }
          case "archived": {
            const value = row.archived ? "Yes" : "No";
            return {
              kind: GridCellKind.Text,
              themeOverride,
              readonly: true,
              allowOverlay: false,
              displayData: String(value),
              data: value,
            };
          }
          case "lastEdited": {
            return {
              kind: GridCellKind.Text,
              themeOverride,
              readonly: true,
              allowOverlay: false,
              displayData: String(row.lastEdited),
              data: row.lastEdited,
            };
          }
          case "lastEditedBy": {
            const actor = row.lastEditedBy;

            const actorName = actor ? actor.displayName : undefined;

            const actorIcon = actor
              ? ((actor.kind === "machine"
                  ? isAiMachineActor(actor)
                    ? "wandMagicSparklesRegular"
                    : "hashSolid"
                  : "userRegular") satisfies CustomIcon)
              : undefined;

            return {
              kind: GridCellKind.Custom,
              themeOverride,
              readonly: true,
              allowOverlay: false,
              copyData: String(actorName),
              data: {
                kind: "chip-cell",
                chips: actorName
                  ? [
                      {
                        text: actorName,
                        icon: actorIcon
                          ? { inbuiltIcon: actorIcon }
                          : undefined,
                      },
                    ]
                  : [],
                color: "gray",
                variant: "filled",
              },
            };
          }
        }
      },
    [
      typesTableColumns,
      pushToSlideStack,
      router,
      theme,
      toggleRow,
      kind,
      dataTypes,
      showTooltip,
      hierarchical,
    ],
  );

  const matchingIds = useMemo(() => {
    if (!treeSearchValue) {
      return undefined;
    }
    const rows = sortedRows ?? [];
    const getCellContent = createGetCellContent(rows);
    const query = treeSearchValue.toLowerCase();
    return new Set(
      rows
        .filter((_row, rowIndex) =>
          typesTableColumns.some((_column, colIndex) =>
            getCellSearchableText(getCellContent([colIndex, rowIndex]))
              ?.toLowerCase()
              .includes(query),
          ),
        )
        .map(({ typeId }) => typeId),
    );
  }, [treeSearchValue, sortedRows, createGetCellContent, typesTableColumns]);

  const tree = useMemo(
    () =>
      hierarchical
        ? buildDataTypeTree({
            rows: sortedRows ?? [],
            expandedRows,
            matchingIds,
            toggledSearchRows,
          })
        : undefined,
    [hierarchical, sortedRows, expandedRows, matchingIds, toggledSearchRows],
  );
  const visibleRows = useMemo(
    () =>
      tree?.rows ??
      sortedRows?.filter((row) => !matchingIds || matchingIds.has(row.typeId)),
    [tree, sortedRows, matchingIds],
  );

  const [contentTop, setContentTop] = useState<number | null>(null);

  // 100vh minus the measured content top and the page container's bottom
  // padding; until measured, an estimate from the page chrome above the table.
  const maxTableHeight = `calc(100vh - ${
    contentTop != null
      ? `${contentTop}px - ${theme.spacing(fullWidth ? 0 : 5)}`
      : `(${
          HEADER_HEIGHT + TOP_CONTEXT_BAR_HEIGHT + 170 + visualizerHeaderHeight
        }px + ${theme.spacing(2)} + ${theme.spacing(5)})`
  })`;

  const dataLoading =
    !types ||
    loading ||
    (!onlyOneWeb && allTypes === undefined && filteredTypes.length === 0);

  const emptyStateRowCount = emptyState
    ? emptyState.hasNoOwnTypes
      ? 5
      : 3
    : 1;

  const displayedRowCount =
    visibleRows && visibleRows.length > 0
      ? visibleRows.length
      : emptyStateRowCount;

  const includePublicTypes =
    emptyState?.includingPublicTypesShowsTypes === true
      ? () =>
          setWebFilter((prev) => ({
            ...prev,
            includeOtherWebs: true,
          }))
      : undefined;

  const emptyStateContent =
    !emptyState ? undefined : emptyState.hasNoOwnTypes ? (
      <TypesEmptyState
        title="No types yet"
        description="Create an entity type to describe the things you want to store, such as people or projects."
        createEntityTypeHref={createEntityTypeHref}
        onIncludePublicTypes={includePublicTypes}
      />
    ) : (
      <TypesEmptyState
        title={
          emptyState.filtersNarrowResults || webFilter.includeOtherWebs
            ? "No types match your filters"
            : `No ${typesTablesToTitle[kind].toLowerCase()} in your webs`
        }
        onClearFilters={
          emptyState.clearingFiltersShowsTypes
            ? () => {
                setTypeFilters([]);
                setWebFilter(getDefaultWebFilter(internalWebIds));
              }
            : undefined
        }
        onIncludePublicTypes={includePublicTypes}
      />
    );

  const currentlyDisplayedRowsRef = useRef<TypesTableRow[] | null>(null);

  const onTypeClick = useCallback(
    (typeId: VersionedUrl) => {
      pushToSlideStack({
        kind: "entityType",
        itemId: typeId,
      });
    },
    [pushToSlideStack],
  );

  const generateCsvFile = useCallback<GenerateCsvFileFunction>(() => {
    const rowsToExport = hierarchical
      ? sortedRows?.filter((row) => !matchingIds || matchingIds.has(row.typeId))
      : currentlyDisplayedRowsRef.current;
    const currentlyDisplayedColumns = currentlyDisplayedColumnsRef.current;
    if (!rowsToExport || !currentlyDisplayedColumns) {
      return null;
    }
    return buildCsvFile({
      columns: currentlyDisplayedColumns,
      rows: rowsToExport,
      title: typesTablesToTitle[kind],
      resolveCell: (key, row) =>
        key === "kind" ? typeKindLabels[row.kind] : undefined,
    });
  }, [sortedRows, matchingIds, kind, hierarchical]);

  const selectedTypes = types?.filter((type) =>
    selectedRows.some(({ typeId }) => type.schema.$id === typeId),
  );

  const onSelectedRowsChange = useCallback(
    (updatedRows: TypesTableRow[]) => {
      if (kind !== "data-type") {
        setSelectedRows(updatedRows);
        return;
      }
      const visibleIds = new Set(visibleRows?.map(({ typeId }) => typeId));
      const filteredTypeIds = new Set(sortedRows?.map(({ typeId }) => typeId));
      setSelectedRows((previous) => {
        const selectedIds = new Set(previous.map(({ typeId }) => typeId));
        const updatedRowIds = new Set(updatedRows.map(({ rowId }) => rowId));
        const deselectedTypeIds = new Set(
          visibleRows
            ?.filter(
              ({ rowId, typeId }) =>
                selectedIds.has(typeId) && !updatedRowIds.has(rowId),
            )
            .map(({ typeId }) => typeId),
        );
        return [
          ...previous.filter(
            ({ typeId }) =>
              !visibleIds.has(typeId) && filteredTypeIds.has(typeId),
          ),
          ...new Map(
            updatedRows
              .filter(({ typeId }) => !deselectedTypeIds.has(typeId))
              .map((row) => [row.typeId, row]),
          ).values(),
        ];
      });
    },
    [kind, visibleRows, sortedRows],
  );

  const selectedVisibleRows = useMemo(() => {
    if (kind !== "data-type") {
      return selectedRows;
    }
    const selectedIds = new Set(selectedRows.map(({ typeId }) => typeId));
    return visibleRows?.filter(({ typeId }) => selectedIds.has(typeId));
  }, [kind, selectedRows, visibleRows]);

  // Stable identity: a fresh object would re-render the memoized graph on
  // every table render.
  const graphSearchPanel = useMemo(
    () => ({
      open: showGraphSearch,
      onClose: () => setShowGraphSearch(false),
    }),
    [showGraphSearch],
  );

  const searchControl = (
    <SearchPill
      inHeader={fullWidth}
      title={
        view === "Table"
          ? hierarchical
            ? "Search all data types, including collapsed groups"
            : "Search for text in visible rows"
          : "Search for a type in the graph"
      }
      onClick={() => {
        if (view === "Table") {
          setShowSearch(!showSearch);
          onSearchValueChange("");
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
              count={matchingIds?.size ?? filteredRows?.length}
              loading={!types || loading}
              noun={{ singular: "type", plural: "types" }}
            />
            {fullWidth && searchControl}
          </>
        }
        topRight={
          <>
            {view === "Table" ? (
              <ExportToCsvButton
                listAction={fullWidth}
                generateCsvFile={generateCsvFile}
                sx={{ px: 1.5, borderRadius: "4px" }}
              />
            ) : null}
            {kind === "data-type" ? (
              <TableHeaderToggle
                value={
                  view === "Graph" ? "Graph" : hierarchical ? "Nested" : "Flat"
                }
                setValue={(mode: "Nested" | "Flat" | "Graph") => {
                  if (mode === "Graph") {
                    setView("Graph");
                  } else {
                    if (mode === "Nested" && getRowGroup) {
                      tableView.update({ groupBy: "none" });
                    }
                    setDataTypeLayout(mode);
                    if (view !== "Table") {
                      setView("Table");
                    }
                  }
                }}
                options={[
                  {
                    icon: <FontAwesomeIcon icon={{ icon: faListTree }} />,
                    label: "Nested List",
                    value: "Nested",
                  },
                  {
                    icon: visualizerViewIcons.Table,
                    label: "Flat List",
                    value: "Flat",
                  },
                  {
                    icon: visualizerViewIcons.Graph,
                    label: "Graph view",
                    value: "Graph",
                  },
                ]}
              />
            ) : (
              <TableHeaderToggle
                value={view}
                setValue={setView}
                options={(
                  ["Table", "Graph"] as const satisfies VisualizerView[]
                ).map((optionValue) => ({
                  icon: visualizerViewIcons[optionValue],
                  label: `${optionValue} view`,
                  value: optionValue,
                }))}
              />
            )}
          </>
        }
        onContentTopChange={setContentTop}
        isFiltered={
          typeFilters.length > 0 ||
          webFilter.includeOtherWebs ||
          webFilter.selectedInternalWebIds.size !== internalWebIds.length ||
          internalWebIds.some((id) => !webFilter.selectedInternalWebIds.has(id))
        }
        bulkActions={
          selectedTypes && selectedTypes.length > 0 ? (
            <Stack
              direction="row"
              alignItems="center"
              gap={1}
              sx={{ display: "inline-flex", verticalAlign: "middle", mr: 1 }}
            >
              <BulkActionsDropdown
                selectedItems={selectedTypes}
                onBulkActionCompleted={() => setSelectedRows([])}
              />
              {kind === "data-type" ? (
                <Button
                  size="small"
                  variant="tertiary_quiet"
                  onClick={() => setSelectedRows([])}
                >
                  Clear selection
                </Button>
              ) : null}
            </Stack>
          ) : null
        }
        bottomLeft={
          !fullWidth && selectedTypes?.length ? null : (
            <TypesFilterRibbon
              leadingControls={
                <>
                  {!fullWidth && searchControl}
                  {onlyOneWeb ? null : (
                    <WebFilterPill
                      internalWebs={internalWebs}
                      webState={webFilter}
                      setWebState={(updater) =>
                        setWebFilter((prev) => updater(prev))
                      }
                    />
                  )}
                </>
              }
              filters={typeFilters}
              setFilters={(updater) => setTypeFilters((prev) => updater(prev))}
              editors={actors}
              kind={kind}
            />
          )
        }
        bottomRight={
          view === "Table" ? (
            <TableViewMenu
              view={tableView}
              columns={fullWidth ? tableColumns : undefined}
            />
          ) : undefined
        }
      />
      {view === "Table" && tree?.isFlat ? (
        <Typography variant="smallTextParagraphs" sx={{ px: 2, py: 1 }}>
          Showing each matching type once because this hierarchy has too many
          branches to expand.
        </Typography>
      ) : null}
      {fullWidth && view === "Table" && dataLoading && !visibleRows?.length ? (
        <ListTableSkeleton
          label="Loading types"
          height={maxTableHeight}
          columns={typesTableColumns}
        />
      ) : view === "Table" ? (
        <Box
          sx={[
            !fullWidth && tableContentSx,
            {
              "@keyframes types-table-search-in": {
                from: { transform: "translateX(-400px)" },
                to: { transform: "translateX(0)" },
              },
              "@keyframes types-table-search-out": {
                from: { transform: "translateX(0)" },
                to: { transform: "translateX(-400px)" },
              },
              "& .gdg-seveqep": {
                right: "auto",
                left: 20,
                animationName: "types-table-search-in",
              },
              "& .gdg-seveqep.out": {
                animationName: "types-table-search-out",
              },
            },
          ]}
        >
          <Grid
            flat={fullWidth}
            drawCell={drawCell}
            getRowGroup={getRowGroup}
            gridRef={gridRef}
            columns={typesTableColumns}
            createGetCellContent={createGetCellContent}
            currentlyDisplayedRowsRef={currentlyDisplayedRowsRef}
            customRenderers={[
              createRenderTextIconCell({ firstColumnLeftPadding }),
              createRenderChipCell({ firstColumnLeftPadding }),
              renderDataTypeTreeCell,
            ]}
            dataLoading={dataLoading}
            enableCheckboxSelection
            rowMarkerWidth={rowMarkerWidth}
            drawFocusRing={hierarchical}
            preserveCurrentCell={hierarchical}
            firstColumnLeftPadding={firstColumnLeftPadding}
            freezeColumns={tableView.freezeColumns}
            onFreezeLimitChange={tableView.onFreezeLimitChange}
            noResultsContent={emptyStateContent}
            height={
              getRowGroup
                ? maxTableHeight
                : `min(
                ${maxTableHeight},
                calc(
                  ${gridHeaderHeightWithBorder}px +
                  (${displayedRowCount} * ${gridRowHeight}px) +
                  ${gridHorizontalScrollbarHeight}px
                )
              )`
            }
            onSearchClose={() => setShowSearch(false)}
            onSelectedRowsChange={onSelectedRowsChange}
            rows={visibleRows}
            searchValue={searchValue}
            onSearchValueChange={onSearchValueChange}
            onKeyDown={(event) => {
              const [column, index] = event.location ?? [-1, -1];
              const row = visibleRows?.[index];
              // Glide includes the checkbox column in keyboard event locations.
              if (
                column !== 1 ||
                !row?.hierarchy ||
                event.ctrlKey ||
                event.metaKey ||
                event.altKey
              ) {
                return;
              }
              if (event.key === " " && row.hierarchy.hasChildren) {
                event.cancel();
                event.preventDefault();
                toggleRow(row.rowId);
              } else if (event.key === "Enter") {
                event.cancel();
                event.preventDefault();
                pushToSlideStack({ kind: "dataType", itemId: row.typeId });
              }
            }}
            selectedRows={selectedVisibleRows}
            setSort={setSort}
            showSearch={showSearch}
            sort={activeSort}
            sortableColumns={[
              "title",
              "kind",
              "webShortname",
              "archived",
              "lastEdited",
              "lastEditedBy",
            ]}
          />
          {tooltipElement}
        </Box>
      ) : (
        <Box
          height={maxTableHeight}
          sx={fullWidth ? undefined : tableContentSx}
        >
          <TypeGraphVisualizer
            loading={dataLoading && !filteredTypes.length}
            onTypeClick={onTypeClick}
            searchPanel={graphSearchPanel}
            types={filteredTypes}
          />
        </Box>
      )}
    </Box>
  );
};
