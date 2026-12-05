import type { PetrinautNavigationState } from "./navigation";
import type { SDCPN, SelectionItem } from "@hashintel/petrinaut-core";

// An id of a location is read as written: nothing converts it.

/** `requestedId` when an item of `items` has it, or `null`. */
export const resolveNavigatedId = (
  items: readonly { id: string }[] | undefined,
  requestedId: string,
): string | null =>
  items?.some(({ id }) => id === requestedId) ? requestedId : null;

type NavigatedItems = Pick<
  PetrinautNavigationState,
  "simulateResource" | "selection"
>;

/**
 * The location's Simulate resource and selection without what the document
 * lacks. What the document holds keeps its identity: the resource, each
 * item, and the selection whose items it all holds.
 */
export const resolveNavigatedItems = (
  location: NavigatedItems,
  definition: Pick<SDCPN, "scenarios" | "metrics">,
  getItemType: (id: string) => string | null,
): NavigatedItems => {
  const resource = location.simulateResource;
  const selection = location.selection.filter(
    (item: SelectionItem) => getItemType(item.id) === item.type,
  );
  const resourceId =
    resource?.type === "scenario"
      ? resolveNavigatedId(definition.scenarios, resource.id)
      : resource?.type === "metric"
        ? resolveNavigatedId(definition.metrics, resource.id)
        : (resource?.id ?? null);

  return {
    simulateResource: resourceId === null ? null : resource,
    selection:
      selection.length === location.selection.length
        ? location.selection
        : selection,
  };
};
