import { useMenuContext } from "@ark-ui/react/menu";
import { useEffect, useRef, useState } from "react";

import { Menu, SelectableListSearch } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { ActionIo } from "../shared/action-io";
import { useRecentActions } from "../shared/recent-actions";
import {
  forEachAddId,
  getListedActionGroups,
  isAddableAction,
  recommendedActions,
  searchListedActions,
  stepNoun,
  upcomingNote,
} from "../shared/step-display";

import type { AddableAction, ListedAction } from "../shared/step-display";
import type { ItemOrGroup, MenuItem, Position } from "@hashintel/ds-components";
import type { ReactElement } from "react";

/** Called with what was picked: an action definition id, or `forEachAddId`. */
type OnPick = (addId: string) => void;
type OnHighlight = (action: AddableAction | null) => void;

// Reserve three lines plus ActionIo's row gap so a bottom-anchored menu can't move another row under the pointer.
const footerArea = css({
  boxSizing: "content-box",
  height: "[calc(3lh + {spacing.0.5})]",
  overflow: "hidden",
  pt: "1.5",
  borderTop: "1px solid {colors.neutral.s35}",
  textStyle: "sm",
  color: "fg.muted",
});
const highlightedActionIo = css({
  "& dd": { lineClamp: "1" },
  "& dd:last-of-type": { lineClamp: "2" },
});
// Match the step panel width across categories. Menu still caps it at the viewport.
const categoryMenu = css({ width: "[384px]" });

/**
 * An action's name in its row, reporting the action while the row is highlighted. The DS `Menu` only reports the
 * highlighted item with key events, before the key moves it, and only for its top-level list, so this asks the Ark
 * menu rendering the row, which is the group's own menu for a row in a submenu.
 */
const ActionItemName = ({
  itemId,
  action,
  onHighlight,
}: {
  itemId: string;
  action: AddableAction;
  onHighlight: OnHighlight;
}) => {
  const highlighted = useMenuContext().highlightedValue === itemId;

  useEffect(() => {
    if (!highlighted) {
      return;
    }
    onHighlight(action);

    return () => onHighlight(null);
  }, [highlighted, action, onHighlight]);

  return action.label;
};

/** `group` keeps ids apart when an action is listed twice in one menu. */
const getActionItem = (
  action: AddableAction,
  { onPick, onHighlight }: { onPick: OnPick; onHighlight: OnHighlight },
  group?: string,
): MenuItem => {
  const id = group
    ? `${group}:${action.actionDefinitionId}`
    : action.actionDefinitionId;

  return {
    id,
    text: (
      <ActionItemName itemId={id} action={action} onHighlight={onHighlight} />
    ),
    description: action.description,
    icon: action.icon,
    suffix: action.provider,
    onClick: () => onPick(action.actionDefinitionId),
  };
};

/**
 * Shown while its item, which the menu marks `data-disabled`, is hovered. In the item's color, as a suffix's lighter
 * one can't be read at a disabled item's opacity.
 */
const upcomingNoteLabel = css({
  color: "fg.heading",
  opacity: "0",
  "[data-disabled]:hover &": { opacity: "1" },
});

/** An upcoming action is listed disabled, and says so while hovered. */
const getListedActionItem = (
  action: ListedAction,
  handlers: { onPick: OnPick; onHighlight: OnHighlight },
): MenuItem => {
  if (isAddableAction(action)) {
    return getActionItem(action, handlers);
  }

  const shared = {
    text: action.label,
    description: action.description,
    icon: action.icon,
  };

  return "forEach" in action
    ? {
        ...shared,
        id: forEachAddId,
        onClick: () => handlers.onPick(forEachAddId),
      }
    : {
        ...shared,
        id: action.upcomingId,
        suffix: <span className={upcomingNoteLabel}>{upcomingNote}</span>,
        disabled: true,
        onClick: () => {},
      };
};

const getMenuItems = ({
  query,
  emptyFlow,
  insideForEach,
  recentActions,
  ...handlers
}: {
  query: string;
  emptyFlow: boolean;
  insideForEach: boolean;
  recentActions: AddableAction[];
  onPick: OnPick;
  onHighlight: OnHighlight;
}): ItemOrGroup<MenuItem>[] => {
  if (query.trim() !== "") {
    const matches = searchListedActions(query, { insideForEach });

    return matches.length > 0
      ? matches.map((action) => getListedActionItem(action, handlers))
      : [
          {
            id: "no-matches",
            text: `No matching ${stepNoun.plural}`,
            disabled: true,
            onClick: () => {},
          },
        ];
  }

  const shortlists = [
    {
      id: "recommended",
      label: "Recommended",
      actions: emptyFlow ? recommendedActions : [],
    },
    { id: "recent", label: "Recent", actions: recentActions },
  ];

  return [
    ...shortlists
      .filter(({ actions }) => actions.length > 0)
      .map(({ id, label, actions }) => ({
        id,
        label,
        items: actions.map((action) => getActionItem(action, handlers, id)),
      })),
    {
      id: "browse-all",
      label: "Browse all",
      items: getListedActionGroups({ insideForEach }).map(
        ({ groupId, label, icon, actions }): MenuItem => ({
          id: groupId,
          text: label,
          icon,
          subMenuClassName: categoryMenu,
          subItems: [
            {
              id: groupId,
              label,
              items: actions.map((action) =>
                getListedActionItem(action, handlers),
              ),
            },
          ],
        }),
      ),
    },
  ];
};

/** The list of actions that can be added, with a search field, opened from `trigger`. */
export const AddStepMenu = ({
  trigger,
  position,
  emptyFlow,
  insideForEach = false,
  onPick,
  onOpen,
}: {
  trigger: ReactElement;
  position?: Position;
  /** Whether the flow has no steps yet, when the menu recommends some to start with. */
  emptyFlow: boolean;
  /** Whether the step will go inside a for-each step, where For each isn't offered. */
  insideForEach?: boolean;
  onPick: OnPick;
  onOpen?: (open: boolean) => void;
}) => {
  const [query, setQuery] = useState("");
  /* Its inputs and outputs show in the footer, which the keyboard can reach, unlike the row's tooltip. */
  const [highlightedAction, setHighlightedAction] =
    useState<AddableAction | null>(null);
  const { recentActions, recordAddedAction } = useRecentActions();

  return (
    <Menu
      trigger={trigger}
      position={position}
      items={getMenuItems({
        query,
        emptyFlow,
        insideForEach,
        recentActions,
        onPick: (addId) => {
          /* Recent lists actions only. */
          if (addId !== forEachAddId) {
            recordAddedAction(addId);
          }
          onPick(addId);
        },
        onHighlight: setHighlightedAction,
      })}
      header={
        <SelectableListSearch
          value={query}
          onChange={setQuery}
          placeholder="Search"
          aria-label={`Search ${stepNoun.plural}`}
        />
      }
      footer={
        <div className={footerArea}>
          {highlightedAction ? (
            <ActionIo
              actionDefinitionId={highlightedAction.actionDefinitionId}
              className={highlightedActionIo}
            />
          ) : (
            `Highlight a ${stepNoun.singular} to see its inputs and outputs.`
          )}
        </div>
      }
      onOpen={(open) => {
        if (!open) {
          setQuery("");
        }
        onOpen?.(open);
      }}
    />
  );
};

/**
 * The add menu beside `anchor`, the ghost card where the step will land, open while mounted. The DS `Menu` only opens
 * from its own trigger, so this clicks an invisible trigger laid over `anchor`.
 */
export const AddStepMenuAt = ({
  anchor,
  emptyFlow,
  insideForEach,
  onPick,
  onClose,
}: {
  /** In window coordinates. */
  anchor: DOMRect;
  emptyFlow: boolean;
  insideForEach: boolean;
  onPick: OnPick;
  onClose: () => void;
}) => {
  const triggerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    /* A frame later, so the right-click menu closing doesn't close this too. */
    const frame = requestAnimationFrame(() => triggerRef.current?.click());

    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <AddStepMenu
      position="right-start"
      emptyFlow={emptyFlow}
      insideForEach={insideForEach}
      onPick={onPick}
      onOpen={(open) => {
        if (!open) {
          onClose();
        }
      }}
      trigger={
        <span
          ref={triggerRef}
          aria-label={`Add a ${stepNoun.singular}`}
          tabIndex={-1}
          style={{
            position: "fixed",
            left: anchor.left,
            top: anchor.top,
            width: anchor.width,
            height: anchor.height,
            pointerEvents: "none",
          }}
        />
      }
    />
  );
};
