import { use, useMemo } from "react";

import { Button } from "@hashintel/ds-components";
import { css, cva, cx } from "@hashintel/ds-helpers/css";

import { EditorContext } from "../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../react/state/sdcpn-context";
import { UserSettingsContext } from "../../../../../react/state/user-settings-context";
import { GlassPanel } from "../../../../components/glass-panel";
import { HorizontalTabsHeader } from "../../../../components/sub-view/horizontal/horizontal-tabs-container";
import { VerticalSubViewsContainer } from "../../../../components/sub-view/vertical/vertical-sub-views-container";
import {
  MAX_LEFT_SIDEBAR_WIDTH,
  MIN_LEFT_SIDEBAR_WIDTH,
} from "../../../../constants/ui";
import {
  LEFT_SIDEBAR_EDIT_TABS,
  LEFT_SIDEBAR_SUBVIEWS,
  type LeftSidebarEditTabId,
} from "../../../../constants/ui-subviews";
import { ShortcutTooltip } from "../../../../keyboard-shortcut";
import { FocusRoot, FocusStack } from "../../../../worksheet/focus-stack";
import { searchSubView } from "./subviews/search-panel";

import type { SubView } from "../../../../components/sub-view/types";

const glassPanelBaseStyle = css({
  position: "absolute",
  zIndex: "[calc(var(--z-index-sticky) - 1)]",
  top: "0",
  left: "0",
  bottom: "0",
  borderRightWidth: "thin",
  boxSizing: "border-box",
});

const panelStyle = cva({
  base: {},
  variants: {
    open: {
      true: {},
      false: {
        transform: "translateX(-100%)",
        pointerEvents: "none",
      },
    },
    animating: {
      true: {
        transitionProperty:
          "[width, opacity, height, top, left, right, bottom, transform]",
        transitionDuration: "[150ms]",
        transitionTimingFunction: "[cubic-bezier(0.16, 1, 0.3, 1)]",
      },
    },
  },
});

const contentWrapperStyle = css({
  position: "relative",
  height: "full",
  overflow: "hidden",
});

const contentLayerStyle = cva({
  base: {
    position: "absolute",
    inset: "0",
    display: "flex",
    flexDirection: "column",
    transition: "[opacity 120ms ease-in-out, transform 120ms ease-in-out]",
  },
  variants: {
    active: {
      true: {
        opacity: "1",
        transform: "none",
        pointerEvents: "auto",
      },
      false: {
        opacity: "0",
        pointerEvents: "none",
        visibility: "hidden",
      },
    },
    direction: {
      forward: {},
      backward: {},
    },
  },
  compoundVariants: [
    {
      active: false,
      direction: "forward",
      css: { transform: "translateX(-8px)" },
    },
    {
      active: false,
      direction: "backward",
      css: { transform: "translateX(8px)" },
    },
  ],
});

/* Header per the design-system sidebar: 40px, text tabs 20px apart, then a
   divider and the search button. */
const tabStripStyle = css({
  display: "flex",
  alignItems: "stretch",
  gap: "1",
  flexShrink: 0,
  h: "10",
  pl: "3",
  pr: "1",
  borderBottomWidth: "thin",
  borderBottomColor: "neutral.a20",
  "& [role=tablist]": {
    flex: "[1]",
    gap: "2.5",
    alignSelf: "stretch",
    overflow: "visible",
  },
});

const tabStripDividerStyle = css({
  alignSelf: "center",
  width: "[1px]",
  height: "5",
  backgroundColor: "neutral.a20",
  flexShrink: 0,
});

const tabStripActionStyle = css({
  display: "flex",
  alignItems: "center",
  flexShrink: 0,
});

const tabContentStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "[1]",
  minHeight: "[0]",
});

/**
 * LeftSideBar displays tools and content panels.
 * Visibility is controlled by the TopBar's sidebar toggle.
 * Resizable from the right edge.
 *
 * In Edit mode the panel splits into 3 tabs — Nodes, Declarations,
 * Specification — each a vertical stack of sub views; other modes keep the
 * single Entities tree.
 */
export const LeftSideBar: React.FC = () => {
  const {
    isLeftSidebarOpen: isOpen,
    leftSidebarWidth,
    setLeftSidebarWidth,
    isPanelAnimating,
    isSearchOpen,
    setSearchOpen,
    globalMode,
  } = use(EditorContext);
  const { extensions } = use(SDCPNContext);

  const {
    keepPanelsMounted,
    enableNetComponents,
    leftSidebarEditTab: editTabId,
    setLeftSidebarEditTab: setEditTabId,
  } = use(UserSettingsContext);

  // The sidebar is visible when explicitly opened OR when search is active
  const isVisible = isOpen || isSearchOpen;

  const showsNetsList = extensions.subnets && enableNetComponents;
  const withoutNetsList = (subViews: readonly SubView[]) =>
    subViews.filter((subView) =>
      subView.id === "nets-list" ? showsNetsList : true,
    );

  const sidebarSubViews = withoutNetsList(LEFT_SIDEBAR_SUBVIEWS);
  const editTab =
    LEFT_SIDEBAR_EDIT_TABS.find((tab) => tab.id === editTabId) ??
    LEFT_SIDEBAR_EDIT_TABS[0]!;
  // The tab names the main sub view and the strip holds the search button,
  // so the main sub view's own header row would repeat both.
  const editTabSubViews = withoutNetsList(editTab.subViews).map((subView) =>
    subView.main ? { ...subView, hideHeader: true } : subView,
  );

  const searchSubViews = useMemo(() => [searchSubView], []);

  if (!isVisible && !isPanelAnimating && !keepPanelsMounted) {
    return null;
  }

  return (
    <GlassPanel
      className={cx(
        glassPanelBaseStyle,
        panelStyle({ open: isVisible, animating: isPanelAnimating }),
      )}
      style={{ width: leftSidebarWidth }}
      resizable={{
        edge: "right",
        size: leftSidebarWidth,
        onResize: setLeftSidebarWidth,
        minSize: MIN_LEFT_SIDEBAR_WIDTH,
        maxSize: MAX_LEFT_SIDEBAR_WIDTH,
      }}
    >
      <div className={contentWrapperStyle}>
        <div
          className={contentLayerStyle({
            active: !isSearchOpen,
            direction: "forward",
          })}
        >
          {globalMode === "edit" ? (
            <>
              <div className={tabStripStyle}>
                <HorizontalTabsHeader
                  subViews={LEFT_SIDEBAR_EDIT_TABS}
                  activeTabId={editTab.id}
                  onTabChange={(tabId) =>
                    setEditTabId(tabId as LeftSidebarEditTabId)
                  }
                  styleVariant="underline"
                />
                <span aria-hidden="true" className={tabStripDividerStyle} />
                <div className={tabStripActionStyle}>
                  <ShortcutTooltip label="Search list" shortcut="mod+f">
                    <Button
                      aria-label="Search list"
                      size="xs"
                      variant="ghost"
                      iconName="search"
                      onClick={() => setSearchOpen(true)}
                    />
                  </ShortcutTooltip>
                </div>
              </div>
              <div className={tabContentStyle} data-left-sidebar-edit>
                {/* Keyed so each tab keeps its own section state. Flow
                    layout so a second section (Nets) follows the list
                    directly instead of sitting at the bottom. */}
                <VerticalSubViewsContainer
                  key={editTab.id}
                  name={`left-sidebar-${editTab.id}`}
                  subViews={editTabSubViews}
                  layout="flow"
                />
              </div>
            </>
          ) : (
            <VerticalSubViewsContainer
              name="left-sidebar"
              subViews={sidebarSubViews}
            />
          )}
        </div>
        <div
          className={contentLayerStyle({
            active: isSearchOpen,
            direction: "backward",
          })}
        >
          {/* One vertical focus flow joins the search input in the header
              with the result list below it. */}
          <FocusRoot>
            <FocusStack axis="vertical">
              <VerticalSubViewsContainer
                name="left-sidebar-search"
                subViews={searchSubViews}
              />
            </FocusStack>
          </FocusRoot>
        </div>
      </div>
    </GlassPanel>
  );
};
