import { memo } from "react";

import { Icon } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import { useIsSelected } from "../../../../../../../react/state/editor-context";
import { entityIcons } from "./entity-groups";
import { EntityRowMenu } from "./entity-row-menu";

import type { EntityItem } from "./entity-groups";
import type { ComponentType, ReactNode } from "react";

const rowStyle = cva({
  base: {
    display: "flex",
    alignItems: "center",
    gap: "1.5",
    minHeight: "8",
    p: "1",
    borderRadius: "lg",
    fontSize: "sm",
    fontWeight: "medium",
    color: "neutral.s115",
    backgroundColor: "[transparent]",
    cursor: "pointer",
    transition: "[background-color 100ms ease-out, opacity 150ms ease-out]",
    /* A row scrolled out of view is skipped by the browser, at the height it
       last had. Each row holds an icon of about ten SVG elements, and every
       one is laid out again whenever the editor around the list resizes.
       A row that was never in view takes the height of a row of one line:
       24 px of content inside the padding. The list is then as long as it is
       when drawn, and a scroll offset means the same rows before and after. */
    contentVisibility: "auto",
    containIntrinsicSize: "[auto 24px]",

    /* Focus shows as a background change, like hover. */
    _focus: {
      outline: "none",
      backgroundColor: "neutral.s25",
    },

    /* The action button shows on hover, while the row or the button holds
       focus, or while its menu is open. Hidden with `display` so it takes no
       width until shown. A row's menu is mounted only where one of those can
       hold, see `MenuRows` of the list. */
    "& [data-row-action]": {
      display: "none",
      /* Sits closer to the name than the icon does. */
      marginLeft: "[-2px]",
    },
    "&:hover [data-row-action], &:focus-within [data-row-action], & [data-row-action]:has([data-state=open])":
      {
        display: "flex",
      },

    /* Where rows dragged in the list would land: a group, or the header of
       the nodes for the top level. */
    "&[data-drop-target=true]": {
      backgroundColor: "blue.s20",
      boxShadow: "[inset 0 0 0 1px var(--colors-blue-s60)]",
    },
  },
  variants: {
    isSelected: {
      true: {
        backgroundColor: "blue.s30",
        _focus: {
          backgroundColor: "blue.s40",
        },
        "&:has([data-row-action] [data-state=open])": {
          backgroundColor: "blue.s40",
        },
      },
      false: {
        _hover: {
          backgroundColor: "neutral.bg.surface.hover",
        },
        "&:has([data-row-action] [data-state=open])": {
          backgroundColor: "neutral.bg.surface.hover",
        },
      },
    },
  },
});

const nameStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  fontSize: "sm",
  fontWeight: "medium",
  lineHeight: "snug",
  color: "neutral.s115",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  /* A parameter's row nests two lines, its name and its variable name; each
     truncates the same way a plain name does. */
  "& *": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

const ENTITY_ICON_SIZE = 12;
const ENTITY_ICON_COLOR = "#9ca3af";

const iconStyle = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
});

const chevronStyle = cva({
  base: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    transition: "[transform 150ms ease-out]",
    color: "neutral.s80",
  },
  variants: {
    expanded: {
      true: { transform: "rotate(90deg)" },
      false: { transform: "rotate(0deg)" },
    },
  },
});

const emptyGroupStyle = css({
  pt: "1",
  px: "1",
  fontSize: "sm",
  color: "neutral.s65",
});

const parameterVarNameStyle = css({
  margin: "0",
  fontSize: "xs",
  color: "neutral.s85",
  fontFamily: "mono",
});

/** An entity's row sits one level below its group's header. */
const entityIndent = { paddingLeft: 20 };

/** How far a row moves in for each group of nodes it is nested in. */
const nestingIndent = 14;

const indentOf = (depth: number | undefined) =>
  depth === undefined || depth === 0
    ? entityIndent
    : { paddingLeft: entityIndent.paddingLeft + depth * nestingIndent };

/**
 * The chevron of a group of nodes. A press on it opens and closes the group
 * in the list, where a press anywhere else on the row selects the group. It
 * is a button so that it says whether the group is open, which the role of
 * the row cannot: the list handles its press, and the row's arrows do the
 * same from the keyboard, so it is no tab stop.
 */
const disclosureStyle = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "[14px]",
  height: "[14px]",
  padding: "0",
  border: "none",
  backgroundColor: "[transparent]",
  cursor: "pointer",
  // Into the indent: the icon of the group lines up with its siblings'.
  marginLeft: "[-20px]",
  borderRadius: "sm",
  color: "neutral.s80",
  _hover: { backgroundColor: "neutral.a20", color: "neutral.s110" },
});

/** Asks the list to mount a row's menu, for the row under the pointer and for the row that holds focus. */
type ShowRowMenu = (request: ["pointed" | "focused", string]) => void;

/**
 * A row's trailing button: its menu, or a header's add button. The row is the
 * list's tab stop and ArrowRight reaches the button, so the button leaves the
 * tab order. Arrow keys go on to the list; every other event stops here,
 * before the list takes it for the row. `data-row-action` drives the row's
 * reveal styles.
 */
const RowAction: React.FC<{ children: ReactNode }> = ({ children }) => (
  <span
    role="presentation"
    data-row-action
    ref={(element) => {
      const button = element?.querySelector("button");
      if (button) {
        button.tabIndex = -1;
      }
    }}
    onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      if (!event.key.startsWith("Arrow")) {
        event.stopPropagation();
      }
    }}
  >
    {children}
  </span>
);

interface EntityRowProps extends EntityItem {
  elementId: string;
  tabIndex: 0 | -1;
  menuMounted: boolean;
  showMenu: ShowRowMenu;
  /** For a group of nodes: whether the list shows what it holds. */
  expanded: boolean | undefined;
  /** Whether the row can be dragged onto a group of nodes. */
  draggable: boolean;
  /** Whether the rows being dragged would land in this group. */
  dropTarget: boolean;
}

const EntityRowBody: React.FC<EntityRowProps> = ({
  elementId,
  id,
  type,
  name,
  iconColor,
  variableName,
  depth,
  groupId,
  tabIndex,
  menuMounted,
  showMenu,
  expanded,
  draggable,
  dropTarget,
}) => {
  const selected = useIsSelected(id);
  const TypeIcon = entityIcons[type];

  return (
    <div
      id={elementId}
      role="option"
      aria-selected={selected}
      tabIndex={tabIndex}
      className={rowStyle({ isSelected: selected })}
      style={indentOf(depth)}
      draggable={draggable}
      data-drop-target={dropTarget}
      onPointerEnter={() => showMenu(["pointed", id])}
      // Focus bubbles, from the row's menu button and from an open menu's
      // items as well.
      onFocus={() => showMenu(["focused", id])}
    >
      {expanded === undefined ? null : (
        <button
          type="button"
          data-disclosure
          tabIndex={-1}
          aria-expanded={expanded}
          aria-label={expanded ? `Close ${name}` : `Open ${name}`}
          className={disclosureStyle}
        >
          <span className={chevronStyle({ expanded })}>
            <Icon name="chevronRight" size="xxs" />
          </span>
        </button>
      )}
      <span
        className={iconStyle}
        style={{ color: iconColor ?? ENTITY_ICON_COLOR }}
      >
        <TypeIcon size={ENTITY_ICON_SIZE} />
      </span>
      <div className={nameStyle}>
        {variableName ? (
          <>
            <div>{name}</div>
            <pre className={parameterVarNameStyle}>{variableName}</pre>
          </>
        ) : (
          name
        )}
      </div>
      {menuMounted ? (
        <RowAction>
          <EntityRowMenu id={id} type={type} groupId={groupId} />
        </RowAction>
      ) : null}
    </div>
  );
};

/**
 * The row of one entity. It reads its own selection, so a selection renders
 * the rows it changes and no other.
 *
 * `memo`: the list builds its rows in a loop, where the compiler caches no
 * element, so only a comparison of props keeps a row from rendering each time
 * the list does.
 */
export const EntityRow = memo(EntityRowBody);

/** The header row of a group of entities, which collapses and expands it. */
export const GroupRow: React.FC<{
  elementId: string;
  id: string;
  name: string;
  expanded: boolean;
  action: ComponentType | undefined;
  tabIndex: 0 | -1;
  showMenu: ShowRowMenu;
  /** Whether the rows being dragged would land at the top level, under this header. */
  dropTarget?: boolean;
}> = ({
  elementId,
  id,
  name,
  expanded,
  action: Action,
  tabIndex,
  showMenu,
  dropTarget = false,
}) => (
  <div
    id={elementId}
    role="option"
    aria-selected={false}
    tabIndex={tabIndex}
    className={rowStyle({ isSelected: false })}
    data-drop-target={dropTarget}
    // A header has no menu: when it takes the pointer or the focus, the menu
    // of the row that had it unmounts.
    onPointerEnter={() => showMenu(["pointed", id])}
    onFocus={() => showMenu(["focused", id])}
  >
    <span className={chevronStyle({ expanded })}>
      <Icon name="chevronRight" size="xxs" />
    </span>
    <div className={nameStyle}>{name}</div>
    {Action ? (
      <RowAction>
        <Action />
      </RowAction>
    ) : null}
  </div>
);

/** The message of a group without entities, lined up with the entity rows. */
export const EmptyGroupRow: React.FC<{ message: string }> = ({ message }) => (
  <div className={emptyGroupStyle} style={entityIndent}>
    {message}
  </div>
);
