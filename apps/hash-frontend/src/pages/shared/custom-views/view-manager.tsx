import { Tab, Typography } from "@mui/material";
import { useRouter } from "next/router";
import { useRef, useState } from "react";

import {
  Banner,
  Button,
  Chip,
  Icon,
  Menu,
  PortalContainerContext,
  Toast,
  Toaster,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { DsComponentsScope } from "../ds-components-scope";
import { maxViews } from "./collection";
import { viewId } from "./model";
import { heading, hint, row } from "./styles";
import { EditToolbar } from "./view-manager/edit-toolbar";
import { viewTabPath } from "./view-route";

import type { CustomViews } from "../custom-views";
import type { ViewGroup } from "./collection";
import type { View, ViewTarget } from "./model";
import type { ItemOrGroup, MenuItem } from "@hashintel/ds-components";
import type { TabProps } from "@mui/material";
import type { ReactNode } from "react";

// Forward the host tab strip’s selection and keyboard props to its usual blue tab.
const ViewTab = ({
  items,
  name,
  count,
  ...props
}: TabProps & {
  items: ItemOrGroup<MenuItem>[];
  name?: string;
  count: number;
}) => (
  <Menu
    items={items}
    trigger={
      <Tab
        {...props}
        sx={(theme) => ({
          ml: 1,
          overflow: "visible",
          "&::before": {
            content: '""',
            position: "absolute",
            left: theme.spacing(-2),
            top: "50%",
            transform: "translateY(-50%)",
            width: "1px",
            height: 18,
            backgroundColor: theme.palette.gray[30],
            pointerEvents: "none",
          },
        })}
        label={
          <Typography
            variant="smallTextLabels"
            fontWeight={500}
            noWrap
            sx={{ maxWidth: 220 }}
          >
            {name ?? "Views"}
          </Typography>
        }
        iconPosition="end"
        icon={
          <span
            className="hash-ds-root"
            style={{
              background: "transparent",
              color: "inherit",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {(!name || count > 1) && (
              <Chip
                size="xs"
                variant="soft"
                shape="round"
                color={name ? "blue" : "grey"}
                aria-label={
                  name
                    ? `${count - 1} other ${count === 2 ? "view" : "views"}`
                    : `${count} ${count === 1 ? "view" : "views"}`
                }
              >
                {name ? `+${count - 1}` : count}
              </Chip>
            )}
            <Icon name="chevronDown" size="xs" />
          </span>
        }
      />
    }
  />
);

export const ViewManager = ({
  customViews,
  active,
  kind,
  slidePath,
  setTab,
  children,
}: {
  customViews: CustomViews;
  active?: View;
  kind: ViewTarget["kind"];
  slidePath?: string;
  setTab: (id?: string) => void;
  children: (tab: ReactNode) => ReactNode;
}) => {
  const router = useRouter();
  const portal = useRef<HTMLDivElement>(null);
  const [templates, setTemplates] = useState<ViewGroup>();
  const [explainView, setExplainView] = useState<string>();
  const [message, setMessage] = useState<string>();
  const { groups, editor, close, cancel } = customViews;
  const hasViews = groups.some((group) => group.views.length);
  const editable = groups.filter((group) => group.editable);
  const start = (group: ViewGroup, source?: View, copy = false) =>
    customViews.start(group, source, copy, slidePath);
  const select = (id: string) => {
    if (slidePath) {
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
          selected: active?.id === view.id,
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
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {children(
          hasViews ? (
            <ViewTab
              value="custom"
              name={active?.name}
              count={customViews.views.length}
              items={menuItems}
            />
          ) : null,
        )}
        {editable.length > 0 && !hasViews && (
          <DsComponentsScope>
            <Menu
              items={editable.map(newItem)}
              trigger={
                <Button
                  iconName="plus"
                  size="sm"
                  tone="neutral"
                  variant="subtle"
                >
                  New view
                </Button>
              }
            />
          </DsComponentsScope>
        )}
      </div>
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
