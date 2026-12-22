import { createContext, useContext } from "react";

import { generateLinkParameters } from "../../../shared/generate-link-parameters";

import type { CustomViews } from "../custom-views";
import type { VersionedUrl } from "@blockprotocol/type-system";

export const defaultTab = "definition";

export type EntityTypeTab =
  | "custom"
  | "definition"
  | "entities"
  | "upload"
  | "create";

interface EntityTypeTabContextValue {
  customViews: CustomViews;
  pendingView: boolean;
  active?: CustomViews["defaultView"];
  tab: EntityTypeTab;
  setTab: (tab?: string) => void;
}

export const EntityTypeTabContext =
  createContext<EntityTypeTabContextValue | null>(null);

export const useEntityTypeTab = () => {
  const context = useContext(EntityTypeTabContext);
  if (!context) {
    throw new Error(
      "useEntityTypeTab must be used within an EntityTypeTabProvider",
    );
  }
  return context;
};

export const getTabUrl = (tab: string, entityTypeId: VersionedUrl) => {
  const pathWithoutParams = generateLinkParameters(entityTypeId).href;

  return tab === "custom"
    ? pathWithoutParams
    : `${pathWithoutParams}?tab=${encodeURIComponent(tab)}`;
};
