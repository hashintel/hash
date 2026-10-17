import React, { Fragment, use, useEffect, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";

import {
  Button,
  HelpTooltip,
  Icon,
  useAvoidScrollWidthChange,
} from "@hashintel/ds-components";
import { css, cva, cx } from "@hashintel/ds-helpers/css";

import { UserSettingsContext } from "../../../../react/state/user-settings-context";
import { useScrollOverflow } from "../../../hooks/use-scroll-overflow";
import { usePetrinautPresentation } from "../../../views/shared/presentation-context";
import { useSubViewMaximization } from "./vertical-sub-views-container/use-sub-view-maximization";

import type { SubView } from "../types";

/** Height of the header row in pixels */
const HEADER_HEIGHT = 44;
/** Size of the icon in the main header */
const HEADER_ICON_SIZE = 16;
/** Default minimum panel height when no per-subview minHeight is set */
const DEFAULT_MIN_PANEL_HEIGHT = 100;

const containerStyle = css({
  position: "relative",
  flex: "[1]",
  minHeight: "[0]",
});

const expandedSectionStyle = css({
  position: "absolute",
  inset: "[0]",
  zIndex: "[2]",
  backgroundColor: "neutral.s00",
});

/**
 * "flow" layout: the whole container is one scroll area and sections stack
 * at their natural height (code sections keep a fixed, user-resizable height).
 */
const flowContainerStyle = css({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  flex: "[1]",
  minHeight: "[0]",
});

const flowSectionStyle = css({
  display: "flex",
  flexDirection: "column",
  flexShrink: 0,
});

/** The main section's header stays visible while the rest of the panel scrolls. */
const flowSectionHeaderStyle = css({
  position: "sticky",
  top: "[0]",
  zIndex: "[1]",
  backgroundColor: "neutral.s00",
});

const flowSectionContentStyle = css({
  display: "flex",
  flexDirection: "column",
  "--subview-content-inline-padding": "[16px]",
  px: "[var(--subview-content-inline-padding)]",
  pb: "3",
  "[data-subview-full-width-code] &": { paddingBottom: "0" },
});

const flowFillStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "[1]",
  minHeight: "[0]",
});

const flowResizableContentStyle = css({
  overflow: "hidden",
  resize: "vertical",
});

const flowDividerStyle = css({
  flexShrink: 0,
  borderTopWidth: "thin",
  borderTopColor:
    "[var(--petrinaut-panel-divider-color, {colors.neutral.a20})]",
});

/**
 * Animate programmatic collapse/expand via CSS transition on flex-grow.
 * Only applied after a user toggle so the initial mount doesn't animate.
 * Disabled when a separator is actively being dragged (data-separator="active")
 * so drag-to-resize stays snappy.
 */
const panelTransitionStyle = css({
  "& [data-panel]": {
    transition: "[flex-grow 200ms ease-out]",
  },
  "&:has([data-separator=active]) [data-panel]": {
    transition: "[none]",
  },
});

const sectionWrapperStyle = css({
  display: "flex",
  flexDirection: "column",
  height: "[100%]",
  overflow: "hidden",
});

const headerRevealStyle = css({
  /* Reveal header actions and info tooltip on hover or focus-within */
  "&:hover [data-header-action], &:focus-within [data-header-action]": {
    opacity: "[1]",
    width: "auto",
    overflow: "visible",
    transition: "[opacity 150ms ease-out]",
  },
  "&:hover [data-info-tooltip], &:focus-within [data-info-tooltip]": {
    opacity: "[1]",
  },
});

const sectionMotionStyle = css({
  transition: "[opacity 180ms ease-out]",
  "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
});

const breadcrumbStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  flex: "1",
  minWidth: "0",
  pl: "1",
  fontSize: "sm",
  fontWeight: "medium",
  color: "neutral.s100",
  lineHeight: "[20px]",
});

const parentTitleStyle = css({
  appearance: "none",
  border: "[0]",
  backgroundColor: "[transparent]",
  padding: "0",
  display: "flex",
  alignItems: "center",
  gap: "2",
  flex: "[0 1 auto]",
  minWidth: "0",
  overflow: "hidden",
  whiteSpace: "nowrap",
  textAlign: "left",
  font: "[inherit]",
  fontSize: "[13px]",
  fontWeight: "normal",
  color: "neutral.s85",
  cursor: "pointer",
  textDecoration: "underline",
  textDecorationColor: "[transparent]",
  textUnderlineOffset: "[3px]",
  "[data-subview-animate] &": {
    transition: "[color 160ms ease-out, text-decoration-color 160ms ease-out]",
    "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
  },
  _hover: {
    color: "neutral.s120",
    textDecorationColor: "[currentColor]",
  },
  _focusVisible: {
    outline: "[2px solid {colors.blue.s70}]",
    outlineOffset: "[3px]",
    borderRadius: "[2px]",
  },
});

const parentTitleTextStyle = css({
  minWidth: "0",
  overflow: "hidden",
  textOverflow: "ellipsis",
});

const breadcrumbSeparatorStyle = css({
  display: "flex",
  color: "neutral.s65",
  flexShrink: 0,
});

const breadcrumbCurrentStyle = css({
  display: "flex",
  alignItems: "center",
  flexShrink: 0,
  whiteSpace: "nowrap",
});

const sectionContentStyle = css({
  overflow: "hidden",
  minHeight: "[0]",
  display: "flex",
  flexDirection: "column",
  flex: "[1]",
});

const scrollContainerStyle = css({
  position: "relative",
  flex: "[1]",
  minHeight: "[0]",
  display: "flex",
  flexDirection: "column",
});

const panelContentStyle = cva({
  base: {
    overflowY: "auto",
    scrollbarWidth: "[thin]",
    flex: "[1]",
    minHeight: "[0]",
    display: "flex",
    flexDirection: "column",
  },
  variants: {
    padded: {
      true: {
        // No top padding on the scroll container — it would create a gap above
        // sticky section headers (which would pin below the gap). The first sticky
        // header owns its own top spacing. Bottom padding is fine: it scrolls with
        // the content, so short views keep a clean inset while overflowing views
        // scroll through the section's full height.
        "--subview-content-inline-padding": "[16px]",
        px: "[var(--subview-content-inline-padding)]",
        pb: "3",
        "[data-subview-full-width-code] &": { paddingBottom: "0" },
        "[data-subview-animate] &": {
          transition: "[padding-bottom 240ms cubic-bezier(0.22, 1, 0.36, 1)]",
          "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
        },
      },
      false: {},
    },
  },
  defaultVariants: { padded: true },
});

const SHADOW_HEIGHT = 7;

const scrollShadowStyle = cva({
  base: {
    position: "absolute",
    left: "[0]",
    right: "[0]",
    height: `[${SHADOW_HEIGHT}px]`,
    pointerEvents: "none",
    zIndex: "[1]",
    opacity: "[0]",
    transition: "[opacity 150ms ease]",
  },
  variants: {
    position: {
      top: {
        top: "[0]",
        background: "[linear-gradient(to bottom, #D0D0D0, #FFFFFF10)]",
      },
      bottom: {
        bottom: "[0]",
        background: "[linear-gradient(to top, #D0D0D0, #FFFFFF10)]",
      },
    },
    visible: {
      true: { opacity: "[0.2]" },
    },
  },
});

const resizeHandleStyle = css({
  borderTopWidth: "thin",
  borderTopColor:
    "[var(--petrinaut-panel-divider-color, {colors.neutral.a20})]",
  cursor: "ns-resize",
  backgroundColor: "[transparent]",
  transition: "[background-color 0.15s ease]",
  "&[data-separator=hover]": {
    backgroundColor: "neutral.a40",
  },
  "&[data-separator=active]": {
    backgroundColor: "blue.s60",
    outlineWidth: "[2px]",
    outlineStyle: "solid",
    outlineColor: "blue.s20",
  },
});

const headerRowStyle = cva({
  base: {
    height: "11",
    flexShrink: 0,
    pl: "0.5",
    pr: "2",

    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",

    borderBottomWidth: "thin",
    borderBottomColor: "neutral.a20",
  },
  variants: {
    isCollapsed: {
      true: {
        borderBottomColor: "[transparent]",
      },
    },
  },
});

const mainHeaderRowStyle = css({
  p: "3",
  h: "11",
  flexShrink: 0,

  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",

  borderBottomWidth: "thin",
  borderBottomColor: "neutral.a20",
});

const headerActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flexShrink: 0,
});

const headerActionVisibleStyle = css({
  /** Constrain height so buttons don't grow the header */
  maxHeight: "[44px]",
  display: "flex",
  alignItems: "center",
  flexShrink: 0,
});

const headerActionStyle = css({
  maxHeight: "[44px]",
  display: "flex",
  alignItems: "center",
  flexShrink: 0,
  opacity: "[0]",
  width: "[0]",
  overflow: "hidden",
  transition: "[opacity 150ms ease-out, width 0s 150ms]",
});

const sectionToggleStyle = css({
  display: "flex",
  alignItems: "center",
  fontWeight: "medium",
  fontSize: "sm",
  color: "neutral.s100",
  cursor: "pointer",
  flex: "[1]",
  minWidth: "[0]",
  overflow: "hidden",

  "& [data-toggle-icon]": {
    width: "3.5",
    opacity: "[var(--petrinaut-panel-toggle-opacity, 0)]",
  },
  "&:hover [data-toggle-icon], &:focus-visible [data-toggle-icon]": {
    opacity: "[1]",
  },
});

const sectionToggleLabelStyle = css({
  display: "flex",
  alignItems: "center",
  minWidth: "0",
});

const sectionToggleIconStyle = css({
  flexShrink: 0,
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  overflow: "hidden",
  transition:
    "[width 150ms ease-out, opacity 150ms ease-out, transform 150ms ease-out]",
});

const sectionToggleIconExpandedStyle = css({
  transform: "[rotate(90deg)]",
});

const infoTooltipWrapperStyle = css({
  display: "flex",
  alignItems: "center",
  flexShrink: 0,
  opacity: "[0]",
  transition: "[opacity 150ms ease-out]",
});

const mainHeaderContentStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  pl: "1",
  flex: "[1]",
  minWidth: "[0]",
  overflow: "hidden",
});

const headerIconStyle = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "5",
  color: "neutral.s85",
});

const mainTitleStyle = cva({
  base: {
    fontWeight: "medium",
    fontSize: "sm",
    lineHeight: "[20px]",
    color: "neutral.s100",
    minWidth: "0",
    overflow: "hidden",
    whiteSpace: "nowrap",
  },
  variants: {
    fadeOverflow: {
      true: {
        paddingRight: "3",
        maskImage:
          "[linear-gradient(to right, black calc(100% - 12px), transparent)]",
      },
      false: { textOverflow: "ellipsis" },
    },
  },
  defaultVariants: { fadeOverflow: false },
});

/**
 * Temporarily enables a boolean flag for `durationMs` after each call to
 * `trigger()`. Useful for enabling CSS transitions only during programmatic
 * state changes (e.g. collapse/expand) while keeping them disabled during
 * mount, resize, or drag interactions.
 */
const useTransientTransition = (durationMs = 200) => {
  const [active, setActive] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const trigger = () => {
    setActive(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setActive(false), durationMs);
  };

  return { active, trigger };
};

/**
 * Wraps children in a scrollable container with top/bottom gradient shadows
 * that fade in when content overflows in that direction.
 */
const ScrollableContent: React.FC<{
  children: React.ReactNode;
  /** Apply the standard inline + bottom padding to the scrolled content. */
  padded?: boolean;
}> = ({ children, padded = true }) => {
  const { scrollRef, canScrollUp, canScrollDown, onScroll } =
    useScrollOverflow();
  useAvoidScrollWidthChange(scrollRef);

  return (
    <div className={scrollContainerStyle}>
      <div
        className={scrollShadowStyle({
          position: "top",
          visible: canScrollUp,
        })}
      />
      <div
        ref={scrollRef}
        className={panelContentStyle({ padded })}
        onScroll={onScroll}
      >
        {children}
      </div>
      <div
        className={scrollShadowStyle({
          position: "bottom",
          visible: canScrollDown,
        })}
      />
    </div>
  );
};

interface SubViewHeaderProps {
  id: string;
  title: string;
  tooltip?: string;
  icon?: React.ComponentType<{ size: number }>;
  main?: boolean;
  renderTitle?: () => React.ReactNode;
  isExpanded: boolean;
  onToggle: () => void;
  renderHeaderAction?: () => React.ReactNode;
  alwaysShowHeaderAction?: boolean;
  onExpand?: () => void;
  onRestore?: () => void;
  parentTitle: string;
  parentIcon?: SubView["icon"];
}

export const SubViewHeader: React.FC<SubViewHeaderProps> = ({
  id,
  title,
  tooltip,
  icon: HeaderIcon,
  main = false,
  renderTitle,
  isExpanded,
  onToggle,
  renderHeaderAction,
  alwaysShowHeaderAction,
  onExpand,
  onRestore,
  parentTitle,
  parentIcon: ParentIcon,
}) => (
  <div
    data-subview-header
    className={
      main ? mainHeaderRowStyle : headerRowStyle({ isCollapsed: !isExpanded })
    }
  >
    {onRestore ? (
      <nav
        aria-label="Properties path"
        data-subview-title
        className={breadcrumbStyle}
      >
        <button
          type="button"
          data-restore-subview
          aria-label={`Back to ${parentTitle}`}
          title={parentTitle}
          className={parentTitleStyle}
          onClick={onRestore}
        >
          {ParentIcon && (
            <span aria-hidden="true" className={headerIconStyle}>
              <ParentIcon size={HEADER_ICON_SIZE} />
            </span>
          )}
          <span className={parentTitleTextStyle}>{parentTitle}</span>
        </button>
        {parentTitle !== title && (
          <>
            <span aria-hidden="true" className={breadcrumbSeparatorStyle}>
              <Icon name="chevronRight" size="xxs" />
            </span>
            <span
              aria-current="page"
              title={title}
              className={breadcrumbCurrentStyle}
            >
              {title}
              {tooltip && (
                <span data-info-tooltip className={infoTooltipWrapperStyle}>
                  <HelpTooltip align="center" content={tooltip} />
                </span>
              )}
            </span>
          </>
        )}
      </nav>
    ) : main ? (
      <div data-subview-title className={mainHeaderContentStyle}>
        {HeaderIcon && (
          <span aria-hidden="true" className={headerIconStyle}>
            <HeaderIcon size={HEADER_ICON_SIZE} />
          </span>
        )}
        {renderTitle ? (
          renderTitle()
        ) : (
          <span className={mainTitleStyle()}>{title}</span>
        )}
      </div>
    ) : (
      <div
        data-toggle-subview
        onClick={onToggle}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onToggle();
          }
        }}
        className={sectionToggleStyle}
        aria-expanded={isExpanded}
        aria-controls={`subview-content-${id}`}
      >
        <div
          data-toggle-icon
          className={cx(
            sectionToggleIconStyle,
            isExpanded && sectionToggleIconExpandedStyle,
          )}
        >
          <Icon name="chevronRight" size="xxs" />
        </div>
        <span className={sectionToggleLabelStyle}>
          <span className={mainTitleStyle()}>{title}</span>
          {tooltip && (
            <span data-info-tooltip className={infoTooltipWrapperStyle}>
              <HelpTooltip align="center" content={tooltip} />
            </span>
          )}
        </span>
      </div>
    )}
    {(onExpand ||
      ((isExpanded || alwaysShowHeaderAction) && renderHeaderAction)) && (
      <div className={headerActionsStyle}>
        {onExpand && (
          <Button
            size="sm"
            variant="ghost"
            iconName="expand"
            data-expand-subview
            aria-label={`Expand ${title}`}
            tooltip="Fill panel"
            onClick={onExpand}
          />
        )}
        {(isExpanded || alwaysShowHeaderAction) && renderHeaderAction && (
          <div
            {...(!alwaysShowHeaderAction && { "data-header-action": true })}
            className={
              alwaysShowHeaderAction
                ? headerActionVisibleStyle
                : headerActionStyle
            }
          >
            {renderHeaderAction()}
          </div>
        )}
      </div>
    )}
  </div>
);

interface VerticalSubViewsContainerProps {
  /** Unique name used as a key in UserSettingsContext to persist section state */
  name: string;
  /** Array of subviews to display */
  subViews: SubView[];
  /** Whether sections should be expanded by default */
  defaultExpanded?: boolean;
  /**
   * How sections share the vertical space.
   * - `panels` (default): resizable panels; each expanded section scrolls on its own.
   * - `flow`: one scroll area for the whole container; sections stack at their
   *   natural height and resizable (code) sections keep a fixed height.
   */
  layout?: "panels" | "flow";
}

/**
 * Vertical container that fills available space.
 * Uses react-resizable-panels for drag-to-resize between sections.
 * Each section can be collapsed by clicking its header.
 */
export const VerticalSubViewsContainer: React.FC<
  VerticalSubViewsContainerProps
> = ({ name, subViews, defaultExpanded = true, layout = "panels" }) => {
  const presentation = usePetrinautPresentation();
  const { showAnimations, subViewPanels, updateSubViewSection } =
    use(UserSettingsContext);
  const { containerRef, maximizedId, isRestoring, maximize, restore } =
    useSubViewMaximization(name, subViews, showAnimations);
  const parentSubView = subViews.find((subView) => subView.main);
  const parentTitle = parentSubView?.title ?? "Properties";

  const containerSettings = subViewPanels[name];

  const isSectionCollapsed = (sv: SubView): boolean => {
    const saved = containerSettings?.[sv.id];
    if (saved !== undefined) {
      return saved.collapsed;
    }
    return sv.defaultCollapsed ?? !defaultExpanded;
  };

  const getSavedHeight = (id: string): number | undefined =>
    containerSettings?.[id]?.height;

  // Debounce height saves to avoid writing to context on every drag frame
  const heightTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>(
    {},
  );

  const saveHeight = (id: string, height: number) => {
    clearTimeout(heightTimers.current[id]);
    heightTimers.current[id] = setTimeout(() => {
      updateSubViewSection(name, id, { height });
    }, 300);
  };

  const handleResize = (id: string) => (panelSize: { inPixels: number }) => {
    if (panelSize.inPixels <= HEADER_HEIGHT) {
      return;
    }
    saveHeight(id, panelSize.inPixels);
  };

  const { active: isAnimating, trigger: triggerTransition } =
    useTransientTransition(200);

  const toggleSection = (sv: SubView) => {
    if (showAnimations) {
      triggerTransition();
    }
    updateSubViewSection(name, sv.id, { collapsed: !isSectionCollapsed(sv) });
  };

  const allCollapsed = subViews.every((sv) => {
    const isCollapsible = !sv.main && (sv.collapsible ?? true);
    return isCollapsible && isSectionCollapsed(sv);
  });

  const handleEscape = (event: React.KeyboardEvent) => {
    if (
      maximizedId !== null &&
      event.key === "Escape" &&
      !event.defaultPrevented
    ) {
      event.preventDefault();
      event.stopPropagation();
      restore();
    }
  };

  // The flow layout's root is a plain div, so the Escape-to-restore shortcut
  // is attached natively rather than through a JSX handler.
  const restoreRef = useRef(restore);
  useEffect(() => {
    restoreRef.current = restore;
  });
  useEffect(() => {
    const container = containerRef.current;
    if (layout !== "flow" || maximizedId === null || !container) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        restoreRef.current();
      }
    };
    container.addEventListener("keydown", onKeyDown);
    return () => container.removeEventListener("keydown", onKeyDown);
  }, [containerRef, layout, maximizedId]);

  const sectionState = (subView: SubView) => {
    const fillsContainer = maximizedId === subView.id;
    const isHidden = maximizedId !== null && !fillsContainer;
    const isMain = subView.main ?? false;
    const isCollapsible = !isMain && (subView.collapsible ?? true);
    const isExpanded = !isCollapsible || !isSectionCollapsed(subView);
    return { fillsContainer, isHidden, isMain, isExpanded };
  };

  const sectionAttributes = (
    subView: SubView,
    { fillsContainer, isHidden }: ReturnType<typeof sectionState>,
  ) => ({
    style: isHidden && !isRestoring ? { opacity: 0 } : undefined,
    "data-subview-section": true,
    "data-subview-id": subView.id,
    inert: isHidden,
    "aria-hidden": isHidden || undefined,
    "data-expanded-subview": fillsContainer || undefined,
    "data-subview-full-width-code":
      subView.fullWidthCodeEditor ||
      (fillsContainer && !isRestoring) ||
      undefined,
    "data-subview-animate": showAnimations || undefined,
  });

  const renderHeader = (
    subView: SubView,
    { fillsContainer, isMain, isExpanded }: ReturnType<typeof sectionState>,
  ) =>
    subView.hideHeader && !fillsContainer ? null : (
      <SubViewHeader
        id={subView.id}
        title={subView.title}
        tooltip={subView.tooltip}
        icon={subView.icon}
        main={isMain || fillsContainer}
        renderTitle={subView.renderTitle}
        isExpanded={fillsContainer || isExpanded}
        onToggle={() => toggleSection(subView)}
        renderHeaderAction={
          subView.headerActionMutates && !presentation.showMutationActions
            ? undefined
            : subView.renderHeaderAction
        }
        alwaysShowHeaderAction={subView.alwaysShowHeaderAction}
        parentTitle={parentTitle}
        parentIcon={parentSubView?.icon}
        onRestore={fillsContainer ? restore : undefined}
        onExpand={
          subView.canMaximize && !fillsContainer
            ? () => maximize(subView.id)
            : undefined
        }
      />
    );

  if (layout === "flow") {
    return (
      <div ref={containerRef} className={flowContainerStyle}>
        <ScrollableContent padded={false}>
          {subViews.map((subView, index) => {
            const state = sectionState(subView);
            const { fillsContainer, isExpanded } = state;
            const Component = subView.component;
            // Sections whose content sizes itself to the section (code
            // editors, charts) keep an explicit height; other sections take
            // their natural height.
            const fillsHeight =
              (subView.canMaximize ?? false) ||
              (subView.fullWidthCodeEditor ?? false);
            const resizable = fillsHeight ? subView.resizable : undefined;
            const fillsRemaining = fillsHeight && !resizable;
            const contentHeight = resizable
              ? (getSavedHeight(subView.id) ?? resizable.defaultHeight)
              : undefined;

            return (
              <Fragment key={subView.id}>
                {index > 0 && !fillsContainer && (
                  <div
                    className={flowDividerStyle}
                    style={
                      maximizedId !== null
                        ? { visibility: "hidden" }
                        : undefined
                    }
                  />
                )}
                <div
                  data-panel
                  className={cx(fillsRemaining && flowFillStyle)}
                  style={
                    fillsContainer ? { minHeight: HEADER_HEIGHT } : undefined
                  }
                >
                  <div
                    className={cx(
                      fillsContainer ? sectionWrapperStyle : flowSectionStyle,
                      !fillsContainer && fillsRemaining && flowFillStyle,
                      headerRevealStyle,
                      showAnimations && sectionMotionStyle,
                      fillsContainer && expandedSectionStyle,
                    )}
                    {...sectionAttributes(subView, state)}
                  >
                    {fillsContainer ? (
                      renderHeader(subView, state)
                    ) : (
                      <div
                        className={cx(state.isMain && flowSectionHeaderStyle)}
                      >
                        {renderHeader(subView, state)}
                      </div>
                    )}

                    {fillsContainer ? (
                      <div
                        id={`subview-content-${subView.id}`}
                        className={sectionContentStyle}
                      >
                        <ScrollableContent>
                          <Component />
                        </ScrollableContent>
                      </div>
                    ) : (
                      isExpanded && (
                        <div
                          id={`subview-content-${subView.id}`}
                          className={cx(
                            flowSectionContentStyle,
                            resizable && flowResizableContentStyle,
                            fillsRemaining && flowFillStyle,
                          )}
                          style={
                            resizable
                              ? {
                                  height: contentHeight,
                                  minHeight: resizable.minHeight,
                                  maxHeight: resizable.maxHeight,
                                }
                              : undefined
                          }
                          onPointerUp={
                            resizable
                              ? (event) => {
                                  const height =
                                    event.currentTarget.getBoundingClientRect()
                                      .height;
                                  if (Math.round(height) !== contentHeight) {
                                    saveHeight(subView.id, Math.round(height));
                                  }
                                }
                              : undefined
                          }
                        >
                          <Component />
                        </div>
                      )
                    )}
                  </div>
                </div>
              </Fragment>
            );
          })}
        </ScrollableContent>
      </div>
    );
  }

  return (
    <Group
      elementRef={containerRef}
      orientation="vertical"
      className={cx(containerStyle, isAnimating && panelTransitionStyle)}
      onKeyDown={handleEscape}
    >
      {subViews.map((subView, index) => {
        const state = sectionState(subView);
        const { fillsContainer, isExpanded } = state;
        const Component = subView.component;
        const minSize =
          subView.resizable?.minHeight ?? DEFAULT_MIN_PANEL_HEIGHT;

        return (
          <Fragment key={subView.id}>
            <Panel
              id={subView.id}
              defaultSize={getSavedHeight(subView.id)}
              onResize={handleResize(subView.id)}
              minSize={isExpanded ? minSize : HEADER_HEIGHT}
              maxSize={isExpanded ? undefined : HEADER_HEIGHT}
            >
              <div
                className={cx(
                  sectionWrapperStyle,
                  headerRevealStyle,
                  showAnimations && sectionMotionStyle,
                  fillsContainer && expandedSectionStyle,
                )}
                {...sectionAttributes(subView, state)}
              >
                {renderHeader(subView, state)}

                {(fillsContainer || isExpanded) && (
                  <div
                    id={`subview-content-${subView.id}`}
                    className={sectionContentStyle}
                  >
                    <ScrollableContent>
                      <Component />
                    </ScrollableContent>
                  </div>
                )}
              </div>
            </Panel>

            {index < subViews.length - 1 && (
              <Separator
                className={resizeHandleStyle}
                style={
                  maximizedId !== null ? { visibility: "hidden" } : undefined
                }
                disabled={maximizedId !== null}
              />
            )}
          </Fragment>
        );
      })}

      {/* Spacer absorbs remaining space when panels are collapsed */}
      <Panel minSize={0} maxSize={allCollapsed ? "100%" : 0} />
    </Group>
  );
};
