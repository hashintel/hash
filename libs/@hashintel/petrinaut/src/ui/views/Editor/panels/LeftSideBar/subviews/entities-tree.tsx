import { use, useEffect, useState } from "react";

import { Button, Icon, SegmentedControl } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  listsDefinitions,
  useEditorActions,
  useEditorFields,
  useEditorState,
} from "../../../../../../react/state/editor-context";
import { matchEntities } from "../../../../../shared/entity-matches";
import { ShortcutTooltip } from "../../../../../shared/keyboard-shortcut";
import { focusLands } from "../../../../../worksheet/focus-flow";
import { useFocusMember } from "../../../../../worksheet/use-focus-member";
import { DefinitionsList } from "../../../../Notebook/definitions-list";
import { EntitiesListContext } from "./entities-list-context";
import { EntityList } from "./entities-tree/entity-list";
import { useEntityTreeItems } from "./entities-tree/use-entity-tree-items";

import type { EditViewMode } from "../../../../../../react/navigation/navigation";
import type { EntityMatches } from "../../../../../shared/entity-matches";
import type { CellOrder } from "../../../../Notebook/notebook-order";
import type { EntityGroup } from "./entities-tree/entity-groups";
import type { ReactNode } from "react";

const searchTitleStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flex: "1",
  minWidth: "0",
  color: "neutral.s85",
});

const searchInputStyle = css({
  flex: "1",
  minWidth: "0",
  textStyle: "sm",
  fontWeight: "medium",
  color: "neutral.s120",
  outline: "none",
  _placeholder: {
    color: "neutral.s80",
  },
});

const titleStyle = css({
  textStyle: "sm",
  fontWeight: "medium",
  color: "neutral.s100",
});

const headerActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
});

const matchCountStyle = css({
  flexShrink: 0,
  px: "1",
  py: "1.5",
  textStyle: "xs",
  fontWeight: "medium",
  color: "neutral.s80",
});

/** Holds what the header of the Entities section and its list share. */
export const EntitiesListProvider: React.FC<{ children: ReactNode }> = ({
  children,
}) => {
  const [query, setQuery] = useState("");
  const [cellOrder, setCellOrder] = useState<CellOrder>("document");

  return (
    <EntitiesListContext value={{ query, setQuery, cellOrder, setCellOrder }}>
      {children}
    </EntitiesListContext>
  );
};

/**
 * The search input, the first member of the sidebar's vertical focus flow:
 * ArrowDown hands focus to the list below, which the text filters.
 */
const SearchInput: React.FC = () => {
  const searchInputRef = useEditorState((editor) => editor.searchInputRef);
  const { query, setQuery } = use(EntitiesListContext);
  const { attach, moveFrom } = useFocusMember(() =>
    focusLands(searchInputRef.current),
  );

  // The input mounts when the search opens, and takes the focus then.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [searchInputRef]);

  return (
    <div className={searchTitleStyle}>
      <Icon name="search" />
      <input
        ref={(element) => {
          searchInputRef.current = element;
          attach(element);
        }}
        type="text"
        aria-label="Filter the list"
        placeholder="Filter the list…"
        className={searchInputStyle}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            moveFrom("down");
          }
        }}
      />
    </div>
  );
};

/**
 * The names the two modes have in the sidebar. The editor's state keeps the
 * names they had as two views of Edit mode.
 */
const sidebarModes: { value: EditViewMode; label: string }[] = [
  { value: "canvas", label: "Entities" },
  { value: "definitions", label: "Definitions" },
];

/**
 * What the header of the Entities section shows for a title: the search
 * input while the search is open, else the switch between the sidebar's two
 * modes. Only Edit mode has the two, so the other modes show a plain title.
 */
export const EntitiesTitle: React.FC = () => {
  const { globalMode, editViewMode, isSearchOpen } = useEditorFields(
    "globalMode",
    "editViewMode",
    "isSearchOpen",
  );
  const { setEditViewMode } = useEditorActions();

  if (isSearchOpen) {
    return <SearchInput />;
  }
  return globalMode === "edit" ? (
    <SegmentedControl
      aria-label="Sidebar mode"
      size="xs"
      value={editViewMode}
      onChange={setEditViewMode}
      items={sidebarModes}
    />
  ) : (
    <span className={titleStyle}>Entities</span>
  );
};

export const EntitiesHeaderAction: React.FC = () => {
  const isSearchOpen = useEditorState((editor) => editor.isSearchOpen);
  const showsDefinitions = useEditorState(listsDefinitions);
  const { setSearchOpen } = useEditorActions();
  const { cellOrder, setCellOrder } = use(EntitiesListContext);

  if (isSearchOpen) {
    return (
      <Button
        aria-label="Close search"
        tooltip="Close search"
        variant="ghost"
        size="xs"
        iconName="close"
        onClick={() => setSearchOpen(false)}
      />
    );
  }

  const followsFlow = cellOrder === "topological";

  return (
    <div className={headerActionsStyle}>
      {showsDefinitions && (
        <Button
          aria-label="Order by token flow"
          aria-pressed={followsFlow}
          tooltip={
            followsFlow
              ? "Ordered by token flow, each type, equation and parameter before its first use. Click for the order of the net."
              : "Order by token flow, each type, equation and parameter before its first use"
          }
          size="xs"
          variant="ghost"
          iconName="diagramNested"
          onClick={() => setCellOrder(followsFlow ? "document" : "topological")}
        />
      )}
      <ShortcutTooltip label="Filter the list" shortcut="mod+f">
        <Button
          aria-label="Filter the list"
          size="xs"
          variant="ghost"
          iconName="search"
          onClick={() => setSearchOpen(true)}
        />
      </ShortcutTooltip>
    </div>
  );
};

/** The groups with the entities a search matched, without the groups it left empty. */
const matchedGroups = (
  groups: EntityGroup[],
  matches: EntityMatches,
): EntityGroup[] =>
  groups.flatMap((group) => {
    const children = group.children.filter(({ id }) => matches.has(id));
    return children.length > 0 ? [{ ...group, children }] : [];
  });

/** What the open search matches among the entities of the net, and null while nothing is searched for. */
const useEntityMatches = (groups: EntityGroup[]): EntityMatches | null => {
  const isSearchOpen = useEditorState((editor) => editor.isSearchOpen);
  const { query } = use(EntitiesListContext);
  return isSearchOpen
    ? matchEntities(
        query,
        groups.flatMap((group) => group.children),
      )
    : null;
};

/**
 * The entities of the active net as a tree of rows by kind. While the search
 * is open its text filters the rows.
 */
export const EntitiesTree: React.FC = () => {
  const groups = useEntityTreeItems();
  const matches = useEntityMatches(groups);

  return (
    <>
      {matches && (
        <div className={matchCountStyle} role="status">
          {matches.size === 0
            ? "No matches"
            : `${matches.size} match${matches.size === 1 ? "" : "es"}`}
        </div>
      )}
      <EntityList
        groups={matches ? matchedGroups(groups, matches) : groups}
        matches={matches}
      />
    </>
  );
};

/**
 * The entities of the active net as cells that open to edit an entity in
 * place. While the search is open its text filters the cells.
 */
export const EntitiesDefinitions: React.FC = () => {
  const matches = useEntityMatches(useEntityTreeItems());
  const { cellOrder } = use(EntitiesListContext);

  return <DefinitionsList matches={matches} order={cellOrder} />;
};
