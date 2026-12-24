import { use, useRef } from "react";

import { ActiveNetContext } from "../../../react/document/active-net-context";
import {
  useEditorActions,
  useEditorState,
} from "../../../react/state/editor-context";
import { useKeptState } from "../../shared/use-kept-state";
import { CellList } from "./definitions-list/cell-list";
import { buildNotebookViewModel } from "./definitions-list/view-model";
import { netFlowOrder } from "./net-flow-order";
import { cellToSelectionItem, noConnections } from "./notebook-model";
import { orderCellsTopologically } from "./notebook-order";

import type { ActiveNetDefinition } from "../../../react/document/active-net-context";
import type { EntityMatches } from "../../shared/entity-matches";
import type { NotebookViewModel } from "./definitions-list/view-model";
import type { CellRef } from "./notebook-model";
import type { CellOrder } from "./notebook-order";

const noCells: ReadonlySet<string> = new Set();

/** Focuses the row of a cell inside `container`, when it has one. */
const focusRowIn = (container: HTMLElement | null, cellId: string) => {
  container
    ?.querySelector<HTMLElement>(`[data-cell-row="${CSS.escape(cellId)}"]`)
    ?.focus({ preventScroll: true });
};

type DefinitionsListProps = {
  /** What a search matched, while one filters the list: only those cells show. */
  matches: EntityMatches | null;
  /** The order of the net definition, or the order of the token flow. */
  order: CellOrder;
};

const DefinitionsListContent = ({
  net,
  model: { documentCells, connectionIndex, dependentCounts, netGraph },
  matches,
  order,
}: DefinitionsListProps & {
  net: ActiveNetDefinition;
  model: NotebookViewModel;
}) => {
  // By selector: the list and its cells render with this component.
  const selection = useEditorState((editor) => editor.selection);
  const searchInputRef = useEditorState((editor) => editor.searchInputRef);
  const { selectItem, setSearchOpen } = useEditorActions();

  // Kept while the sidebar is closed or in its other mode, which unmounts the
  // list: the cells are as the user left them.
  const [expandedIds, setExpandedIds] = useKeptState<ReadonlySet<string>>(
    "expanded-definition-cells",
    noCells,
  );
  const containerRef = useRef<HTMLDivElement>(null);

  // The order of the token flow, with each declaration before its first user.
  const cells =
    order === "document"
      ? documentCells
      : orderCellsTopologically(
          documentCells,
          netFlowOrder(netGraph),
          connectionIndex,
        );
  const shownCells =
    matches === null ? cells : cells.filter(({ id }) => matches.has(id));

  // A single selection can be something the list has no cell for (an arc, a
  // component instance, a metric), so the list keys off the resolved cell
  // rather than the raw selection.
  const selectedItemId =
    selection.size === 1 ? [...selection.values()][0]!.id : null;
  const selectedId =
    selectedItemId !== null && cells.some(({ id }) => id === selectedItemId)
      ? selectedItemId
      : null;
  const selectedConnections =
    selectedId === null
      ? null
      : (connectionIndex.get(selectedId) ?? noConnections());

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

  const selectCell = (cell: CellRef) => selectItem(cellToSelectionItem(cell));

  const navigateToCell = (cellId: string) => {
    const target = cells.find(({ id }) => id === cellId);
    if (target) {
      selectCell(target);
      focusRowIn(containerRef.current, cellId);
    }
  };

  const focusSearch = () => {
    setSearchOpen(true);
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  };

  return (
    <div ref={containerRef}>
      <CellList
        net={net}
        cells={shownCells}
        emptyMessage={
          cells.length === 0
            ? "This net has no definitions yet. Add places and transitions on the canvas."
            : "No matches"
        }
        expandedIds={expandedIds}
        matches={matches}
        dependentCounts={dependentCounts}
        selectedId={selectedId}
        selectedConnections={selectedConnections}
        onSelectCell={selectCell}
        onSetCellExpanded={setCellExpanded}
        onNavigateToCell={navigateToCell}
        onFocusSearch={focusSearch}
      />
    </div>
  );
};

/**
 * The Definitions mode of the left sidebar: a code-like rendering of the net
 * in which every entity (place, transition, type, differential equation,
 * parameter) is a one-line cell, inspired by Observable notebooks.
 *
 * A cell opens to edit its entity in place, through the same mutations as the
 * Properties panel: names, fields, arc weights, type assignments and code.
 * Adding and removing nodes, arcs and fields is done on the canvas beside the
 * list and in the Properties panel. Cells are closed by default and stay as
 * the user leaves them: the caret or ArrowRight and ArrowLeft open and close,
 * ArrowUp and ArrowDown move the selection, and "/" opens the search.
 *
 * Selecting a cell draws angled lines in the gutters to its dependencies
 * (left) and to its dependents (right). Dependencies span every kind, so a
 * place links to its type and equation and a transition to the parameters its
 * code reads. A row with dependents ends with how many cells depend on it,
 * directly and in total.
 */
export const DefinitionsList = ({ matches, order }: DefinitionsListProps) => {
  const { activeNet } = use(ActiveNetContext);
  // Built above the component that holds the list's state and passed as a
  // prop, so that the compiler derives it again for a new net only.
  const model = buildNotebookViewModel(activeNet);

  return (
    <DefinitionsListContent
      net={activeNet}
      model={model}
      matches={matches}
      order={order}
    />
  );
};
