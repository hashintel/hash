import { HelpTooltip } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import type { SubView } from "../types";

const tabsContainerStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  minWidth: "[0]",
  overflow: "hidden",
});

const tabButtonStyle = cva({
  base: {
    fontSize: "[11px]",
    fontWeight: "medium",
    padding: "[4px 0 4px 10px]",
    textTransform: "uppercase",
    borderRadius: "xs",
    border: "none",
    cursor: "pointer",
    transition: "[all 0.3s ease]",
    background: "[transparent]",
    minWidth: "[0]",
  },
  variants: {
    styleVariant: {
      default: {},
      pill: {
        display: "inline-flex",
        alignItems: "center",
        gap: "1.5",
        padding: "[4px 8px]",
        borderRadius: "md",
        color: "neutral.s90",
        fontSize: "xs",
        textTransform: "none",
        "& [data-mark]": { display: "inline-flex", color: "neutral.s80" },
        "&[aria-selected=true]": {
          backgroundColor: "neutral.bg.subtle",
          color: "neutral.s120",
          "& [data-mark]": { color: "neutral.s90" },
        },
        _hover: { backgroundColor: "neutral.bg.subtle" },
      },
      /* Text tabs with a 2px underline under the selected one (the
         design-system "Tabs" pattern); the strip sets the height. */
      underline: {
        display: "inline-flex",
        alignItems: "center",
        height: "full",
        padding: "0",
        flexShrink: 0,
        borderRadius: "[0]",
        borderBottomWidth: "[2px]",
        borderBottomStyle: "solid",
        borderBottomColor: "[transparent]",
        color: "neutral.s90",
        /* 13px: the design's 14px with 3 tab names does not fit the default
           280px sidebar beside the search button. */
        fontSize: "[13px]",
        lineHeight: "none",
        textTransform: "none",
        transition: "[color 120ms ease-out, border-color 120ms ease-out]",
        "& > span": {
          paddingRight: "0",
          overflow: "visible",
          maskImage: "[none]",
        },
        "&[aria-selected=true]": {
          color: "neutral.s120",
          borderBottomColor: "neutral.s65",
        },
        _hover: { color: "neutral.s120" },
      },
    },
    active: {
      true: {},
      false: {},
    },
  },
  compoundVariants: [
    {
      styleVariant: "default",
      active: true,
      css: {
        opacity: "[1]",
        backgroundColor: "[rgba(0, 0, 0, 0.08)]",
        color: "neutral.s125",
      },
    },
    {
      styleVariant: "default",
      active: false,
      css: {
        opacity: "[0.6]",
        color: "neutral.s105",
        _hover: {
          opacity: "[1]",
          backgroundColor: "[rgba(0, 0, 0, 0.04)]",
          color: "neutral.s115",
        },
      },
    },
  ],
});

/**
 * When a tab is too narrow for its label, the text is clipped (no wrap, no
 * ellipsis) and fades out on the right via a mask, so it blends into whatever
 * background is behind it (panel glass or the active-tab pill). The trailing
 * padding replaces the button's own right padding: labels that fit never
 * reach the faded zone.
 */
const tabButtonLabelStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  whiteSpace: "nowrap",
  overflow: "hidden",
  paddingRight: "[10px]",
  maskImage:
    "[linear-gradient(to right, black calc(100% - 10px), transparent)]",
});

const attentionBadgeStyle = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: "[16px]",
  height: "[16px]",
  paddingX: "[4px]",
  borderRadius: "full",
  backgroundColor: "blue.s90",
  color: "white",
  fontSize: "[9px]",
  lineHeight: "[16px]",
  flexShrink: 0,
});

const attentionMarkerStyle = css({
  width: "[6px]",
  height: "[6px]",
  borderRadius: "full",
  backgroundColor: "blue.s90",
  flexShrink: 0,
});

const liveRegionStyle = css({
  position: "absolute",
  width: "[1px]",
  height: "[1px]",
  padding: "0",
  margin: "[-1px]",
  overflow: "hidden",
  clip: "[rect(0, 0, 0, 0)]",
  whiteSpace: "nowrap",
  border: "0",
});

export type TabsStyleVariant = "default" | "pill" | "underline";

export type HorizontalTabView = Pick<SubView, "id" | "title" | "tooltip"> & {
  mark?: React.ReactNode;
  attention?: { count?: number; marker?: boolean };
};

const contentStyle = cva({
  base: {
    fontSize: "xs",
    flex: "[1]",
    overflowY: "auto",
  },
  variants: {
    padded: {
      // Includes the 4px that previously came from the outer panel container,
      // so padded subviews keep the same visual inset.
      true: { padding: "[16px]" },
      false: { padding: "0" },
    },
  },
  defaultVariants: { padded: true },
});

interface TabButtonProps {
  subView: HorizontalTabView;
  isActive: boolean;
  onClick: () => void;
  styleVariant: TabsStyleVariant;
}

const TabButton: React.FC<TabButtonProps> = ({
  subView,
  isActive,
  onClick,
  styleVariant,
}) => {
  const tabId = `tab-${subView.id}`;
  const tabpanelId = `tabpanel-${subView.id}`;

  return (
    <button
      type="button"
      id={tabId}
      onClick={onClick}
      className={tabButtonStyle({ active: isActive, styleVariant })}
      aria-label={subView.title}
      aria-selected={isActive}
      tabIndex={isActive ? 0 : -1}
      aria-controls={tabpanelId}
      role="tab"
    >
      <span className={tabButtonLabelStyle}>
        {subView.mark && (
          <span data-mark aria-hidden="true">
            {subView.mark}
          </span>
        )}
        {subView.title}
        {subView.attention?.count ? (
          <span
            className={attentionBadgeStyle}
            aria-hidden="true"
            data-attention
          >
            {subView.attention.count > 9 ? "9+" : subView.attention.count}
          </span>
        ) : subView.attention?.marker ? (
          <span
            className={attentionMarkerStyle}
            aria-hidden="true"
            data-attention
          />
        ) : null}
        {subView.tooltip && <HelpTooltip content={subView.tooltip} />}
      </span>
    </button>
  );
};

/**
 * Renders just the tab bar portion of the horizontal tabs.
 * Useful when you need to compose the tabs header separately from the content.
 */
export const HorizontalTabsHeader: React.FC<{
  subViews: HorizontalTabView[];
  activeTabId: string;
  onTabChange: (tabId: string) => void;
  announcement?: string;
  styleVariant?: TabsStyleVariant;
}> = ({
  subViews,
  activeTabId,
  onTabChange,
  announcement,
  styleVariant = "default",
}) => {
  return (
    <>
      <div
        className={tabsContainerStyle}
        data-style-variant={styleVariant}
        role="tablist"
        tabIndex={-1}
        onKeyDown={(event) => {
          const index = subViews.findIndex((tab) => tab.id === activeTabId);
          let nextIndex: number;
          switch (event.key) {
            case "ArrowRight":
              nextIndex = (index + 1) % subViews.length;
              break;
            case "ArrowLeft":
              nextIndex = (index - 1 + subViews.length) % subViews.length;
              break;
            case "Home":
              nextIndex = 0;
              break;
            case "End":
              nextIndex = subViews.length - 1;
              break;
            default:
              return;
          }
          const next = subViews[nextIndex];
          if (!next) return;
          event.preventDefault();
          onTabChange(next.id);
          event.currentTarget
            .querySelectorAll<HTMLButtonElement>('[role="tab"]')
            [nextIndex]?.focus();
        }}
      >
        {subViews.map((subView) => (
          <TabButton
            key={subView.id}
            subView={subView}
            isActive={activeTabId === subView.id}
            onClick={() => onTabChange(subView.id)}
            styleVariant={styleVariant}
          />
        ))}
      </div>
      <span className={liveRegionStyle} aria-live="polite" role="status">
        {announcement}
      </span>
    </>
  );
};

/**
 * Returns the header action for the currently active tab.
 * Used to render custom actions (like add buttons) in the panel header.
 */
export const HorizontalTabsHeaderAction: React.FC<{
  subViews: SubView[];
  activeTabId: string;
}> = ({ subViews, activeTabId }) => {
  const activeSubView =
    subViews.find((sv) => sv.id === activeTabId) ?? subViews[0];

  if (!activeSubView?.renderHeaderAction) {
    return null;
  }

  return <>{activeSubView.renderHeaderAction()}</>;
};

/**
 * Renders just the content portion of the horizontal tabs.
 * Useful when you need to compose the content separately from the tabs header.
 */
export const HorizontalTabsContent: React.FC<{
  subViews: SubView[];
  activeTabId: string;
}> = ({ subViews, activeTabId }) => {
  const activeSubView =
    subViews.find((sv) => sv.id === activeTabId) ?? subViews[0];

  if (!activeSubView) {
    return null;
  }

  const Component = activeSubView.component;

  const tabpanelId = `tabpanel-${activeTabId}`;
  const tabId = `tab-${activeTabId}`;

  return (
    <div
      id={tabpanelId}
      className={contentStyle({ padded: !activeSubView.noPadding })}
      role="tabpanel"
      aria-labelledby={tabId}
    >
      <Component />
    </div>
  );
};
