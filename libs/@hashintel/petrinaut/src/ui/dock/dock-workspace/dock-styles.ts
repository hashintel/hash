import { css, cva } from "@hashintel/ds-helpers/css";

/**
 * The raised look of a panel when the workspace has gaps: a hairline border,
 * a soft drop shadow, and an inner highlight along the top edge with a faint
 * inner shade along the bottom, so the panel reads as a slab with some volume.
 */
export const panelSurfaceStyle = cva({
  base: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    minWidth: "[0]",
    minHeight: "[0]",
    backgroundColor: "neutral.s00",
    boxSizing: "border-box",
  },
  variants: {
    chrome: {
      /** Part of a flush dock, which draws the surface for all its groups. */
      plain: {},
      card: {
        borderRadius: "[var(--dock-radius)]",
        overflow: "hidden",
        boxShadow:
          "[0 0 0 1px rgba(15, 23, 42, 0.09), 0 1px 2px rgba(15, 23, 42, 0.06), 0 6px 18px -8px rgba(15, 23, 42, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.95), inset 0 -1px 0 rgba(15, 23, 42, 0.04), inset 0 0 0 1px rgba(255, 255, 255, 0.55)]",
      },
      window: {
        borderRadius: "[max(var(--dock-radius), 8px)]",
        overflow: "hidden",
        boxShadow:
          "[0 0 0 1px rgba(15, 23, 42, 0.1), 0 2px 4px rgba(15, 23, 42, 0.06), 0 18px 40px -12px rgba(15, 23, 42, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.95), inset 0 -1px 0 rgba(15, 23, 42, 0.04)]",
      },
    },
  },
  defaultVariants: { chrome: "plain" },
});

export const groupHeaderStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[4px]",
  height: "[34px]",
  flexShrink: "0",
  paddingX: "[6px]",
  borderBottomWidth: "[1px]",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.a20",
  containerType: "inline-size",
  containerName: "dock-group-header",
  "&[data-movable]": { cursor: "grab" },
});

export const tabListStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[2px]",
  minWidth: "[0]",
  overflow: "hidden",
  flexShrink: "1",
});

export const tabStyle = cva({
  base: {
    display: "inline-flex",
    alignItems: "center",
    gap: "[6px]",
    height: "[24px]",
    paddingX: "[8px]",
    borderRadius: "[6px]",
    border: "none",
    background: "[transparent]",
    color: "neutral.s90",
    fontSize: "xs",
    fontWeight: "medium",
    whiteSpace: "nowrap",
    cursor: "pointer",
    flexShrink: "0",
    userSelect: "none",
    touchAction: "none",
    transition: "[background-color 120ms ease, color 120ms ease]",
    _hover: { backgroundColor: "neutral.bg.subtle", color: "neutral.s115" },
    _focusVisible: {
      outline: "[2px solid {colors.blue.s90}]",
      outlineOffset: "[-2px]",
    },
    "&[aria-selected=true]": {
      backgroundColor: "neutral.bg.subtle",
      color: "neutral.s125",
    },
  },
  variants: {
    dragging: {
      true: { opacity: "[0.45]" },
    },
  },
});

export const headerSpacerStyle = css({
  flex: "[1]",
  alignSelf: "stretch",
  minWidth: "[8px]",
});

export const headerActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[2px]",
  flexShrink: "[10]",
  minWidth: "[0]",
});

export const groupContentStyle = cva({
  base: {
    position: "relative",
    flex: "[1]",
    minHeight: "[0]",
    overflowY: "auto",
    fontSize: "xs",
  },
  variants: {
    bleed: {
      true: { display: "flex", flexDirection: "column" },
      false: { padding: "[12px]" },
    },
  },
});
