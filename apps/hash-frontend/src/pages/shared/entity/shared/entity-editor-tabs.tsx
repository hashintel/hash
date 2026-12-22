import { useRouter } from "next/router";
import { useMemo } from "react";

import { TabLink } from "../../../../shared/ui/tab-link";
import { Tabs } from "../../../../shared/ui/tabs";
import { resolveView, useCustomViews, ViewManager } from "../../custom-views";
import { viewTabPath } from "../../custom-views/view-route";
import { useSlideTab } from "../../slide-stack/context";
import {
  defaultTab,
  EntityEditorTabContext,
  useEntityEditorTab,
} from "./entity-editor-tab-context";

import type { EntityEditorTab } from "./entity-editor-tab-context";
import type {
  BaseUrl,
  ClosedMultiEntityType,
} from "@blockprotocol/type-system";
import type { PropsWithChildren } from "react";

export const EntityEditorTabProvider = ({
  children,
  isInSlide,
  fromType,
  closedType,
}: PropsWithChildren<{
  isInSlide: boolean;
  fromType?: BaseUrl;
  closedType?: ClosedMultiEntityType;
}>) => {
  const router = useRouter();
  const [slideTab, setTab] = useSlideTab();
  const customViews = useCustomViews({
    isInSlide,
    slideTab,
    closedType,
    fromType: isInSlide
      ? fromType
      : typeof router.query.fromType === "string"
        ? router.query.fromType
        : undefined,
  });
  const requested = isInSlide ? slideTab : router.query.tab;
  const active = resolveView(
    customViews.views,
    customViews.defaultView,
    requested,
  );
  const builtIn =
    requested === "overview" || requested === "history" ? requested : undefined;
  const tab: EntityEditorTab = builtIn ?? (active ? "custom" : defaultTab);
  const contextValue = useMemo(
    () => ({
      tab,
      setTab,
      customViews,
      active,
      pendingView: !builtIn && customViews.loading,
    }),
    [tab, customViews, active, builtIn, setTab],
  );

  return (
    <EntityEditorTabContext.Provider value={contextValue}>
      {children}
    </EntityEditorTabContext.Provider>
  );
};

export const EntityEditorTabs = ({
  entityPath,
  isInSlide,
}: {
  entityPath: string;
  isInSlide: boolean;
}) => {
  const { tab, setTab, customViews, active } = useEntityEditorTab();
  const items: { value: EntityEditorTab; label: string }[] = [
    { value: "overview", label: "Definition" },
    { value: "history", label: "History" },
  ];
  return (
    <ViewManager
      customViews={customViews}
      active={active}
      kind="entity"
      setTab={setTab}
      page={entityPath}
      isInSlide={isInSlide}
    >
      {(customTabs) => (
        <Tabs
          value={active?.id ?? tab}
          variant="scrollable"
          sx={{ flex: 1, minWidth: 0 }}
        >
          {items.map(({ value, label }) => (
            <TabLink
              key={value}
              value={value}
              href={viewTabPath(entityPath, value)}
              onClick={
                isInSlide
                  ? (event) => {
                      event.preventDefault();
                      setTab(value);
                    }
                  : undefined
              }
              label={label}
              active={tab === value}
            />
          ))}
          {customTabs}
        </Tabs>
      )}
    </ViewManager>
  );
};
