import { useSessionStorage } from "@mantine/hooks";
import { useEffect } from "react";

import type { View } from "../model";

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
  const [opened, setOpened] = useSessionStorage<string[] | undefined>({
    key: `hash:open-views:${page}`,
    sync: false,
  });
  const extraId = active?.id !== defaultView?.id ? active?.id : undefined;
  useEffect(() => {
    if (extraId) {
      setOpened((ids) =>
        Array.isArray(ids)
          ? ids.includes(extraId)
            ? ids
            : [...ids, extraId]
          : [extraId],
      );
    }
  }, [extraId, setOpened]);

  const byId = new Map(views.map((view) => [view.id, view]));
  const ids = new Set([
    defaultView?.id,
    ...(Array.isArray(opened) ? opened : []),
    extraId,
  ]);
  const tabs = Array.from(ids).flatMap((id) => (id && byId.get(id)) || []);

  const closeTab = (id: string) => {
    const index = tabs.findIndex((tab) => tab.id === id);
    setOpened(
      tabs
        .filter((tab) => tab.id !== id && tab !== defaultView)
        .map((tab) => tab.id),
    );
    return tabs[index + 1] ?? tabs[index - 1];
  };
  return { tabs, closeTab };
};
