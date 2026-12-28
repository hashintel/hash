import { useLocalStorage } from "@mantine/hooks";
import { useMemo, useState } from "react";

import {
  SidebarContext,
  sidebarMaxWidth,
  sidebarMinWidth,
} from "./sidebar-context";

import type { FunctionComponent, ReactNode } from "react";

const defaultSidebar = { open: true, width: sidebarMaxWidth };

export const SidebarContextProvider: FunctionComponent<{
  children?: ReactNode;
}> = ({ children }) => {
  const [saved, save] = useLocalStorage<typeof defaultSidebar | null>({
    key: "hash-sidebar",
    defaultValue: defaultSidebar,
  });
  const [temporaryOpen, setTemporaryOpen] = useState<boolean>();
  const [dragWidth, previewWidth] = useState<number>();

  const value = useMemo(() => {
    const savedWidth =
      saved && Number.isFinite(saved.width)
        ? Math.min(sidebarMaxWidth, Math.max(sidebarMinWidth, saved.width))
        : sidebarMaxWidth;
    const savedOpen = saved?.open !== false;

    const setSidebar = (open: boolean, width = savedWidth) => {
      previewWidth(undefined);
      if (temporaryOpen !== undefined) {
        setTemporaryOpen(open);
      }
      save({ open: temporaryOpen === undefined ? open : savedOpen, width });
    };

    const sidebarOpen =
      dragWidth === undefined
        ? (temporaryOpen ?? savedOpen)
        : dragWidth >= sidebarMinWidth;

    return {
      sidebarOpen,
      sidebarWidth:
        sidebarOpen && dragWidth !== undefined
          ? Math.min(dragWidth, sidebarMaxWidth)
          : savedWidth,
      resizing: dragWidth !== undefined,
      openSidebar: () => setSidebar(true),
      closeSidebar: () => setSidebar(false),
      setTemporaryOpen,
      previewWidth,
      resizeSidebar: (width: number) => {
        if (width < sidebarMinWidth) {
          setSidebar(false);
        } else {
          setSidebar(true, Math.min(width, sidebarMaxWidth));
        }
      },
    };
  }, [dragWidth, saved, save, temporaryOpen]);

  return (
    <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>
  );
};
