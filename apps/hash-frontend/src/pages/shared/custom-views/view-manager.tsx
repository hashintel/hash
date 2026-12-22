import { Tab, Typography } from "@mui/material";
import { useRouter } from "next/router";
import { useRef, useState } from "react";

import {
  Banner,
  Button,
  Icon,
  Menu,
  PortalContainerContext,
  Toast,
  Toaster,
} from "@hashintel/ds-components";

import { DsComponentsScope } from "../ds-components-scope";
import { viewId } from "./model";
import { row } from "./styles";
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

  ...props
}: TabProps & {
  items: ItemOrGroup<MenuItem>[];
  name?: string;
}) => (
  <Menu
    items={items}
    trigger={
      <Tab
        {...props}
        label={
          <Typography
            variant="smallTextLabels"
            fontWeight={500}
            noWrap
            sx={{ maxWidth: 220 }}
          >
            {name ?? "Custom views"}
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
  const [message, setMessage] = useState<string>();
  const { groups, editor, close } = customViews;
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
  const newLabel = (group: ViewGroup) =>
    `New ${group.type.schema.title} ${group.kind === "entity" ? "entity" : "type"} view`;
  const newItem = (group: ViewGroup): MenuItem => ({
    id: `${viewId(group).entityId}-new`,
    icon: "plus",
    text: newLabel(group),
    onClick: () => start(group),
  });
  const menuItems: ItemOrGroup<MenuItem>[] = groups.map((group) => {
    const here = group.kind === kind;
    return {
      id: viewId(group).entityId,
      label:
        group.type.schema.title +
        (group.kind === "entity" ? " entities" : " type page"),
      items: [
        ...group.views.map((view): MenuItem => ({
          id: view.id,
          text: view.name,
          selected: active?.id === view.id,
          selectedStyle: "tick",
          icon: here ? undefined : "pencil",
          suffix: view.isDefault ? "Default" : undefined,
          onClick: () => {
            if (here) {
              select(view.id);
            } else {
              start(group, view);
            }
          },
        })),
        ...(group.editable ? [newItem(group)] : []),
      ],
    };
  });
  if (customViews.editing) {
    return (
      <DsComponentsScope>
        {editor ? (
          <EditToolbar
            key={editor.current.id}
            editor={editor}
            onCancel={() => {
              close();
            }}
            isCurrent={customViews.isCurrent}
            onSaved={(id) => {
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
            <Button
              size="sm"
              variant="ghost"
              tone="neutral"
              onClick={() => close()}
            >
              Go back
            </Button>
          </div>
        ) : null}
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

              items={menuItems}
            />
          ) : null,
        )}
        {active &&
          groups.some(
            (group) => group.editable && group.views.includes(active),
          ) && (
            <DsComponentsScope>
              <Button
                size="sm"
                variant="subtle"
                tone="neutral"
                iconName="pencil"
                onClick={() =>
                  start(
                    groups.find((group) => group.views.includes(active))!,
                    active,
                  )
                }
              >
                Edit view
              </Button>
            </DsComponentsScope>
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
