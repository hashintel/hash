/**
 * The Definitions list: every definition of the active net as a cell in the
 * left dock — places, transitions, token types, differential equations and
 * parameters — searchable, in document or topological order, filtered by
 * kind. With inline editing a selected cell opens into its editor, code
 * included; a cell can be sent to the Properties panel instead, which pins the
 * panel to it. The selection is the editor's, shared with the canvas, which
 * rings what a selected definition reads or is read by and glides to it.
 */

import { use, useEffect, useEffectEvent, useRef, useState } from "react";

import {
  Button,
  Menu,
  TextInput,
  type MenuItem,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { ActiveNetContext } from "../../../../../../react/state/active-net-context";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { usePropertiesTarget } from "../../../../../../react/state/use-selection";
import { UserSettingsContext } from "../../../../../../react/state/user-settings-context";
import { useDock } from "../../../../../dock/dock-context";
import { focusLands } from "../../../../../worksheet/focus-flow";
import { FocusRoot, FocusStack } from "../../../../../worksheet/focus-stack";
import { useFocusStops } from "../../../../../worksheet/use-focus-stops";
import {
  CELL_KIND_PLURAL_LABELS,
  CELL_KINDS,
} from "../../../../Notebook/cell-kinds";
import { layoutNetGraph } from "../../../../Notebook/net-graph-layout";
import {
  cellBodyParts,
  NotebookCell,
  partStopId,
} from "../../../../Notebook/notebook-cell";
import {
  buildConnectionIndex,
  buildDependentCounts,
  buildNetGraph,
  buildNotebookCells,
  cellName,
  cellToSelectionItem,
  fuzzyMatchName,
} from "../../../../Notebook/notebook-model";
import { orderCellsTopologically } from "../../../../Notebook/notebook-order";
import { usePetrinautPresentation } from "../../../../shared/presentation-context";
import { useAddDifferentialEquationAction } from "./entities-tree/add-differential-equation-action";
import { useAddParameterAction } from "./entities-tree/add-parameter-action";
import { useAddTypeAction } from "./entities-tree/add-type-action";

import type { FocusStop } from "../../../../../worksheet/use-focus-stops";
import type { NotebookCell as NotebookCellModel } from "../../../../Notebook/notebook-model";
import type { SelectionItem } from "@hashintel/petrinaut-core";

const containerStyle = css({
  display: "flex",
  flexDirection: "column",
  height: "full",
  minHeight: "[0]",
});

const searchBarStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flexShrink: 0,
  paddingX: "2",
  paddingY: "1.5",
  borderBottomWidth: "[1px]",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.a20",
});

const searchInputStyle = css({
  flex: "[1]",
  minWidth: "[0]",
});

const matchCountStyle = css({
  fontSize: "xs",
  color: "neutral.s80",
  whiteSpace: "nowrap",
});

const cellListStyle = css({
  flex: "[1]",
  minHeight: "[0]",
  overflowY: "auto",
  padding: "1",
});

const emptyStyle = css({
  padding: "3",
  fontSize: "sm",
  color: "neutral.s65",
});

/** The Definitions list has a cell for every selectable item but these. */
const hasCell = (item: SelectionItem): boolean =>
  item.type !== "arc" && item.type !== "componentInstance";

const DefinitionsListContent: React.FC = () => {
  const { activeNet } = use(ActiveNetContext);
  const {
    selection,
    selectItem,
    setHoveredItem,
    clearHoveredItem,
    setPinnedPropertiesItem,
  } = use(EditorContext);
  const { definitionEditing, definitionsOrder, hiddenDefinitionKinds } =
    use(UserSettingsContext);
  const dock = useDock();
  const propertiesTarget = usePropertiesTarget();
  const inline = definitionEditing === "inline";

  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [searchQuery, setSearchQuery] = useState("");

  const documentCells = buildNotebookCells(activeNet);
  const connectionIndex = buildConnectionIndex(activeNet);
  const dependentCounts = buildDependentCounts(connectionIndex);

  // The topological list follows the diagram's default layer order, with
  // declarations inlined before their first user.
  const cells =
    definitionsOrder === "document"
      ? documentCells
      : orderCellsTopologically(
          documentCells,
          layoutNetGraph(buildNetGraph(activeNet)).nodes.map(({ id }) => id),
          connectionIndex,
        );
  const hiddenKinds = new Set<string>(hiddenDefinitionKinds);
  const visibleCells = cells.filter(({ kind }) => !hiddenKinds.has(kind));

  const query = searchQuery.trim();
  const matchesById = new Map<string, number[]>();
  if (query !== "") {
    for (const cell of visibleCells) {
      const match = fuzzyMatchName(query, cellName(cell));
      if (match !== null) {
        matchesById.set(cell.id, match);
      }
    }
  }
  const isSearching = query !== "";
  // The rows arrows walk and the search box steps through: every visible
  // cell, narrowed to the matches while a search is active.
  const navigableCells = isSearching
    ? visibleCells.filter(({ id }) => matchesById.has(id))
    : visibleCells;

  // A single selection can be something the list has no cell for (an arc, a
  // component instance), so the list keys off the resolved cell.
  const selectedItemId =
    selection.size === 1 ? [...selection.values()][0]!.id : null;
  const selectedCell =
    selectedItemId === null
      ? undefined
      : cells.find(({ id }) => id === selectedItemId);
  const selectedId = selectedCell?.id ?? null;

  // With inline editing, the selected cell is the editing surface, so it
  // opens as the selection moves; a cell the user closed stays closed until
  // the selection comes back to it.
  const [openedForSelection, setOpenedForSelection] = useState(selectedId);
  if (selectedId !== openedForSelection) {
    setOpenedForSelection(selectedId);
    if (inline && selectedId !== null && !expandedIds.has(selectedId)) {
      setExpandedIds(new Set(expandedIds).add(selectedId));
    }
  }

  // The Properties panel owns the code documents of the item it shows.
  const panelItemId =
    propertiesTarget.kind === "single" && dock.state.isAvailable("properties")
      ? propertiesTarget.item.id
      : null;
  const revealProperties = () => dock.actions.revealView("properties");

  const contentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // The cell list is one member of the worksheet focus flow: each navigable
  // row is a full-width stop, followed by its body parts while it is
  // expanded — so vertical arrows walk exactly what is on screen, and the
  // whole list is a single roving tab stop. A part line with several cells
  // (an arc's place, weight and type) is a sparse stop whose cells
  // horizontal arrows walk individually.
  const rowStops: FocusStop[] = navigableCells.flatMap((cell) => [
    { id: cell.id, kind: "full" as const },
    ...(inline && expandedIds.has(cell.id)
      ? cellBodyParts(cell, activeNet).map((part): FocusStop => {
          const stopId = partStopId(cell.id, part.id);
          return part.columns > 1
            ? {
                id: stopId,
                kind: "sparse",
                columns: Array.from({ length: part.columns }, (_, at) => at),
              }
            : { id: stopId, kind: "full" };
        })
      : []),
  ]);
  const maxPartColumns = Math.max(
    1,
    ...rowStops.map((stop) =>
      stop.kind === "sparse" ? stop.columns.length : 1,
    ),
  );
  const listFocus = useFocusStops({
    stops: rowStops,
    columnCount: maxPartColumns,
    focusTarget: ({ stopId, column }) => {
      const content = contentRef.current;
      if (!content) {
        return false;
      }
      const escaped = CSS.escape(stopId);
      // A declared column with no matching cell (or column 0 on a full-width
      // part, which carries no column attribute) falls back to the line's
      // first focusable element.
      const target =
        (typeof column === "number"
          ? content.querySelector<HTMLElement>(
              `[data-cell-part="${escaped}"][data-part-column="${String(column)}"]`,
            )
          : null) ??
        content.querySelector<HTMLElement>(
          `[data-cell-row="${escaped}"], [data-cell-part="${escaped}"]`,
        );
      return focusLands(target);
    },
  });

  // Scrolling is the DOM's: the selected cell comes into view when the
  // selection lands on it from elsewhere.
  const revealedSelectionRef = useRef<string | null>(null);
  useEffect(() => {
    if (selectedId === revealedSelectionRef.current) {
      return;
    }
    revealedSelectionRef.current = selectedId;
    if (selectedId === null) {
      return;
    }
    contentRef.current
      ?.querySelector(`[data-cell-id="${CSS.escape(selectedId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const setCellExpanded = (cellId: string, expanded: boolean) => {
    setExpandedIds((previous) => {
      const next = new Set(previous);
      if (expanded) {
        next.add(cellId);
      } else {
        next.delete(cellId);
      }
      return next;
    });
  };

  const focusRowElement = (cellId: string): boolean => {
    const row = contentRef.current?.querySelector<HTMLElement>(
      `[data-cell-row="${CSS.escape(cellId)}"]`,
    );
    row?.focus({ preventScroll: true });
    return row !== null && row !== undefined;
  };

  const selectCell = (
    cell: NotebookCellModel,
    options?: { focus?: boolean },
  ) => {
    selectItem(cellToSelectionItem(cell));
    if (options?.focus) {
      focusRowElement(cell.id);
    }
  };

  /** Shows the definition in the Properties panel and keeps it there. */
  const openInPanel = (cell: NotebookCellModel) => {
    const item = cellToSelectionItem(cell);
    selectItem(item);
    setPinnedPropertiesItem(item);
    revealProperties();
  };

  /**
   * Step the selection to the next/previous navigable cell without moving
   * focus, so arrows work from the search box while typing continues.
   * Wraps around at both ends.
   */
  const stepSelection = (direction: 1 | -1) => {
    if (navigableCells.length === 0) {
      return;
    }
    const currentIndex = navigableCells.findIndex(
      ({ id }) => id === selectedId,
    );
    const nextIndex =
      currentIndex === -1
        ? direction === 1
          ? 0
          : navigableCells.length - 1
        : (currentIndex + direction + navigableCells.length) %
          navigableCells.length;
    selectCell(navigableCells[nextIndex]!);
  };

  const focusSearch = () => {
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  };

  return (
    <div className={containerStyle}>
      <div className={searchBarStyle}>
        <TextInput
          className={searchInputStyle}
          size="sm"
          value={searchQuery}
          onChange={(value) => setSearchQuery(value)}
          placeholder={`Search definitions… ("/" to focus)`}
          prefix={{ iconName: "search" }}
          clearable
          inputRef={searchInputRef}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              stepSelection(1);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              stepSelection(-1);
            } else if (event.key === "Enter") {
              event.preventDefault();
              const firstMatch = visibleCells.find(({ id }) =>
                matchesById.has(id),
              );
              if (firstMatch) {
                selectCell(firstMatch, { focus: true });
              }
            } else if (event.key === "Escape") {
              setSearchQuery("");
              (event.target as HTMLElement).blur();
            }
          }}
        />
        {isSearching && (
          <span className={matchCountStyle}>
            {matchesById.size} match{matchesById.size === 1 ? "" : "es"}
          </span>
        )}
      </div>
      <div
        ref={(element) => {
          contentRef.current = element;
          listFocus.attach(element);
        }}
        className={cellListStyle}
      >
        {cells.length === 0 ? (
          <div className={emptyStyle}>
            This net is empty — add places and transitions on the canvas, or
            token types, equations and parameters from the ⋯ menu.
          </div>
        ) : visibleCells.length === 0 ? (
          <div className={emptyStyle}>
            Every kind is hidden — show one from the ⋯ menu.
          </div>
        ) : (
          visibleCells.map((cell) => (
            <NotebookCell
              key={cell.id}
              net={activeNet}
              cell={cell}
              layout="narrow"
              expandable={inline}
              isSelected={cell.id === selectedId}
              isExpanded={expandedIds.has(cell.id)}
              isDimmed={isSearching && !matchesById.has(cell.id)}
              nameMatchIndices={matchesById.get(cell.id) ?? null}
              dependentCount={dependentCounts.get(cell.id)}
              onSelect={() => selectCell(cell)}
              onSetExpanded={(expanded) => setCellExpanded(cell.id, expanded)}
              onHoverChange={(hovered) => {
                if (hovered) {
                  setHoveredItem(cellToSelectionItem(cell));
                } else {
                  clearHoveredItem();
                }
              }}
              rowAction={
                inline ? (
                  <Button
                    size="xxs"
                    variant="ghost"
                    iconName="externalLink"
                    aria-label="Open in Properties panel"
                    tooltip="Open in Properties panel"
                    onClick={(event) => {
                      event.stopPropagation();
                      openInPanel(cell);
                    }}
                  />
                ) : undefined
              }
              rowFocus={{
                tabIndex: listFocus.tabIndexFor({
                  stopId: cell.id,
                  column: 0,
                }),
                onFocus: () => {
                  listFocus.onFocusTarget({ stopId: cell.id, column: 0 });
                  selectCell(cell);
                },
                onNavigate: listFocus.onKeyDown({
                  stopId: cell.id,
                  column: 0,
                }),
              }}
              bodyParts={{
                stopIdFor: (partId) => partStopId(cell.id, partId),
                focusFor: (partId, column = 0) => {
                  const stopId = partStopId(cell.id, partId);
                  return {
                    tabIndex: listFocus.tabIndexFor({ stopId, column }),
                    onFocus: () => {
                      listFocus.onFocusTarget({ stopId, column });
                      selectCell(cell);
                    },
                    onNavigate: listFocus.onKeyDown({ stopId, column }),
                  };
                },
                navigateToCell: (cellId) => {
                  const target = cells.find(({ id }) => id === cellId);
                  if (target) {
                    selectCell(target, { focus: true });
                  }
                },
                codeHost: panelItemId === cell.id ? "panel" : "cell",
                revealCodeHost: revealProperties,
              }}
              onFocusSearch={focusSearch}
            />
          ))
        )}
      </div>
    </div>
  );
};

export const DefinitionsList: React.FC = () => (
  // The stack must sit above the component whose hooks join the flow: a
  // hook reads the context of its own component's position.
  <FocusRoot>
    <FocusStack axis="vertical">
      <DefinitionsListContent />
    </FocusStack>
  </FocusRoot>
);

/**
 * The list's menu: the order it follows, the kinds it shows, and new token
 * types, equations and parameters — the definitions the canvas cannot add.
 */
export const DefinitionsHeaderAction: React.FC = () => {
  const {
    definitionsOrder,
    setDefinitionsOrder,
    hiddenDefinitionKinds,
    setHiddenDefinitionKinds,
  } = use(UserSettingsContext);
  const presentation = usePetrinautPresentation();
  const addType = useAddTypeAction();
  const addEquation = useAddDifferentialEquationAction();
  const addParameter = useAddParameterAction();

  const hidden = new Set<string>(hiddenDefinitionKinds);
  const toggleKind = (kind: (typeof CELL_KINDS)[number]) =>
    setHiddenDefinitionKinds(
      hidden.has(kind)
        ? hiddenDefinitionKinds.filter((candidate) => candidate !== kind)
        : [...hiddenDefinitionKinds, kind],
    );

  const items: Array<{ id: string; label: string; items: MenuItem[] }> = [
    {
      id: "order",
      label: "Order",
      items: [
        {
          id: "order-document",
          text: "Document",
          selected: definitionsOrder === "document",
          onClick: () => setDefinitionsOrder("document"),
        },
        {
          id: "order-topological",
          text: "Topological",
          selected: definitionsOrder === "topological",
          onClick: () => setDefinitionsOrder("topological"),
        },
      ],
    },
    {
      id: "kinds",
      label: "Show",
      items: CELL_KINDS.map((kind) => ({
        id: `kind-${kind}`,
        text: CELL_KIND_PLURAL_LABELS[kind],
        selected: !hidden.has(kind),
        onClick: () => toggleKind(kind),
      })),
    },
    ...(presentation.showMutationActions
      ? [
          {
            id: "new",
            label: "New",
            items: [
              {
                id: "new-type",
                text: "Token type",
                disabled: addType.disabled,
                onClick: addType.run,
              },
              {
                id: "new-equation",
                text: "Differential equation",
                disabled: addEquation.disabled,
                onClick: addEquation.run,
              },
              {
                id: "new-parameter",
                text: "Parameter",
                disabled: addParameter.disabled,
                onClick: addParameter.run,
              },
            ],
          },
        ]
      : []),
  ];

  return (
    <Menu
      trigger={
        <Button
          aria-label="Definitions options"
          tooltip="Order, kinds shown, new definitions"
          size="xxs"
          variant="ghost"
          iconName="ellipsis"
        />
      }
      items={items}
      position="bottom-end"
    />
  );
};

/**
 * With inline editing, a definition selected anywhere — on the canvas, in
 * Search, in Diagnostics — brings the Definitions list to the front, the way
 * the Properties panel comes forward when definitions are edited there.
 */
export const RevealDefinitionsOnSelection: React.FC = () => {
  const { selection } = use(EditorContext);
  const { definitionEditing } = use(UserSettingsContext);
  const dock = useDock();

  const single = selection.size === 1 ? [...selection.values()][0]! : null;
  const revealFor =
    single !== null && definitionEditing === "inline" && hasCell(single)
      ? single.id
      : null;

  const reveal = useEffectEvent(() => dock.actions.revealView("definitions"));

  // The first run sees the selection the editor opened with, which the saved
  // layout already shows as the user left it.
  const selectionSeenRef = useRef(false);
  useEffect(() => {
    if (!selectionSeenRef.current) {
      selectionSeenRef.current = true;
      return;
    }
    if (revealFor !== null) {
      reveal();
    }
  }, [revealFor]);

  return null;
};
