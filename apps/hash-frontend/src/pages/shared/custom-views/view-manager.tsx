import { arrayMove } from "@dnd-kit/sortable";
import { Stack } from "@mui/material";
import { useRouter } from "next/router";
import { useRef, useState } from "react";

import {
  Banner,
  Button,
  Icon,
  PortalContainerContext,
  Toast,
  Toaster,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { DsComponentsScope } from "../ds-components-scope";
import { maxViews } from "./collection";
import { viewId } from "./model";
import { heading, hint, row } from "./styles";
import { Reorder } from "./view-dashboard/sortable";
import { EditToolbar } from "./view-manager/edit-toolbar";
import { useOpenViews } from "./view-manager/use-open-views";
import { OpenViewTab, ViewsMenu, ViewTabs } from "./view-manager/view-tabs";
import { viewTabPath } from "./view-route";

import type { CustomViews } from "../custom-views";
import type { ViewGroup } from "./collection";
import type { View, ViewTarget } from "./model";
import type { ItemOrGroup, MenuItem } from "@hashintel/ds-components";
import type { ReactNode } from "react";

export const ViewManager = ({
  customViews,
  active,
  kind,
  page,
  isInSlide,
  tab,
  setTab,
  children,
  endAdornment,
}: {
  customViews: CustomViews;
  active?: View;
  kind: ViewTarget["kind"];
  page: string;
  isInSlide: boolean;
  tab: string | false;
  setTab: (id?: string) => void;
  children: ReactNode;
  endAdornment?: ReactNode;
}) => {
  const router = useRouter();
  const portal = useRef<HTMLDivElement>(null);
  const [templates, setTemplates] = useState<ViewGroup>();
  const [explainView, setExplainView] = useState<string>();
  const [message, setMessage] = useState<string>();
  const { groups, editor, close, cancel } = customViews;
  const { tabs, closeTab, reorderTabs } = useOpenViews({
    page,
    views: customViews.views,
    defaultView: customViews.defaultView,
    active,
  });
  const start = (group: ViewGroup, source?: View, copy = false) =>
    customViews.start(group, source, copy, isInSlide ? page : undefined);
  const select = (id: string) => {
    if (isInSlide) {
      setTab(id);
      return;
    }
    void router.push(viewTabPath(router.asPath, id), undefined, {
      shallow: true,
      scroll: false,
    });
  };
  const create = (group: ViewGroup) => {
    if (group.views.length) {
      setTemplates(group);
    } else {
      start(group);
    }
  };
  const newLabel = (group: ViewGroup) =>
    `New ${group.type.schema.title} ${group.kind === "entity" ? "entity" : "type"} view`;
  const newItem = (group: ViewGroup): MenuItem => ({
    id: `${viewId(group).entityId}-new`,
    text: (
      <span
        className={css({
          display: "inline-flex",
          alignItems: "center",
          gap: "1.5",
          color: "neutral.s100",
          fontWeight: "normal",
          textStyle: "sm",
        })}
      >
        <Icon name="plus" size="xs" />
        {newLabel(group)}
      </span>
    ),
    onClick: () => create(group),
  });
  const menuItems: ItemOrGroup<MenuItem>[] = groups.map((group) => {
    const here = group.kind === kind;
    return {
      id: viewId(group).entityId,
      label:
        kind === "entity"
          ? group.type.schema.title
          : group.type.schema.title +
            (group.kind === "entity" ? " entities" : " type page"),
      items: [
        ...group.views.map((view): MenuItem => ({
          id: view.id,
          text: view.name,
          selected: here && tabs.some((open) => open.id === view.id),
          selectedStyle: "tick",
          suffix: (
            <span
              className={css({
                display: "inline-flex",
                alignItems: "center",
                gap: "2",
              })}
            >
              {view.isDefault && "Default"}
              {group.editable && (
                <Button
                  size="xs"
                  autoFocus="never"
                  iconName="pencil"
                  tone="neutral"
                  variant="ghost"
                  tooltip={`Edit ${view.name}`}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.stopPropagation();
                    }
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    start(group, view);
                  }}
                />
              )}
            </span>
          ),
          onClick: () => {
            if (here) {
              select(view.id);
            } else {
              setExplainView(view.id);
              start(group, view);
            }
          },
        })),
        ...(group.editable && group.views.length < maxViews
          ? [newItem(group)]
          : []),
      ],
    };
  });
  if (customViews.editing || templates) {
    return (
      <DsComponentsScope>
        {editor ? (
          <EditToolbar
            key={editor.current.id}
            editor={editor}
            onCancel={() => {
              setExplainView(undefined);
              cancel();
            }}
            isCurrent={customViews.isCurrent}
            onSaved={(id) => {
              setExplainView(undefined);
              setMessage(id ? "Shared view saved" : "Shared view removed");
              close(editor.group.kind === kind ? (id ?? null) : undefined);
            }}
          />
        ) : customViews.unavailable ? (
          <div className={row}>
            <Banner tone="warning" role="alert">
              <Banner.Description>
                This view is unavailable or you don’t have permission to edit
                it.
              </Banner.Description>
            </Banner>
            <Button size="sm" variant="ghost" tone="neutral" onClick={cancel}>
              Go back
            </Button>
          </div>
        ) : templates ? (
          <div
            className={css({
              display: "flex",
              flexDirection: "column",
              gap: "2",
              pb: "3",
            })}
          >
            <div className={row}>
              <h3 className={heading}>{newLabel(templates)}</h3>
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                onClick={() => setTemplates(undefined)}
              >
                Cancel
              </Button>
            </div>
            <div className={row}>
              <Button
                size="sm"
                iconName="plus"
                variant="subtle"
                tone="brand"
                onClick={() => {
                  start(templates);
                  setTemplates(undefined);
                }}
              >
                Start blank
              </Button>
              <span className={hint}>or use a template</span>
              {templates.views.map((view) => (
                <Button
                  key={view.id}
                  size="sm"
                  tone="neutral"
                  variant="subtle"
                  iconName="copy"
                  onClick={() => {
                    start(templates, view, true);
                    setTemplates(undefined);
                  }}
                >
                  {view.name}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {editor && editor.current.id === explainView && (
          <Toaster>
            <Toast
              position="bottom"
              duration={6500}
              onStatusChange={({ status }) => {
                if (status === "exit") {
                  setExplainView(undefined);
                }
              }}
            >
              <Toast.Title title="Editing a shared entity view" />
              <Toast.Body>
                This view appears on individual {editor.group.type.schema.title}{" "}
                entities. From the type page, you can preview and edit it for
                everyone.
              </Toast.Body>
            </Toast>
          </Toaster>
        )}
      </DsComponentsScope>
    );
  }
  return (
    <PortalContainerContext.Provider value={portal}>
      <Stack direction="row" alignItems="center">
        <Reorder
          items={tabs}
          id={(view) => view.id}
          horizontal
          onChange={reorderTabs}
        >
          <ViewTabs value={active?.id ?? tab}>
            {children}
            {tabs.map((view, index) => (
              <OpenViewTab
                key={view.id}
                value={view.id}
                name={view.name}
                onMove={(offset) => {
                  const dest = index + offset;
                  if (tabs[dest]) {
                    reorderTabs(arrayMove(tabs, index, dest));
                  }
                }}
                onClick={() => select(view.id)}
                onClose={() => {
                  const next = closeTab(view.id);
                  if (active?.id === view.id) {
                    select(
                      next?.id ?? (kind === "type" ? "definition" : "overview"),
                    );
                  }
                }}
              />
            ))}
          </ViewTabs>
        </Reorder>
        {menuItems.length > 0 && (
          <ViewsMenu
            first={tabs.length === 0}
            count={customViews.views.length}
            items={menuItems}
          />
        )}
        {endAdornment}
      </Stack>
      <div className="hash-ds-root" ref={portal}>
        {message && (
          <Toaster>
            <Toast
              position="bottom"
              onStatusChange={({ status }) => {
                if (status === "exit") {
                  setMessage(undefined);
                }
              }}
            >
              <Toast.Title title={message} />
            </Toast>
          </Toaster>
        )}
      </div>
    </PortalContainerContext.Provider>
  );
};
