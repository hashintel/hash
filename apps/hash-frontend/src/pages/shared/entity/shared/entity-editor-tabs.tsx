import { Stack } from "@mui/material";
import { useRouter } from "next/router";
import { useMemo, useState } from "react";

import { TabLink } from "../../../../shared/ui/tab-link";
import { Tabs } from "../../../../shared/ui/tabs";
import { useCustomViews, ViewManager } from "../../custom-views";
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
  const [slideTab, setTab] = useState<EntityEditorTab>();
  const customViews = useCustomViews({
    closedType,
    fromType: isInSlide
      ? fromType
      : typeof router.query.fromType === "string"
        ? router.query.fromType
        : undefined,
  });
  const requested = isInSlide ? slideTab : router.query.tab;
  const tab: EntityEditorTab =
    requested === "history" || requested === "overview"
      ? requested
      : ((requested
          ? customViews.views.find(
              (view) => view.type.metadata.recordId.baseUrl === requested,
            )
          : customViews.defaultView
        )?.type.metadata.recordId.baseUrl ?? defaultTab);

  const contextValue = useMemo(
    () => ({ tab, setTab, customViews }),
    [tab, customViews],
  );

  return (
    <EntityEditorTabContext.Provider value={contextValue}>
      {children}
    </EntityEditorTabContext.Provider>
  );
};

const getTabUrl = (tab: string, entityPath: string) => {
  const url = new URL(entityPath, window.location.href);
  url.searchParams.set("tab", tab);
  return `${url.pathname}${url.search}`;
};

export const EntityEditorTabs = ({
  entityPath,
  isInSlide,
}: {
  entityPath: string;
  isInSlide: boolean;
}) => {
  const { tab, setTab, customViews } = useEntityEditorTab();
  const items: { value: EntityEditorTab; label: string }[] = [
    ...customViews.views.map((view) => ({
      value: view.type.metadata.recordId.baseUrl,
      label:
        ["Overview", "History"].includes(view.name) ||
        customViews.views.some(
          (other) => other !== view && other.name === view.name,
        )
          ? `${view.name} · ${view.type.schema.title}`
          : view.name,
    })),
    { value: "overview", label: "Overview" },
    { value: "history", label: "History" },
  ];
  return (
    <Stack direction="row" alignItems="center" gap={1}>
      <Tabs value={tab} variant="scrollable" sx={{ flex: 1, minWidth: 0 }}>
        {items.map(({ value, label }) => (
          <TabLink
            key={value}
            value={value}
            href={getTabUrl(value, entityPath)}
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
      </Tabs>
      <ViewManager customViews={customViews} selected={tab} />
    </Stack>
  );
};
