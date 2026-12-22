import { faPlus } from "@fortawesome/free-solid-svg-icons";
import { Stack } from "@mui/material";
import { useRouter } from "next/router";
import { useMemo, useState } from "react";

import { FontAwesomeIcon } from "@hashintel/design-system";

import { useEntityTypesContextRequired } from "../../../shared/entity-types-context/hooks/use-entity-types-context-required";
import { TabLink } from "../../../shared/ui/tab-link";
import { Tabs } from "../../../shared/ui/tabs";
import { useCustomViews, ViewManager } from "../custom-views";
import { useSlideStack } from "../slide-stack";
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
  const [slideTab, setTab] = useState<EntityTypeTab>();
  const customViews = useCustomViews({ type, readonly });
  const requested = isInSlide ? slideTab : router.query.tab;
  const tab: EntityTypeTab =
    requested === "definition" ||
    requested === "entities" ||
    requested === "upload"
      ? requested
      : customViews.defaultView
        ? "custom"
        : defaultTab;
  const contextValue = useMemo(
    () => ({ tab, setTab, customViews }),
    [tab, customViews],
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
  const { tab, setTab, customViews } = useEntityTypeTab();
  const entityType = useEntityType();
  const { isSpecialEntityTypeLookup } = useEntityTypesContextRequired();
  const isLinkEntityType = isSpecialEntityTypeLookup?.[entityType.$id]?.isLink;

  const { closeSlideStack } = useSlideStack();

  return (
    <Stack direction="row" alignItems="center" gap={2}>
      <Tabs value={tab} sx={{ flex: 1, minWidth: 0 }} variant="scrollable">
        {customViews.defaultView && (
          <TabLink
            value="custom"
            href={getTabUrl("custom", entityType.$id)}
            onClick={
              isInSlide
                ? (event) => {
                    event.preventDefault();
                    setTab("custom");
                  }
                : undefined
            }
            label={customViews.defaultView.name}
            active={tab === "custom"}
          />
        )}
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
      <ViewManager customViews={customViews} selected="type" />
    </Stack>
  );
};
