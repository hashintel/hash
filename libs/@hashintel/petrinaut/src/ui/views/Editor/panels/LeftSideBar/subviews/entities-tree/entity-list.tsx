import {
  Fragment,
  use,
  useDeferredValue,
  useId,
  useReducer,
  useRef,
  useState,
} from "react";

import { css } from "@hashintel/ds-helpers/css";

import { useEditorActions } from "../../../../../../../react/state/editor-context";
import {
  MountsScrolledContext,
  useKeptState,
} from "../../../../../../shared/use-kept-state";
import { focusLands } from "../../../../../../worksheet/focus-flow";
import { useFocusStops } from "../../../../../../worksheet/use-focus-stops";
import {
  entitiesInSight,
  entitiesMountedFirst,
  groupMemberOf,
  groupsWithin,
  isNodeGroup,
  selectionItemOf,
} from "./entity-groups";
import { EmptyGroupRow, EntityRow, GroupRow } from "./entity-rows";

import type { FocusStop } from "../../../../../../worksheet/use-focus-stops";
import type { EntityGroup, EntityItem } from "./entity-groups";
import type { GroupMemberRef, SelectionMap } from "@hashintel/petrinaut-core";

const listContainerStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[1px]",
  flex: "[1]",
  /** Reduce horizontal padding from the parent */
  mx: "-1",
  /** Enable animating height to/from `auto` for collapsible group children */
  interpolateSize: "[allow-keywords]",
});

/** Wrapper around a group's children that animates height on collapse/expand */
const groupChildrenStyle = css({
  overflow: "hidden",
  transition: "[height 150ms ease-out]",
});

/** The entities that mount with the list: at 33 px a row, what a sidebar 2,600 px high shows. */
const firstMountLimit = 80;

const noGroups: ReadonlySet<string> = new Set();

type Row = EntityItem | EntityGroup;

const isGroup = (row: Row): row is EntityGroup => "children" in row;

/** Whether an event came from a row's action button, and not from the row. */
const isInRowAction = (target: EventTarget): boolean =>
  target instanceof Element && target.closest("[data-row-action]") !== null;

/** Whether an event came from the chevron that opens and closes a group of nodes. */
const isInDisclosure = (target: EventTarget): boolean =>
  target instanceof Element && target.closest("[data-disclosure]") !== null;

/** The header the nodes are listed under: a row dropped on it leaves every group. */
const nodesHeaderId = "group-nodes";

/** What a drag of rows carries, so a drop elsewhere is not taken for one. */
const draggedRowsType = "application/x-petrinaut-group-members";

/**
 * Where rows dragged in the list would land: a group of nodes, or the top
 * level as `null`. `over` names the row under the pointer, for the highlight.
 */
type DropTarget = { over: string; groupId: string | null };

/**
 * The rows whose menu is mounted: the one last pointed at and the one last
 * focused, which are the only two that can show a menu. A menu is a few dozen
 * components that render again whenever the editor's state changes, and the
 * list has one row per entity of the net.
 *
 * Neither is cleared when the pointer or focus leaves. An open menu draws its
 * items outside the row, and must outlive the pointer moving onto them.
 */
interface MenuRows {
  pointed: string | null;
  focused: string | null;
}

const menuRowsAfter = (
  rows: MenuRows,
  [cause, id]: ["pointed" | "focused", string],
): MenuRows => (rows[cause] === id ? rows : { ...rows, [cause]: id });

/**
 * The entities of a net as a list of selectable rows under collapsible group
 * headers. Arrows walk the rows and select as they move, Shift extends a
 * range, and a row's menu or a header's action is one ArrowRight away.
 *
 * The nodes are a tree: a group of nodes is a row that selects like any
 * other, with the rows it holds one level in under it, and its chevron or
 * the horizontal arrows close and open it in the list. A row dragged onto a
 * group moves into it, with the rest of the selection when it is selected,
 * and one dragged onto the Nodes header leaves every group.
 *
 * The rows take no click or key handler: the list handles those itself and
 * finds the row by its element, so a row renders only for what it shows. A
 * row only reports that the pointer or the focus reached it, which tells the
 * list whose menu to mount.
 */
export const EntityList: React.FC<{
  groups: EntityGroup[];
  /**
   * Moves rows into a group of nodes, or out of every group for `null`. The
   * rows of nodes can be dragged only where this is given.
   */
  onMoveToGroup?: (members: GroupMemberRef[], groupId: string | null) => void;
}> = ({ groups, onMoveToGroup }) => {
  const { selectItem, toggleItem, clearSelection, setSelection } =
    useEditorActions();
  const rowsMove = onMoveToGroup !== undefined;
  // The rows being dragged, kept from the start of the drag: a `dragover`
  // cannot read what a drag carries, only that it carries rows.
  const dragged = useRef<GroupMemberRef[] | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  // Row elements are found by id, which this prefix keeps apart from the ids
  // of any other list.
  const listId = useId();
  // Kept while the sidebar is closed, which unmounts the list.
  const [collapsedGroups, setCollapsedGroups] = useKeptState<
    ReadonlySet<string>
  >("collapsed-entity-groups", noGroups);
  const toggleGroup = (groupId: string) =>
    setCollapsedGroups((previous) => {
      const next = new Set(previous);
      if (!next.delete(groupId)) {
        next.add(groupId);
      }
      return next;
    });
  const [menuRows, showMenu] = useReducer(menuRowsAfter, {
    pointed: null,
    focused: null,
  });
  // The Shift-range anchor: the entity the last plain selection landed on.
  const anchorId = useRef<string | null>(null);
  // A long list mounts in two steps: every group header with the rows a
  // sidebar can show, then the other rows, in a render that React interrupts
  // for a frame. The rows of several hundred entities would otherwise hold
  // back the frame in which the sidebar opens. A list that opens scrolled
  // shows rows from further down, so it mounts in one step.
  const mountsEveryRow = useDeferredValue(true, use(MountsScrolledContext));
  const firstEntities = mountsEveryRow
    ? null
    : entitiesMountedFirst(groups, collapsedGroups, firstMountLimit);

  // The rows the keyboard flow walks, in document order. A collapsed group's
  // children stay mounted for the height animation; they are out of `stops`,
  // so `tabIndexFor` keeps them out of the tab order.
  const visibleRows = groups.flatMap((group): Row[] =>
    collapsedGroups.has(group.id)
      ? [group]
      : [group, ...entitiesInSight(group.children, collapsedGroups)],
  );
  const everyRow = groups.flatMap((group): Row[] => [group, ...group.children]);
  const stops: FocusStop[] = visibleRows.map((row) => ({
    id: row.id,
    kind: "row",
  }));
  const {
    onKeyDown: onStopsKeyDown,
    onFocusTarget,
    tabIndexFor,
    attach,
  } = useFocusStops({
    stops,
    // Column 0 is the row, column 1 its action button (menu or add).
    columnCount: 2,
    focusTarget: ({ stopId, column }) => {
      const row = document.getElementById(listId + stopId);
      return focusLands(
        column === 0
          ? row
          : row?.querySelector<HTMLElement>("[data-row-action] button"),
      );
    },
  });

  /** The row an element is part of, among the visible rows unless given others. */
  const rowAt = (
    target: EventTarget | null,
    rows: Row[] = visibleRows,
  ): Row | undefined => {
    const element =
      target instanceof Element ? target.closest("[role=option]") : null;
    return element
      ? rows.find((row) => listId + row.id === element.id)
      : undefined;
  };

  const select = (entity: EntityItem) => {
    selectItem(selectionItemOf(entity));
    anchorId.current = entity.id;
  };

  const selectRange = (toId: string) => {
    const ids = visibleRows.map((row) => row.id);
    const toIndex = ids.indexOf(toId);
    if (toIndex === -1) {
      return;
    }
    const anchorIndex =
      anchorId.current === null ? -1 : ids.indexOf(anchorId.current);
    const fromIndex = anchorIndex === -1 ? toIndex : anchorIndex;
    const selection: SelectionMap = new Map();
    for (const row of visibleRows.slice(
      Math.min(fromIndex, toIndex),
      Math.max(fromIndex, toIndex) + 1,
    )) {
      if (!isGroup(row)) {
        selection.set(row.id, selectionItemOf(row));
      }
    }
    setSelection(selection);
  };

  const clear = () => {
    clearSelection();
    anchorId.current = null;
  };

  const onClick = (event: React.MouseEvent) => {
    // A collapsed group's rows stay mounted while their height animates: a
    // click that still reaches one selects it.
    const row = rowAt(event.target, everyRow);
    if (!row) {
      clear();
      return;
    }
    event.stopPropagation();
    if (isGroup(row) || (isNodeGroup(row) && isInDisclosure(event.target))) {
      toggleGroup(row.id);
    } else if (event.shiftKey && anchorId.current !== null) {
      selectRange(row.id);
    } else if (event.metaKey || event.ctrlKey) {
      toggleItem(selectionItemOf(row));
      anchorId.current = row.id;
    } else {
      select(row);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      clear();
      return;
    }
    const row = rowAt(event.target);
    if (!row) {
      return;
    }
    if (isInRowAction(event.target)) {
      onStopsKeyDown({ stopId: row.id, column: 1 })(event);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      if (isGroup(row)) {
        toggleGroup(row.id);
      } else {
        select(row);
      }
      return;
    }
    // A group header owns the horizontal arrow that changes its state; the
    // other one falls through to the flow (ArrowRight on an expanded group
    // reaches its action button). So does the row of a group of nodes.
    if (
      (isGroup(row) || isNodeGroup(row)) &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      const collapsed = collapsedGroups.has(row.id);
      if (event.key === "ArrowRight" ? collapsed : !collapsed) {
        event.preventDefault();
        event.stopPropagation();
        toggleGroup(row.id);
        return;
      }
    }
    onStopsKeyDown({ stopId: row.id, column: 0 })(event);
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      // Arrows select as they move: the row that took focus is selected.
      const landed = rowAt(document.activeElement);
      if (landed && !isGroup(landed)) {
        if (event.shiftKey) {
          selectRange(landed.id);
        } else {
          select(landed);
        }
      }
    }
  };

  /**
   * Where the dragged rows would land if dropped on `target`: the group of
   * nodes under the pointer, the group that holds the node under it, or the
   * top level on the Nodes header. `null` where they cannot land: outside
   * the nodes, on a group being dragged or nested in one, or where they are.
   */
  const dropTargetAt = (target: EventTarget | null): DropTarget | null => {
    const members = dragged.current;
    const row = rowAt(target, everyRow);
    if (!members || !row) {
      return null;
    }
    const nodes = groups.find(({ id }) => id === nodesHeaderId)?.children ?? [];
    let groupId: string | null;
    if (isGroup(row)) {
      if (row.id !== nodesHeaderId) {
        return null;
      }
      groupId = null;
    } else if (groupMemberOf(row) === null) {
      return null;
    } else {
      groupId = isNodeGroup(row) ? row.id : (row.groupId ?? null);
    }
    const movedIds = new Set(members.map(({ id }) => id));
    if (groupId !== null && groupsWithin(nodes, movedIds).has(groupId)) {
      return null;
    }
    const staysPut = nodes
      .filter(({ id }) => movedIds.has(id))
      .every((entity) => (entity.groupId ?? null) === groupId);
    return staysPut ? null : { over: groupId ?? nodesHeaderId, groupId };
  };

  const onDragStart = (event: React.DragEvent) => {
    const row = rowAt(event.target, everyRow);
    const member = row && !isGroup(row) ? groupMemberOf(row) : null;
    if (!member || !rowsMove) {
      event.preventDefault();
      return;
    }
    // A selected row carries the other selected rows with it. The rows say
    // which they are: the list itself renders for no selection.
    const selected = [
      ...event.currentTarget.querySelectorAll(
        "[role=option][aria-selected=true]",
      ),
    ].flatMap((element) => {
      const selectedRow = everyRow.find(({ id }) => listId + id === element.id);
      return selectedRow && !isGroup(selectedRow)
        ? (groupMemberOf(selectedRow) ?? [])
        : [];
    });
    dragged.current = selected.some(({ id }) => id === member.id)
      ? selected
      : [member];
    event.dataTransfer.setData(draggedRowsType, "");
    // eslint-disable-next-line no-param-reassign
    event.dataTransfer.effectAllowed = "move";
  };

  const onDragOver = (event: React.DragEvent) => {
    const target = dropTargetAt(event.target);
    if (target) {
      event.preventDefault();
      // eslint-disable-next-line no-param-reassign
      event.dataTransfer.dropEffect = "move";
    }
    if (target?.over !== dropTarget?.over) {
      setDropTarget(target);
    }
  };

  const endDrag = () => {
    dragged.current = null;
    setDropTarget(null);
  };

  const onDrop = (event: React.DragEvent) => {
    const target = dropTargetAt(event.target);
    const members = dragged.current;
    endDrag();
    if (target && members) {
      event.preventDefault();
      onMoveToGroup?.(members, target.groupId);
    }
  };

  return (
    <div
      ref={attach}
      className={listContainerStyle}
      role="listbox"
      aria-multiselectable="true"
      tabIndex={-1}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={endDrag}
      onFocus={(event) => {
        // Focus in an open menu, drawn outside the list, finds no row here.
        const row = rowAt(event.target);
        if (row) {
          onFocusTarget({
            stopId: row.id,
            column: isInRowAction(event.target) ? 1 : 0,
          });
        }
      }}
    >
      {groups.map((group, index) => {
        const expanded = !collapsedGroups.has(group.id);
        const entities =
          firstEntities?.[index] ??
          entitiesInSight(group.children, collapsedGroups);
        return (
          <Fragment key={group.id}>
            <GroupRow
              elementId={listId + group.id}
              id={group.id}
              showMenu={showMenu}
              name={group.name}
              expanded={expanded}
              action={group.action}
              tabIndex={tabIndexFor({ stopId: group.id, column: 0 })}
              dropTarget={dropTarget?.over === group.id}
            />
            <div
              className={groupChildrenStyle}
              style={{ height: expanded ? "auto" : 0 }}
            >
              {group.children.length > 0 ? (
                entities.map((entity) => (
                  <EntityRow
                    key={entity.id}
                    elementId={listId + entity.id}
                    {...entity}
                    expanded={
                      isNodeGroup(entity)
                        ? !collapsedGroups.has(entity.id)
                        : undefined
                    }
                    draggable={rowsMove && groupMemberOf(entity) !== null}
                    dropTarget={dropTarget?.over === entity.id}
                    tabIndex={tabIndexFor({ stopId: entity.id, column: 0 })}
                    menuMounted={
                      menuRows.pointed === entity.id ||
                      menuRows.focused === entity.id
                    }
                    showMenu={showMenu}
                  />
                ))
              ) : (
                <EmptyGroupRow message={group.emptyGroupMessage} />
              )}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
};
