import type { WebFilterState } from "../../filter-bar";
import type { PropertyFilter } from "./property-filters/property-filter";
import type { VersionedUrl, WebId } from "@blockprotocol/type-system";

export type EntitiesFilterState = {
  web: WebFilterState;
  type: {
    selectedTypeIds: Set<VersionedUrl> | null;
  };
  includeArchived: boolean;
  /**
   * Per-property value filters (e.g. `Age > 13`).
   */
  propertyFilters: PropertyFilter[];
};

export const createDefaultFilterState = (
  internalWebIds: WebId[],
): EntitiesFilterState => ({
  web: {
    selectedInternalWebIds: new Set<WebId>(internalWebIds),
    includeOtherWebs: false,
  },
  type: { selectedTypeIds: null },
  includeArchived: false,
  propertyFilters: [],
});

export type EntityFilterSelection = {
  filterState: EntitiesFilterState;
  pruneAfterScopeChange: boolean;
};

// A URL is a complete selection, even when the recipient's summary has no matching options.
export const updateEntityFilters = (
  previous: EntityFilterSelection,
  update:
    | EntitiesFilterState
    | ((current: EntitiesFilterState) => EntitiesFilterState),
): EntityFilterSelection => {
  if (typeof update !== "function") {
    return { filterState: update, pruneAfterScopeChange: false };
  }
  const { filterState } = previous;
  const next = update(filterState);
  return {
    filterState: next,
    pruneAfterScopeChange:
      previous.pruneAfterScopeChange ||
      next.web !== filterState.web ||
      next.includeArchived !== filterState.includeArchived,
  };
};
