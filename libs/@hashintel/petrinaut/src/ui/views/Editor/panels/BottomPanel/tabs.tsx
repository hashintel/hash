import { useRef } from "react";

import { HelpTooltip, Tabs, type TabItem } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import { useKeptScroll } from "../../../../shared/use-kept-state";

import type { SubView } from "../../../../sub-view/types";

const tabsStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "[1]",
  minHeight: "0",
});

/**
 * The header is a size container (its width is imposed by the panel, so
 * inline-size containment is safe): descendants use
 * `@container bottom-panel-header (…)` to adapt to the panel width rather
 * than the viewport. The actions give up slack before the tabs scroll.
 *
 * The tabs alone set the header's height, so it is the same on every tab:
 * the actions' negative margin lets a taller control reach into the header's
 * padding instead of growing it.
 */
const headerStyle = css({
  "--header-padding": "6px",
  alignItems: "center",
  gap: "2",
  padding: "[var(--header-padding)]",
  flexShrink: "0",
  containerType: "inline-size",
  containerName: "bottom-panel-header",
  "& > :not([data-scope='tabs'])": {
    flexShrink: "[10]",
    paddingBottom: "0",
    marginBlock: "[calc(var(--header-padding) * -1)]",
  },
});

const tabStyle = css({
  textTransform: "uppercase",
  "&&": { paddingX: "[10px]", paddingY: "1" },
});

const panelStyle = cva({
  base: {
    textStyle: "xs",
    flex: "[1]",
    overflowY: "auto",
    _focusVisible: {
      outline: "[2px solid {colors.blue.s70}]",
      outlineOffset: "[-2px]",
    },
  },
  variants: {
    padded: {
      true: { "&&": { padding: "[16px]" } },
      false: { "&&": { padding: "0" } },
    },
  },
  defaultVariants: { padded: true },
});

type BottomPanelTabView = Pick<SubView, "id" | "title" | "tooltip">;

/** The active tab's panel: the tabpanel itself scrolls, keeping its offset while unmounted. */
const TabPanel = ({
  tabId,
  padded,
  children,
}: {
  tabId: string;
  padded: boolean;
  children: React.ReactNode;
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  useKeptScroll(scrollRef, "scroll:tab-panel");

  return (
    <Tabs.TabContent
      className={panelStyle({ padded })}
      items={[{ id: tabId, ref: scrollRef, children }]}
    />
  );
};

/** The bottom panel's tab bar, its header actions, and the active tab's content. */
export const BottomPanelTabs = ({
  tabs,
  activeTabId,
  onTabChange,
  actions,
  padded = true,
  children,
}: {
  tabs: BottomPanelTabView[];
  activeTabId: string;
  onTabChange: (tabId: string) => void;
  actions: React.ReactNode;
  padded?: boolean;
  children: React.ReactNode;
}) => {
  const items: TabItem[] = tabs.map((tab) => ({
    id: tab.id,
    className: tabStyle,
    "aria-label": tab.title,
    children: (
      <>
        {tab.title}
        {tab.tooltip && <HelpTooltip content={tab.tooltip} />}
      </>
    ),
  }));

  return (
    <Tabs
      value={activeTabId}
      onChange={onTabChange}
      variant="pill"
      size="xs"
      className={tabsStyle}
    >
      <Tabs.TabList className={headerStyle} items={items} actions={actions} />
      <TabPanel key={activeTabId} tabId={activeTabId} padded={padded}>
        {children}
      </TabPanel>
    </Tabs>
  );
};
