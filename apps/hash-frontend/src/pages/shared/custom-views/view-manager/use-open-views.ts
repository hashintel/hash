import { useSessionStorage } from "@mantine/hooks";
import { useEffect } from "react";

import type { View } from "../model";

type OpenTabs = { ids: string[]; closedDefault?: string };

// Keep only tab IDs across editor round trips. Names, permissions and the
// default always come from the current page's shared views.
export const useOpenViews = ({
  page,
  views,
  defaultView,
  active,
}: {
  page: string;
  views: View[];
  defaultView?: View;
  active?: View;
}) => {
  const [opened, setOpened] = useSessionStorage<OpenTabs | undefined>({
    key: `hash:open-views:${page}`,
    sync: false,
  });
  const activeId = active?.id;
  const defaultId = defaultView?.id;

  useEffect(() => {
    if (activeId) {
      setOpened((current) => {
        const ids = Array.isArray(current?.ids) ? current.ids : [];
        if (activeId === defaultId) {
          return { ids };
        }
        return {
          closedDefault: current?.closedDefault,
          ids: ids.includes(activeId) ? ids : [...ids, activeId],
        };
      });
    }
  }, [activeId, defaultId, setOpened]);

  const byId = new Map(views.map((view) => [view.id, view]));
  const order = Array.isArray(opened?.ids) ? opened.ids : [];
  const showDefault =
    defaultId &&
    !order.includes(defaultId) &&
    opened?.closedDefault !== defaultId;
  const ids = new Set([
    ...(showDefault ? [defaultId] : []),
    ...order,
    activeId,
  ]);
  const tabs = Array.from(ids).flatMap((id) => (id && byId.get(id)) || []);

  const reorderTabs = (next: View[]) => {
    setOpened({
      ids: next.map((tab) => tab.id),
      closedDefault: opened?.closedDefault,
    });
  };
  const closeTab = (id: string) => {
    const index = tabs.findIndex((tab) => tab.id === id);
    setOpened({
      closedDefault: id === defaultId ? id : opened?.closedDefault,
      ids: tabs.filter((tab) => tab.id !== id).map((tab) => tab.id),
    });
    return tabs[index + 1] ?? tabs[index - 1];
  };
  return { tabs, closeTab, reorderTabs };
};
