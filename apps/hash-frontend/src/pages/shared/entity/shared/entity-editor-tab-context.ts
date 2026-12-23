import { createContext, useContext } from "react";

import type { CustomViews } from "../../custom-views";

export type EntityEditorTab = "overview" | "history" | "custom";

export const defaultTab: EntityEditorTab = "overview";

interface EntityEditorTabContextValue {
  customViews: CustomViews;
  pendingView: boolean;
  active?: CustomViews["defaultView"];
  tab: EntityEditorTab;
  setTab: (tab?: string) => void;
}

export const EntityEditorTabContext =
  createContext<EntityEditorTabContextValue | null>(null);

export const useEntityEditorTab = () => {
  const context = useContext(EntityEditorTabContext);
  if (!context) {
    throw new Error(
      "useEntityEditorTab must be used within an EntityEditorTabProvider",
    );
  }
  return context;
};
