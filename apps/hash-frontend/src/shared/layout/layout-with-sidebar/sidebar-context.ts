import { createContext, useContext } from "react";

export const sidebarMinWidth = 180;
export const sidebarMaxWidth = 260;
export const collapsedSidebarWidth = 42;

type SidebarContextState = {
  sidebarOpen: boolean;
  sidebarWidth: number;
  resizing: boolean;
  openSidebar: () => void;
  closeSidebar: () => void;
  setTemporaryOpen: (open: boolean | undefined) => void;
  previewWidth: (width: number | undefined) => void;
  resizeSidebar: (width: number) => void;
};

export const SidebarContext = createContext<SidebarContextState>({
  sidebarOpen: true,
  sidebarWidth: sidebarMaxWidth,
  resizing: false,
  openSidebar: () => {},
  closeSidebar: () => {},
  setTemporaryOpen: () => {},
  previewWidth: () => {},
  resizeSidebar: () => {},
});

export const useSidebarContext = () => useContext(SidebarContext);
