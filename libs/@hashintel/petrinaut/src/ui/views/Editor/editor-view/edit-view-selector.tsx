import { use } from "react";

import { SegmentedControl } from "@hashintel/ds-components";
import { css, cva, cx } from "@hashintel/ds-helpers/css";

import { EditorContext } from "../../../../react/state/editor-context";
import { UserSettingsContext } from "../../../../react/state/user-settings-context";
import { useDock } from "../../../dock/dock-context";

const selectorStyle = css({
  display: "flex",
  position: "absolute",
  width: "[var(--edit-view-selector-width)]",
  zIndex: "[calc(var(--z-index-sticky) + 1)]",
  borderRadius: "[6px]",
  backgroundColor: "white.a95",
});

const controlStyle = cva({
  base: {
    "&&": { width: "full", height: "[24px]", boxSizing: "border-box" },
    // Fade the controls so the blur layer stays fully opaque.
    opacity: "[0.8]",
    _hover: { opacity: "[1]" },
    _focusWithin: { opacity: "[1]" },
  },
  variants: {
    animated: {
      true: {
        transition: "[opacity 150ms ease-in-out]",
        "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
      },
    },
    floating: {
      true: {
        "&&": {
          backgroundColor: "[transparent]",
          boxShadow: "[none]",
          outline: "[1px solid {colors.neutral.a60}]",
          outlineOffset: "[-1px]",
        },
        "& [data-part='indicator']": {
          backgroundColor: "white/60",
          borderColor: "neutral.a70",
          boxShadow: "[none]",
        },
      },
    },
  },
});

const placementStyle = cva({
  base: {},
  variants: {
    floating: {
      true: {
        backgroundColor: "white/35",
        backdropFilter: "[blur(8px)]",
      },
    },
    animated: {
      true: {
        transition:
          "[left 150ms cubic-bezier(0.16, 1, 0.3, 1), top 150ms cubic-bezier(0.16, 1, 0.3, 1)]",
        "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
      },
    },
  },
});

export const EditViewSelector = () => {
  const { editViewMode, setEditViewMode } = use(EditorContext);
  const { showAnimations } = use(UserSettingsContext);
  const dock = useDock();
  const isCanvas = editViewMode === "canvas";
  // Beside the left dock, level with the top of the panels.
  const { gap } = dock.state.chrome;
  const left = (isCanvas ? dock.state.insets.left : 0) + Math.max(gap, 12);

  return (
    <div
      className={cx(
        selectorStyle,
        placementStyle({
          floating: isCanvas,
          animated: showAnimations,
        }),
      )}
      style={{
        left: `min(${left}px, max(12px, calc(100% - var(--edit-view-selector-width) - 12px)))`,
        top: isCanvas ? Math.max(gap, 12) : 10,
      }}
    >
      <SegmentedControl
        className={controlStyle({
          floating: isCanvas,
          animated: showAnimations,
        })}
        aria-label="Edit view"
        size="xs"
        value={editViewMode}
        onChange={setEditViewMode}
        items={[
          { label: "Canvas", value: "canvas" },
          { label: "Definitions", value: "definitions" },
        ]}
      />
    </div>
  );
};
