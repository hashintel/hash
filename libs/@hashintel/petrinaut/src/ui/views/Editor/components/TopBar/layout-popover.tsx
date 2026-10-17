import { use, useRef, useState } from "react";

import { Button, Icon, Popover } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import { EditorContext } from "../../../../../react/state/editor-context";
import { usePanelTarget } from "../../../../../react/state/use-selection";
import { isSpecificationTarget } from "../../specification-panel";

const contentStyle = css({
  width: "[300px]",
});

const panelRowStyle = css({
  display: "grid",
  gridTemplateColumns: "repeat(3, 1fr)",
  gap: "2",
  padding: "2",
});

const panelButtonStyle = cva({
  base: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "1.5",
    height: "[64px]",
    borderRadius: "xl",
    borderWidth: "[1px]",
    borderStyle: "solid",
    borderColor: "neutral.s30",
    backgroundColor: "neutral.s00",
    color: "neutral.s90",
    fontSize: "sm",
    fontWeight: "medium",
    cursor: "pointer",
    transition: "[border-color 120ms ease, color 120ms ease]",
    _hover: {
      borderColor: "neutral.s50",
      color: "neutral.s120",
    },
    _focusVisible: {
      outline: "[2px solid var(--colors-blue-s60)]",
      outlineOffset: "[1px]",
    },
  },
  variants: {
    on: {
      true: {
        borderColor: "neutral.s100",
        color: "neutral.s120",
        _hover: {
          borderColor: "neutral.s110",
        },
      },
    },
    disabled: {
      true: {
        cursor: "not-allowed",
        opacity: "[0.5]",
        _hover: {
          borderColor: "neutral.s30",
          color: "neutral.s90",
        },
      },
    },
  },
});

const dividerStyle = css({
  height: "[1px]",
  backgroundColor: "neutral.s30",
  marginX: "2",
});

const footerStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "2",
  paddingLeft: "3",
  fontSize: "sm",
  color: "neutral.s110",
});

type PanelSide = "left" | "bottom" | "right";

/**
 * A frame with the panel's side filled in, as the layout pickers in design
 * tools draw them. The outline is the workspace, the fill is the panel.
 */
const PanelGlyph = ({ side, on }: { side: PanelSide; on: boolean }) => {
  const fill = on ? "currentColor" : "var(--colors-neutral-s40)";
  const region =
    side === "left" ? (
      <rect x="3" y="3" width="4.5" height="12" rx="1" fill={fill} />
    ) : side === "right" ? (
      <rect x="10.5" y="3" width="4.5" height="12" rx="1" fill={fill} />
    ) : (
      <rect x="3" y="10.5" width="12" height="4.5" rx="1" fill={fill} />
    );
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <rect
        x="1.5"
        y="1.5"
        width="15"
        height="15"
        rx="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      {region}
    </svg>
  );
};

const PANEL_LABELS: Record<PanelSide, string> = {
  left: "Left",
  bottom: "Bottom",
  right: "Right",
};

/**
 * Replaces the plain collapse-sidebar button: one place to show or hide the
 * 3 workspace panels. The right panel follows the selection, so it can only
 * be hidden (by clearing the selection); with nothing selected its card is
 * disabled and says why.
 */
export const LayoutPopover = () => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const {
    isLeftSidebarOpen,
    setLeftSidebarOpen,
    setSearchOpen,
    isBottomPanelOpen,
    setBottomPanelOpen,
    initialStatePicking,
    clearSelection,
  } = use(EditorContext);
  const panelTarget = usePanelTarget();

  // The same condition the properties panel uses to decide whether it is up.
  const isRightPanelOpen =
    panelTarget.kind !== "none" &&
    !isSpecificationTarget(panelTarget) &&
    initialStatePicking === null;

  const openCount =
    Number(isLeftSidebarOpen) +
    Number(isBottomPanelOpen) +
    Number(isRightPanelOpen);
  const anyOpen = openCount > 0;

  const setLeft = (nextOpen: boolean) => {
    setLeftSidebarOpen(nextOpen);
    if (!nextOpen) {
      setSearchOpen(false);
    }
  };

  const panels: Array<{
    side: PanelSide;
    on: boolean;
    disabled?: boolean;
    disabledReason?: string;
    toggle: () => void;
  }> = [
    {
      side: "left",
      on: isLeftSidebarOpen,
      toggle: () => setLeft(!isLeftSidebarOpen),
    },
    {
      side: "bottom",
      on: isBottomPanelOpen,
      toggle: () => setBottomPanelOpen(!isBottomPanelOpen),
    },
    {
      side: "right",
      on: isRightPanelOpen,
      disabled: !isRightPanelOpen,
      disabledReason: "Opens when something is selected",
      toggle: () => clearSelection(),
    },
  ];

  const showAll = () => {
    setLeft(true);
    setBottomPanelOpen(true);
  };

  const hideAll = () => {
    setLeft(false);
    setBottomPanelOpen(false);
    if (isRightPanelOpen) {
      clearSelection();
    }
  };

  return (
    <>
      <Button
        ref={triggerRef}
        size="sm"
        variant="ghost"
        iconName="sidebar"
        aria-label="Layout"
        aria-expanded={open}
        tooltip="Layout"
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      />
      {open && (
        <Popover
          triggerRef={triggerRef}
          position="bottom-start"
          onClose={() => setOpen(false)}
        >
          <Popover.Container className={contentStyle}>
            <Popover.Body withPadding={false}>
              <div className={panelRowStyle} role="group" aria-label="Panels">
                {panels.map(
                  ({ side, on, disabled, disabledReason, toggle }) => (
                    <button
                      key={side}
                      type="button"
                      className={panelButtonStyle({ on, disabled })}
                      aria-pressed={on}
                      aria-disabled={disabled}
                      aria-label={`${PANEL_LABELS[side]} panel`}
                      title={disabled ? disabledReason : undefined}
                      onClick={() => {
                        if (!disabled) {
                          toggle();
                        }
                      }}
                    >
                      <PanelGlyph side={side} on={on} />
                      <span>{PANEL_LABELS[side]}</span>
                    </button>
                  ),
                )}
              </div>
              <div className={dividerStyle} />
              <div className={footerStyle}>
                <span>
                  {openCount === 0
                    ? "No panels shown"
                    : `${openCount} of 3 panels shown`}
                </span>
                <Button
                  size="xs"
                  variant="subtle"
                  prefix={
                    <Icon name={anyOpen ? "eyeSlash" : "eye"} size="xs" />
                  }
                  onClick={anyOpen ? hideAll : showAll}
                >
                  {anyOpen ? "Hide all" : "Show all"}
                </Button>
              </div>
            </Popover.Body>
          </Popover.Container>
        </Popover>
      )}
    </>
  );
};
