import { Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { useEditorActions } from "../../../../../../react/state/editor-context";
import { nodeFocusStyle } from "../../../styles/focus";
import {
  iconContainerBaseStyle,
  nodeCardStyle,
  nodeContainerStyle,
  nodeSubtitleStyle,
  nodeTextAreaStyle,
  nodeTitleStyle,
} from "./node-card-styles";

import type { CanvasGroupNode } from "../../../canvas-scene";
import type { GroupNodeType } from "./react-flow-types";
import type { NodeProps } from "@xyflow/react";

/**
 * The frame of an open group. It lies under the nodes it holds and under the
 * arcs, and takes no pointer: a press inside it reaches the canvas, so a
 * selection box or a pan starts there as anywhere else. Only its label is
 * pressed, to select the group and to drag it.
 */
const frameStyle = cx(
  "node-surface",
  "node-border",
  css({
    position: "relative",
    width: "full",
    height: "full",
    boxSizing: "border-box",
    "--node-border": "var(--colors-neutral-s60)",
    // A wash, so a group nested in another is a shade deeper than it.
    "--node-fill":
      "color-mix(in srgb, var(--colors-neutral-s100) 4%, transparent)",
    border: "[1px solid var(--node-border)]",
    borderRadius: "[14px]",
    backgroundColor: "[var(--node-fill)]",
    pointerEvents: "none",
    "&[data-selected=true]": {
      "--node-border": "var(--colors-blue-s70)",
      boxShadow: "[0 0 0 1px var(--node-border)]",
    },
  }),
);

const labelStyle = cx(
  "node-fill",
  css({
    position: "absolute",
    top: "[4px]",
    left: "[6px]",
    maxWidth: "[calc(100% - 12px)]",
    height: "[22px]",
    display: "flex",
    alignItems: "center",
    gap: "[2px]",
    padding: "[0 8px 0 0]",
    borderRadius: "sm",
    "--node-fill": "transparent",
    backgroundColor: "[var(--node-fill)]",
    pointerEvents: "auto",
    cursor: "grab",
    _hover: { "--node-fill": "var(--colors-neutral-s20)" },
  }),
);

const labelNameStyle = cx(
  "node-text",
  css({
    fontSize: "xs",
    fontWeight: "medium",
    "--node-text": "var(--colors-neutral-s105)",
    color: "[var(--node-text)]",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    "[data-selected=true] &": {
      "--node-text": "var(--colors-blue-s90)",
    },
  }),
);

const toggleStyle = cx(
  "node-fill",
  css({
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: "0",
    width: "[22px]",
    height: "[22px]",
    border: "none",
    borderRadius: "sm",
    "--node-fill": "transparent",
    backgroundColor: "[var(--node-fill)]",
    color: "neutral.s90",
    cursor: "pointer",
    _hover: {
      "--node-fill": "var(--colors-neutral-s30)",
      color: "neutral.s115",
    },
  }),
);

/**
 * The card of a collapsed group: a card like a node's, on two more that show
 * behind it, since it stands for several.
 */
const cardStyle = css({
  borderRadius: "lg",
  "--node-border": "var(--colors-neutral-s70)",
  "--node-fill": "var(--colors-neutral-s00)",
  "--node-elevation":
    "3px 3px 0 -1px var(--colors-neutral-s00), 3px 3px 0 0 var(--colors-neutral-s60), 6px 6px 0 -1px var(--colors-neutral-s00), 6px 6px 0 0 var(--colors-neutral-s50)",
  _hover: {
    "--node-border": "var(--colors-neutral-s100)",
  },
  "&[data-holds-selection=true]": {
    "--node-border": "var(--colors-blue-s70)",
  },
});

const cardIconStyle = css({
  borderRadius: "md",
});

const cardTextStyle = css({ flex: "1" });

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** What a collapsed group stands for, as the line under its name. */
const describeContents = ({
  nodeCount,
  groupCount,
}: Pick<CanvasGroupNode, "nodeCount" | "groupCount">): string =>
  groupCount === 0
    ? plural(nodeCount, "node")
    : `${plural(nodeCount, "node")} · ${plural(groupCount, "group")}`;

/**
 * A group of the net's nodes: the frame around them, or the card that stands
 * for them once collapsed. Its button collapses and opens it, which the
 * editor remembers and the document does not.
 */
export const GroupNode: React.FC<NodeProps<GroupNodeType>> = ({
  data,
  selected,
}: NodeProps<GroupNodeType>) => {
  const { toggleGroupCollapse } = useEditorActions();

  const toggle = (
    <button
      type="button"
      // nodrag, nopan: a press is neither a drag of the group nor a pan.
      // nokey: Space and Enter toggle the group without selecting it.
      className={cx("nodrag", "nopan", "nokey", toggleStyle)}
      aria-label={data.collapsed ? "Open group" : "Collapse group"}
      aria-expanded={!data.collapsed}
      onClick={(event) => {
        event.stopPropagation();
        toggleGroupCollapse(data.id);
      }}
    >
      <Icon name={data.collapsed ? "chevronRight" : "chevronDown"} size="xs" />
    </button>
  );

  if (!data.collapsed) {
    return (
      <div className={frameStyle} data-selected={selected}>
        <div className={labelStyle} title={data.label}>
          {toggle}
          <span className={labelNameStyle}>{data.label}</span>
        </div>
      </div>
    );
  }

  // React Flow marks a node selected as a drag-selection is drawn, before the
  // change reaches the editor's own selection.
  const focus = selected ? "focused" : data.focus;

  return (
    <div className={nodeContainerStyle}>
      <div
        className={cx(nodeCardStyle, cardStyle, nodeFocusStyle({ focus }))}
        data-holds-selection={data.holdsSelection}
      >
        <div
          className={cx("node-inlay", iconContainerBaseStyle, cardIconStyle)}
        >
          <Icon name="layer" />
        </div>
        <div className={cx(nodeTextAreaStyle, cardTextStyle)}>
          <div className={nodeTitleStyle}>{data.label}</div>
          <div className={nodeSubtitleStyle}>{describeContents(data)}</div>
        </div>
        {toggle}
      </div>
    </div>
  );
};
