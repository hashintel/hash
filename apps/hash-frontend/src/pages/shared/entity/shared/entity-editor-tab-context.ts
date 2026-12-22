import { createContext, useContext } from "react";

import type { CustomViews } from "../../custom-views";
import type { BaseUrl } from "@blockprotocol/type-system";

export type EntityEditorTab = "overview" | "history" | BaseUrl;

export const defaultTab: EntityEditorTab = "overview";

interface EntityEditorTabContextValue {
  customViews: CustomViews;
  tab: EntityEditorTab;
  setTab: (tab: EntityEditorTab) => void;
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
