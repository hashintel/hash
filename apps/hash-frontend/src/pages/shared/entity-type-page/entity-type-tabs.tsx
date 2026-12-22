import { faPlus } from "@fortawesome/free-solid-svg-icons";
import { useRouter } from "next/router";
import { useMemo } from "react";

import { FontAwesomeIcon } from "@hashintel/design-system";

import { useEntityTypesContextRequired } from "../../../shared/entity-types-context/hooks/use-entity-types-context-required";
import { TabLink } from "../../../shared/ui/tab-link";
import { Tabs } from "../../../shared/ui/tabs";
import { resolveView, useCustomViews, ViewManager } from "../custom-views";
import { useSlideStack } from "../slide-stack";
import { useSlideTab } from "../slide-stack/context";
import {
  defaultTab,
  EntityTypeTabContext,
  getTabUrl,
  useEntityTypeTab,
} from "./entity-type-tab-context";
import { useEntityType } from "./shared/entity-type-context";

import type { EntityTypeTab } from "./entity-type-tab-context";
import type { EntityTypeWithMetadata } from "@blockprotocol/type-system";
import type { PropsWithChildren } from "react";

export const EntityTypeTabProvider = ({
  children,
  isInSlide,
  type,
  readonly,
}: PropsWithChildren<{
  isInSlide: boolean;
  type?: EntityTypeWithMetadata;
  readonly: boolean;
}>) => {
  const router = useRouter();
  const [slideTab, setTab] = useSlideTab();
  const customViews = useCustomViews({ type, readonly, isInSlide, slideTab });
  const requested = isInSlide ? slideTab : router.query.tab;
  const active = resolveView(
    customViews.views,
    customViews.defaultView,
    requested,
  );
  const builtIn =
    requested === "definition" ||
    requested === "entities" ||
    requested === "upload"
      ? requested
      : undefined;
  const tab: EntityTypeTab = builtIn ?? (active ? "custom" : defaultTab);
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
    <EntityTypeTabContext.Provider value={contextValue}>
      {children}
    </EntityTypeTabContext.Provider>
  );
};

export const EntityTypeTabs = ({
  canCreateEntity,
  isDraft,
  isFile,
  isImage,
  isInSlide,
}: {
  canCreateEntity: boolean;
  isDraft: boolean;
  isFile: boolean;
  isImage: boolean;
  isInSlide: boolean;
}) => {
  const router = useRouter();
  const { tab, setTab, customViews, active } = useEntityTypeTab();
  const entityType = useEntityType();
  const { isSpecialEntityTypeLookup } = useEntityTypesContextRequired();
  const isLinkEntityType = isSpecialEntityTypeLookup?.[entityType.$id]?.isLink;

  const { closeSlideStack } = useSlideStack();

  return (
    <ViewManager
      customViews={customViews}
      active={active}
      kind="type"
      setTab={setTab}
      slidePath={isInSlide ? getTabUrl("custom", entityType.$id) : undefined}
    >
      {(customTab) => (
        <Tabs value={tab} sx={{ flex: 1, minWidth: 0 }} variant="scrollable">
          {customTab}
          <TabLink
            value="definition"
            href={
              isDraft ? router.asPath : getTabUrl("definition", entityType.$id)
            }
            onClick={
              isInSlide
                ? (event) => {
                    event.preventDefault();
                    setTab("definition");
                  }
                : undefined
            }
            label="Definition"
            active={tab === "definition"}
          />
          {isDraft
            ? null
            : /**
               * MUI requires that a component with the value prop is a direct descendant of
               * Tabs, so we need to use an array and not a fragment.
               *
               * @see https://github.com/mui/material-ui/issues/30153
               */
              [
                <TabLink
                  key="entities"
                  value="entities"
                  href={getTabUrl("entities", entityType.$id)}
                  onClick={
                    isInSlide
                      ? (event) => {
                          event.preventDefault();
                          setTab("entities");
                        }
                      : undefined
                  }
                  label="Entities"
                  active={tab === "entities"}
                />,
                isLinkEntityType ? (
                  []
                ) : canCreateEntity ? (
                  <TabLink
                    key={isFile ? "upload" : "create"}
                    value={isFile ? "upload" : "create"}
                    href={
                      isFile
                        ? getTabUrl("upload", entityType.$id)
                        : `/new/entity?entity-type-id=${encodeURIComponent(
                            entityType.$id,
                          )}`
                    }
                    onClick={() => {
                      closeSlideStack();
                    }}
                    label={
                      isFile
                        ? `Add new ${isImage ? "image" : "file"}`
                        : "Create new entity"
                    }
                    sx={(theme) => ({
                      ml: "auto",
                      color: "inherit",
                      fill: theme.palette.blue[70],
                      "&:hover": {
                        color: theme.palette.primary.main,
                        fill: theme.palette.blue[60],
                      },
                      mr: 0,
                    })}
                    icon={
                      <FontAwesomeIcon
                        icon={faPlus}
                        sx={(theme) => ({
                          ...theme.typography.smallTextLabels,
                          fill: "inherit",
                          ml: 1,
                        })}
                      />
                    }
                  />
                ) : null,
              ].flat()}
        </Tabs>
      )}
    </ViewManager>
  );
};
