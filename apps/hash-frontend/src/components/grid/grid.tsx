import "@glideapps/glide-data-grid/dist/index.css";
import {
  CompactSelection,
  DataEditor,
  GridCellKind,
} from "@glideapps/glide-data-grid";
import { Box, Fade, Stack, Typography, useTheme } from "@mui/material";
import { uniqueId } from "lodash";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { LoadingSpinner } from "@hashintel/design-system";
import { gridRowHeight } from "@local/hash-isomorphic-utils/data-grid";

import {
  getCellHorizontalPadding,
  getCellSearchableText,
  gridHeaderBaseFont,
} from "./utils";
import { ColumnFilterMenu } from "./utils/column-filter-menu";
import {
  ConversionMenu,
  type ConversionTargetsByColumnKey,
} from "./utils/conversion-menu";
import { customGridIcons } from "./utils/custom-grid-icons";
import { getFreezeLimit } from "./utils/freeze-limit";
import { InteractableManager } from "./utils/interactable-manager";
import { overrideCustomRenderers } from "./utils/override-custom-renderers";
import {
  drawGroupHeader,
  groupGridRows,
  groupHeaderCell,
  type RowGroup,
} from "./utils/row-groups";
import { defaultSortRows } from "./utils/sorting";
import { generateInteractableId, useDrawHeader } from "./utils/use-draw-header";
import { useRenderGridPortal } from "./utils/use-render-grid-portal";

import type { ColumnFilter } from "./utils/filtering";
import type { ColumnHeaderPath } from "./utils/interactable-manager/types";
import type { ColumnSort } from "./utils/sorting";
import type { BaseUrl, VersionedUrl } from "@blockprotocol/type-system";
import type {
  DataEditorProps,
  DataEditorRef,
  GridCell,
  GridColumn as LibraryGridColumn,
  GridSelection,
  HeaderClickedEventArgs,
  Highlight,
  Item,
  SizedGridColumn,
  TextCell,
  Theme,
} from "@glideapps/glide-data-grid";
import type { PopperProps } from "@mui/material";
import type {
  Instance as PopperInstance,
  VirtualElement,
} from "@popperjs/core";
import type { MutableRefObject, ReactNode, Ref } from "react";

export type { ConversionTargetsByColumnKey };

export type ColumnKey<C extends SizedGridColumn> = C["id"];

export type GridSort<S extends string> = ColumnSort<S>;

export type GridRow = { rowId: string };

export type SortGridRows<
  Row extends GridRow,
  Column extends SizedGridColumn,
  Sortable extends Column["id"],
> = (rows: Row[], sort: GridSort<Sortable>) => Row[];

export type GridProps<
  Row extends GridRow,
  Column extends SizedGridColumn,
  Sortable extends Column["id"],
> = Omit<
  DataEditorProps,
  | "onColumnResize"
  | "onColumnResizeEnd"
  | "onColumnResizeStart"
  | "columns"
  | "getCellContent"
  | "rows"
  | "onCellEdited"
> & {
  activeConversions?: {
    [columnBaseUrl: BaseUrl]: { dataTypeId: VersionedUrl; title: string };
  } | null;
  columnFilters?: ColumnFilter<ColumnKey<Column>, Row>[];
  columns: Column[];
  conversionTargetsByColumnKey?: ConversionTargetsByColumnKey;
  createGetCellContent: (rows: Row[]) => (cell: Item) => GridCell;
  createOnCellEdited?: (rows: Row[]) => DataEditorProps["onCellEdited"];
  currentlyDisplayedRowsRef?: MutableRefObject<Row[] | null>;
  dataLoading: boolean;
  enableCheckboxSelection?: boolean;
  externallyManagedFiltering?: boolean;
  firstColumnLeftPadding?: number;
  flat?: boolean;
  getRowGroup?: (row: Row) => RowGroup;
  groupsPartiallyLoaded?: boolean;
  onFreezeLimitChange?: (limit: number) => void;
  gridRef?: Ref<DataEditorRef>;
  /**
   * Provide to set an initial sort if sorting state is NOT managed by the parent component.
   */
  initialSort?: GridSort<Sortable>;
  noResultsMessage?: { title: string; description?: string };
  /**
   * Replaces the default "No results found" message, and can hold controls
   * the user interacts with.
   */
  noResultsContent?: ReactNode;
  onConversionTargetSelected?: ({
    columnKey,
    dataTypeId,
  }: {
    columnKey: BaseUrl;
    dataTypeId: VersionedUrl | null;
  }) => void;
  onSelectedRowsChange?: (selectedRows: Row[]) => void;
  preserveCurrentCell?: boolean;
  resizable?: boolean;
  rows?: Row[];
  selectedRows?: Row[];
  sortableColumns?: Sortable[];
  /**
   * Provided if sorting state is managed by the parent component.
   */
  sort?: GridSort<Sortable>;
  /**
   * Provided if sorting state is managed by the parent component.
   */
  setSort?: (sort: GridSort<Sortable>) => void;
  /**
   * If sorts are not externally managed (i.e. sorts and setSorts are not provided), this function can be provided to
   * sort the rows. If it is not provided, a default sorting function will be used, which does a simple comparison
   * assuming column[sortKey] will return a value sortable as a number or string.
   */
  sortRows?: SortGridRows<Row, Column, Sortable>;
};

const emptyRect: ReturnType<VirtualElement["getBoundingClientRect"]> = {
  width: 0,
  height: 0,
  top: 0,
  left: 0,
  bottom: 0,
  right: 0,
  x: 0,
  y: 0,
  toJSON: () => "",
};

export const searchResultHighlightColor = "#fff9e3";

const gridHeaderHeight = 42;

export const gridHeaderHeightWithBorder = gridHeaderHeight + 1;

export const gridHorizontalScrollbarHeight = 17;

export const Grid = <
  Row extends GridRow,
  Column extends SizedGridColumn,
  Sortable extends Column["id"],
>({
  activeConversions,
  createGetCellContent,
  createOnCellEdited,
  columnFilters,
  columns,
  conversionTargetsByColumnKey,
  currentlyDisplayedRowsRef,
  customRenderers,
  dataLoading,
  drawCell,
  drawHeader,
  enableCheckboxSelection = false,
  externallyManagedFiltering,
  firstColumnLeftPadding,
  flat = false,
  getRowGroup,
  groupsPartiallyLoaded = false,
  onFreezeLimitChange,
  gridRef,
  highlightRegions,
  initialSort,
  noResultsContent,
  noResultsMessage,
  onCellClicked,
  onKeyDown,
  onConversionTargetSelected,
  onSearchClose,
  onSearchValueChange,
  searchValue: externalSearchValue,
  onSelectedRowsChange,
  onVisibleRegionChanged,
  preserveCurrentCell = false,
  resizable = true,
  rows,
  selectedRows,
  showSearch,
  sortableColumns,
  sort: externalSort,
  setSort: externalSetSort,
  sortRows,
  ...rest
}: GridProps<Row, Column, Sortable>) => {
  useRenderGridPortal();

  const tableIdRef = useRef(uniqueId("grid"));
  const [columnSizes, setColumnSizes] = useState<Record<string, number>>({});

  const { palette } = useTheme();
  const [hoveredRow, setHoveredRow] = useState<number>();

  const [selection, setSelection] = useState<GridSelection>({
    columns: CompactSelection.empty(),
    rows: CompactSelection.empty(),
  });
  const [currentCellRowId, setCurrentCellRowId] = useState<string>();

  useEffect(() => {
    // delete saved interactables on unmount
    const tableId = tableIdRef.current;
    return () => InteractableManager.deleteInteractables(tableId);
  }, []);

  const [localSort, setLocalSort] = useState<GridSort<Sortable> | undefined>(
    () => {
      const firstSortableColumn = columns.find((column) =>
        sortableColumns?.includes(column.id as Sortable),
      );

      if (firstSortableColumn) {
        return {
          columnKey: firstSortableColumn.id as Sortable,
          direction: "asc",
        };
      }
    },
  );

  const sort = externalSort ?? localSort;
  const setSort = externalSetSort ?? setLocalSort;

  if (initialSort && externalSort) {
    throw new Error(
      "initialSort should not be provided when sort is externally managed",
    );
  }

  if (
    (externalSort && !externalSetSort) ||
    (!externalSort && externalSetSort)
  ) {
    throw new Error(
      "Either both or neither of sort and setSort should be provided",
    );
  }

  useEffect(() => {
    const firstSortableColumn = columns.find((column) =>
      sortableColumns?.includes(column.id as Sortable),
    );

    if (
      initialSort &&
      initialSort.columnKey !== localSort?.columnKey &&
      initialSort.direction !== localSort?.direction
    ) {
      setLocalSort(initialSort);
    } else if (firstSortableColumn && !localSort) {
      setLocalSort({
        columnKey: firstSortableColumn.id as Sortable,
        direction: "asc",
      });
    }
  }, [columns, initialSort, localSort, sortableColumns]);

  const [openFilterColumnKey, setOpenFilterColumnKey] = useState<string>();

  const [openConvertColumnKey, setOpenConvertColumnKey] = useState<string>();

  const handleSortClick = useCallback(
    (columnKey: Sortable) => {
      if (!sort) {
        throw new Error(
          `Sort button was clicked, but there is no active sort. Likely there are no sortable columns. This is an implementation error in the Grid component.`,
        );
      }

      if (sort.columnKey === columnKey) {
        setSort({
          columnKey,
          direction: sort.direction === "asc" ? "desc" : "asc",
        });
      } else {
        setSort({ columnKey, direction: "asc" });
      }
    },
    [sort, setSort],
  );

  const handleFilterClick = useCallback((columnKey: ColumnKey<Column>) => {
    setOpenFilterColumnKey(columnKey);
  }, []);

  const handleConvertClick = useCallback((columnKey: ColumnKey<Column>) => {
    setOpenConvertColumnKey(columnKey);
  }, []);

  const defaultDrawHeader = useDrawHeader({
    activeConversions,
    columns,
    conversionTargetsByColumnKey,
    filters: columnFilters,
    firstColumnLeftPadding,
    onConvertClicked: handleConvertClick,
    onFilterClick: handleFilterClick,
    onSortClick: handleSortClick,
    sort,
    sortableColumns: sortableColumns ?? [],
    tableId: tableIdRef.current,
  });

  const handleHeaderClicked = useCallback(
    (colIndex: number, event: HeaderClickedEventArgs) => {
      const columnHeaderPath: ColumnHeaderPath = `${tableIdRef.current}-${colIndex}`;

      /**
       * When the header is clicked, we need to notify the interactable manager
       * so that the relevant interactables can be notified of the click.
       */
      InteractableManager.handleClick(columnHeaderPath, {
        posX: event.localEventX,
        posY: event.localEventY,
      });
    },
    [],
  );

  const filteredRows = useMemo<Row[] | undefined>(() => {
    if (externallyManagedFiltering) {
      return rows;
    }

    if (rows) {
      if (!columnFilters) {
        return rows;
      }

      return rows.filter((row) => {
        for (const columnFilter of columnFilters) {
          if (columnFilter.isRowFiltered(row)) {
            return false;
          }
        }
        return true;
      });
    }
  }, [externallyManagedFiltering, rows, columnFilters]);

  const sortedRows = useMemo<Row[] | undefined>(() => {
    if (externalSort) {
      return filteredRows;
    }

    if (filteredRows) {
      if (!localSort) {
        return filteredRows;
      }

      const sortRowFn = sortRows ?? defaultSortRows;

      return sortRowFn(filteredRows, localSort);
    }
  }, [externalSort, filteredRows, localSort, sortRows]);

  const [localSearchValue, setLocalSearchValue] = useState("");
  const searchValue = externalSearchValue ?? localSearchValue;
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  const searching = !!(showSearch && searchValue);
  const grouping = useMemo(
    () =>
      sortedRows?.length && getRowGroup
        ? groupGridRows(
            sortedRows,
            getRowGroup,
            searching ? new Set() : collapsedGroups,
          )
        : undefined,
    [sortedRows, getRowGroup, searching, collapsedGroups],
  );
  const sortedAndFilteredRows = grouping?.rows ?? sortedRows;
  const toggleGroup = (key: string) => {
    setCollapsedGroups((previous) => {
      const next = new Set(previous);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };
  const setSearchValue = useCallback(
    (value: string) => {
      setLocalSearchValue(value);
      onSearchValueChange?.(value);
    },
    [onSearchValueChange],
  );

  /**
   * Search supplied to glide in place of its built-in cell-by-cell search.
   * instead replacing it with a row-by-row search.
   */
  const { searchResults, searchHighlightRegions } = useMemo<{
    searchResults: Item[];
    searchHighlightRegions: Highlight[];
  }>(() => {
    if (!showSearch || !searchValue || !sortedAndFilteredRows?.length) {
      return { searchResults: [], searchHighlightRegions: [] };
    }

    const getCellContent = createGetCellContent(sortedAndFilteredRows);
    const lowercaseSearchValue = searchValue.toLowerCase();
    const columnOffset = enableCheckboxSelection ? 1 : 0;

    const matchingRows: Item[] = [];
    const furtherMatchingCells: Highlight[] = [];
    for (
      let rowIndex = 0;
      rowIndex < sortedAndFilteredRows.length;
      rowIndex++
    ) {
      let rowAlreadyMatched = false;
      const displayIndex = grouping?.displayIndexes[rowIndex] ?? rowIndex;

      for (let columnIndex = 0; columnIndex < columns.length; columnIndex++) {
        const searchableText = getCellSearchableText(
          getCellContent([columnIndex, rowIndex]),
        );

        if (searchableText?.toLowerCase().includes(lowercaseSearchValue)) {
          if (rowAlreadyMatched) {
            furtherMatchingCells.push({
              color: searchResultHighlightColor,
              range: { x: columnIndex, y: displayIndex, width: 1, height: 1 },
              style: "no-outline",
            });
          } else {
            matchingRows.push([columnIndex + columnOffset, displayIndex]);
            rowAlreadyMatched = true;
          }
        }
      }
    }

    return {
      searchResults: matchingRows,
      searchHighlightRegions: furtherMatchingCells,
    };
  }, [
    columns.length,
    createGetCellContent,
    enableCheckboxSelection,
    grouping,
    searchValue,
    showSearch,
    sortedAndFilteredRows,
  ]);

  const combinedHighlightRegions = useMemo<Highlight[] | undefined>(() => {
    const combined = [...(highlightRegions ?? []), ...searchHighlightRegions];
    return combined.length > 0 ? combined : undefined;
  }, [highlightRegions, searchHighlightRegions]);

  const handleSearchClose = useCallback(() => {
    setSearchValue("");
    onSearchClose?.();
  }, [onSearchClose, setSearchValue]);

  const gridSelection = useMemo(() => {
    let current = selection.current;
    if (preserveCurrentCell && current) {
      const rowIndex =
        sortedAndFilteredRows?.findIndex(
          (row) => row.rowId === currentCellRowId,
        ) ?? -1;
      current =
        rowIndex < 0
          ? undefined
          : {
              cell: [current.cell[0], rowIndex],
              range: { x: current.cell[0], y: rowIndex, width: 1, height: 1 },
              rangeStack: [],
            };
    }
    if (sortedAndFilteredRows && selectedRows) {
      if (grouping) {
        return {
          ...selection,
          current,
          rows: grouping.selectedIndexes(selectedRows),
        };
      }
      let mergedRowSelection = CompactSelection.empty();

      for (const selectedRow of selectedRows) {
        const selectedRowIndex = sortedAndFilteredRows.findIndex(
          (row) => row.rowId === selectedRow.rowId,
        );

        if (selectedRowIndex !== -1) {
          mergedRowSelection = mergedRowSelection.add(selectedRowIndex);
        }
      }

      return {
        ...selection,
        current,
        rows: mergedRowSelection,
      };
    }

    return { ...selection, current };
  }, [
    selection,
    grouping,
    sortedAndFilteredRows,
    selectedRows,
    preserveCurrentCell,
    currentCellRowId,
  ]);

  const gridTheme: Partial<Theme> = useMemo(
    () => ({
      bgHeader: flat ? palette.gray[20] : palette.white,
      borderColor: palette.gray[20],
      headerBottomBorderColor: palette.gray[20],
      horizontalBorderColor: flat ? palette.gray[20] : "transparent",
      accentColor: palette.blue[70],
      textHeader: palette.gray[80],
      textDark: palette.gray[80],
      bgHeaderHasFocus: flat ? palette.gray[20] : "transparent",
      textBubble: palette.gray[70],
      bgBubble: palette.gray[20],
      accentLight: "transparent", // cell highlight color
      bgSearchResult: searchResultHighlightColor,
      bgHeaderHovered: flat ? palette.gray[30] : palette.white,
      cellHorizontalPadding: getCellHorizontalPadding(),
      baseFontStyle: "500 14px Inter",
      headerFontStyle: gridHeaderBaseFont,
      editorFontSize: "14px",
      fgIconHeader: palette.gray[80],
    }),
    [flat, palette],
  );

  const getRowThemeOverride = useCallback<
    NonNullable<DataEditorProps["getRowThemeOverride"]>
  >(
    (row) => {
      if (grouping?.headers.has(row)) {
        return {
          bgCell: row === hoveredRow ? palette.gray[20] : palette.gray[10],
        };
      }
      if (row === hoveredRow) {
        return {
          bgCell: palette.gray[10],
        };
      }
    },
    [grouping, hoveredRow, palette],
  );

  const overriddenCustomRenderers = useMemo(
    () => overrideCustomRenderers(customRenderers, tableIdRef),
    [customRenderers],
  );

  const handleVisibleRegionChanged = useCallback<
    NonNullable<DataEditorProps["onVisibleRegionChanged"]>
  >(
    (...args) => {
      const range = args[0];
      const deleteBeforeRow = range.y;
      const deleteAfterRow = range.y + range.height;

      InteractableManager.deleteInteractables(tableIdRef.current, {
        deleteBeforeRow,
        deleteAfterRow,
      });

      onVisibleRegionChanged?.(...args);
    },
    [onVisibleRegionChanged],
  );

  const handleColumnResize = useCallback(
    (column: LibraryGridColumn, newSize: number) => {
      setColumnSizes((prevColumnSizes) => {
        return {
          ...prevColumnSizes,
          [column.id]: newSize,
        };
      });
    },
    [],
  );

  const resizedColumns = useMemo<
    (SizedGridColumn & { width: number })[]
  >(() => {
    return columns.map((col) => {
      return { ...col, width: columnSizes[col.id] ?? col.width };
    });
  }, [columns, columnSizes]);

  // Blank cells — the empty-state message is shown in a DOM overlay instead
  const getSkeletonCellContent = useCallback(
    (): TextCell => ({
      kind: GridCellKind.Text,
      displayData: "",
      data: "",
      allowOverlay: false,
    }),
    [],
  );

  const getCellContent = useMemo(() => {
    if (!sortedAndFilteredRows?.length) {
      return getSkeletonCellContent;
    }
    const getDataCell = createGetCellContent(sortedAndFilteredRows);
    if (!grouping) {
      return getDataCell;
    }
    return ([col, row]: Item) => {
      const header = grouping.headers.get(row);
      if (header) {
        return groupHeaderCell(header, columns.length, groupsPartiallyLoaded);
      }
      const index = grouping.dataIndexes[row];
      return index === undefined
        ? getSkeletonCellContent()
        : getDataCell([col, index]);
    };
  }, [
    sortedAndFilteredRows,
    getSkeletonCellContent,
    createGetCellContent,
    grouping,
    columns.length,
    groupsPartiallyLoaded,
  ]);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const markerWidth = enableCheckboxSelection ? (rest.rowMarkerWidth ?? 0) : 0;
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper || !onFreezeLimitChange) {
      return;
    }

    const observer = new ResizeObserver(() => {
      onFreezeLimitChange(
        getFreezeLimit(resizedColumns, wrapper.clientWidth - markerWidth),
      );
    });
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [markerWidth, onFreezeLimitChange, resizedColumns]);
  const scrollWrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!scrollWrapperRef.current) {
      const setScrollWrapperState = () => {
        if (wrapperRef.current) {
          const mountedScrollWrapper =
            wrapperRef.current.querySelector(".dvn-scroller");

          if (mountedScrollWrapper) {
            scrollWrapperRef.current = mountedScrollWrapper as HTMLDivElement;
          } else if (!scrollWrapperRef.current) {
            setTimeout(() => {
              setScrollWrapperState();
            }, 50);
          }
        }
      };

      setScrollWrapperState();
    }
  }, []);

  const popperRef = useRef<PopperInstance>(null);

  const openFilterColumn = useMemo(
    () =>
      openFilterColumnKey
        ? columnFilters?.find(
            ({ columnKey }) => columnKey === openFilterColumnKey,
          )
        : undefined,
    [openFilterColumnKey, columnFilters],
  );

  const filterIconVirtualElement = useMemo<PopperProps["anchorEl"]>(
    () => ({
      getBoundingClientRect: () => {
        if (!openFilterColumnKey) {
          return emptyRect;
        }

        const columnIndex = columns.findIndex(
          ({ id }) => id === openFilterColumnKey,
        );

        /**
         * We need to obtain the most recent version of the interactable,
         * as the user might have scrolled horizontally since the last
         * call to `getBoundingClientRect`.
         */
        const interactable = InteractableManager.getInteractable(
          `${tableIdRef.current}-${columnIndex}`,
          generateInteractableId("filter", openFilterColumnKey),
        );

        if (!interactable) {
          return emptyRect;
        }

        const { y: wrapperYPosition, x: wrapperXPosition } =
          wrapperRef.current!.getBoundingClientRect();

        const left =
          wrapperXPosition + interactable.posRelativeToVisibleGridArea.left;

        const top =
          interactable.posRelativeToVisibleGridArea.top + wrapperYPosition;

        return {
          width: 0,
          height: 0,
          ...interactable.posRelativeToVisibleGridArea,
          left,
          top,
          x: left,
          y: top,
          toJSON: () => "",
        };
      },
    }),
    [columns, openFilterColumnKey],
  );

  const conversionMenuVirtualElement = useMemo<PopperProps["anchorEl"]>(
    () => ({
      getBoundingClientRect: () => {
        if (!openConvertColumnKey) {
          return emptyRect;
        }

        const columnIndex = columns.findIndex(
          ({ id }) => id === openConvertColumnKey,
        );

        /**
         * We need to obtain the most recent version of the interactable,
         * as the user might have scrolled horizontally since the last
         * call to `getBoundingClientRect`.
         */
        const interactable = InteractableManager.getInteractable(
          `${tableIdRef.current}-${columnIndex}`,
          generateInteractableId("convert", openConvertColumnKey),
        );

        if (!interactable) {
          return emptyRect;
        }

        const { y: wrapperYPosition, x: wrapperXPosition } =
          wrapperRef.current!.getBoundingClientRect();

        const left =
          wrapperXPosition + interactable.posRelativeToVisibleGridArea.left;

        const top =
          interactable.posRelativeToVisibleGridArea.top + wrapperYPosition;

        return {
          width: 0,
          height: 0,
          ...interactable.posRelativeToVisibleGridArea,
          left,
          top,
          x: left,
          y: top,
          toJSON: () => "",
        };
      },
    }),
    [columns, openConvertColumnKey],
  );

  if (currentlyDisplayedRowsRef && sortedAndFilteredRows) {
    /**
     * This allows the parent component to be aware of the currently displayed rows
     * with filtering and sorting applied, after the render function has been called.
     * We may want to look into alternative ways of the parent becoming aware of the
     * column filter state in the future, but it's simplest to keep this encapsulated
     * in the `Grid` component for now.
     */
    // eslint-disable-next-line no-param-reassign
    currentlyDisplayedRowsRef.current = sortedAndFilteredRows;
  }

  return (
    <Box
      ref={wrapperRef}
      sx={{
        position: "relative",
        overflow: "hidden",
        ...(!flat && {
          borderBottomLeftRadius: "6px",
          borderBottomRightRadius: "6px",
          boxShadow: "0px 1px 5px 0px rgba(27, 33, 40, 0.07)",
        }),
      }}
    >
      <ColumnFilterMenu
        anchorEl={filterIconVirtualElement}
        columnFilter={openFilterColumn}
        key={openFilterColumnKey}
        onClose={() => setOpenFilterColumnKey(undefined)}
        open={!!openFilterColumn}
        placement="bottom-start"
        popperRef={popperRef}
        transition
      />
      {conversionTargetsByColumnKey && onConversionTargetSelected && (
        <ConversionMenu
          activeConversion={
            activeConversions?.[openConvertColumnKey as BaseUrl] ?? null
          }
          anchorEl={conversionMenuVirtualElement}
          columnKey={openConvertColumnKey}
          conversionTargetsByColumnKey={conversionTargetsByColumnKey}
          key={openConvertColumnKey}
          onClose={() => setOpenConvertColumnKey(undefined)}
          open={!!openConvertColumnKey}
          onSelectConversionTarget={(dataTypeId) => {
            if (!openConvertColumnKey) {
              return;
            }

            onConversionTargetSelected({
              columnKey: openConvertColumnKey as BaseUrl,
              dataTypeId,
            });
            setOpenConvertColumnKey(undefined);
          }}
          placement="bottom-start"
          transition
        />
      )}

      <DataEditor
        cellActivationBehavior="single-click"
        columnSelect="none"
        columns={resizedColumns}
        customRenderers={overriddenCustomRenderers}
        drawCell={
          grouping
            ? (args, draw) => {
                const header = grouping.headers.get(args.row);
                if (header) {
                  drawGroupHeader(args, header, groupsPartiallyLoaded);
                } else {
                  draw();
                }
              }
            : drawCell
        }
        drawFocusRing={false}
        drawHeader={drawHeader ?? defaultDrawHeader}
        getCellContent={getCellContent}
        getCellsForSelection
        getRowThemeOverride={getRowThemeOverride}
        gridSelection={gridSelection}
        headerHeight={gridHeaderHeight}
        headerIcons={customGridIcons}
        highlightRegions={combinedHighlightRegions}
        maxColumnWidth={1000}
        onCellEdited={
          sortedAndFilteredRows
            ? createOnCellEdited?.(sortedAndFilteredRows)
            : undefined
        }
        onColumnResize={resizable ? handleColumnResize : undefined}
        onCellClicked={
          grouping
            ? (cell, event) => {
                const header = grouping.headers.get(cell[1]);
                if (header && cell[0] >= 0 && !searching) {
                  event.preventDefault();
                  toggleGroup(header.key);
                }
              }
            : onCellClicked
        }
        onKeyDown={
          grouping
            ? (event) => {
                const header =
                  event.location && grouping.headers.get(event.location[1]);
                if (
                  header &&
                  !searching &&
                  (event.key === "Enter" || event.key === " ")
                ) {
                  event.preventDefault();
                  event.cancel();
                  toggleGroup(header.key);
                }
              }
            : onKeyDown
        }
        onGridSelectionChange={(newSelection) => {
          setSelection(newSelection);
          if (grouping) {
            onSelectedRowsChange?.(
              grouping.selectedRows(
                selectedRows ?? [],
                gridSelection.rows,
                newSelection.rows,
              ),
            );
            return;
          }
          setCurrentCellRowId(
            newSelection.current
              ? sortedAndFilteredRows?.[newSelection.current.cell[1]]?.rowId
              : undefined,
          );

          if (onSelectedRowsChange && sortedAndFilteredRows) {
            newSelection.rows.toArray();
            const updatedSelectedRows = sortedAndFilteredRows.filter(
              (_, rowIndex) => newSelection.rows.hasIndex(rowIndex),
            );

            onSelectedRowsChange(updatedSelectedRows);
          }
        }}
        onHeaderClicked={handleHeaderClicked}
        onItemHovered={({ location: [_colIndex, rowIndex], kind }) => {
          setHoveredRow(kind === "cell" ? rowIndex : undefined);
        }}
        onSearchClose={handleSearchClose}
        onSearchValueChange={setSearchValue}
        onVisibleRegionChanged={handleVisibleRegionChanged}
        rangeSelect="cell"
        ref={gridRef}
        rowHeight={gridRowHeight}
        rows={
          grouping?.dataIndexes.length ??
          Math.max(1, sortedAndFilteredRows?.length ?? 0)
        }
        searchResults={searchResults}
        searchValue={searchValue}
        showSearch={showSearch}
        smoothScrollX
        smoothScrollY
        theme={gridTheme}
        verticalBorder={
          typeof rest.verticalBorder === "undefined"
            ? (columnNumber) =>
                enableCheckboxSelection ? columnNumber !== 0 : true
            : (columnNumber) => {
                const defaultValue =
                  typeof rest.verticalBorder === "function"
                    ? rest.verticalBorder(columnNumber)
                    : rest.verticalBorder!;

                return enableCheckboxSelection
                  ? columnNumber !== 0 || defaultValue
                  : defaultValue;
              }
        }
        {...(enableCheckboxSelection
          ? {
              rowMarkers: "checkbox",
              rowSelectionMode: "multi",
            }
          : {})}
        {...rest}
        /**
         * icons defined via `headerIcons` are available to be drawn using
         * glide's `spriteManager.drawSprite`,
         * which will be used to draw svg icons inside custom cells
         */
        width="100%"
      />
      {(sortedAndFilteredRows?.length ?? 0) === 0 && (
        /**
         * Painted over the grid body so the vertical column borders and the
         * skeleton row are hidden while the canvas-drawn header stays as-is.
         */
        <Fade in timeout={150}>
          <Stack
            sx={{
              alignItems: "center",
              backgroundColor: palette.white,
              bottom: 0,
              left: 0,
              pointerEvents: "none",
              position: "absolute",
              right: 0,
              top: gridHeaderHeightWithBorder,
              zIndex: 1,
            }}
          >
            <Box sx={{ flexGrow: 2 }} />
            {dataLoading ? (
              /* Delayed so sub-300ms fetches never flash a spinner */
              <Fade in style={{ transitionDelay: "300ms" }} timeout={150}>
                <Stack
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: "center" }}
                >
                  <LoadingSpinner color={palette.gray[60]} size={16} />
                  <Typography
                    sx={{
                      color: palette.gray[60],
                      fontSize: 14,
                      fontWeight: 500,
                    }}
                  >
                    Loading...
                  </Typography>
                </Stack>
              </Fade>
            ) : noResultsContent ? (
              <Box sx={{ pointerEvents: "auto" }}>{noResultsContent}</Box>
            ) : (
              <Stack sx={{ alignItems: "center" }}>
                <Typography
                  sx={{
                    color: palette.gray[80],
                    fontSize: 16,
                    fontWeight: 600,
                    lineHeight: "24px",
                  }}
                >
                  {noResultsMessage?.title ?? "No results found"}
                </Typography>
                {noResultsMessage?.description && (
                  <Typography
                    sx={{
                      color: palette.gray[60],
                      fontSize: 14,
                      fontWeight: 500,
                      mt: 0.75,
                    }}
                  >
                    {noResultsMessage.description}
                  </Typography>
                )}
              </Stack>
            )}
            <Box sx={{ flexGrow: 3 }} />
          </Stack>
        </Fade>
      )}
    </Box>
  );
};
