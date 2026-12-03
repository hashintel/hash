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

/** The ids of scenarios and of metrics that changed in place, old to new. */
export type RenamedResourceIds = Record<
  "scenario" | "metric",
  ReadonlyMap<string, string>
>;

/**
 * The resource when the document holds it. One the document lacks under its
 * id is looked for under the id `renamed` says it changed to, and names that
 * id when found.
 */
const resolveNavigatedResource = (
  resource: NavigatedItems["simulateResource"],
  definition: Pick<SDCPN, "scenarios" | "metrics">,
  renamed: RenamedResourceIds | undefined,
): NavigatedItems["simulateResource"] => {
  // An experiment is not part of the document.
  if (resource === null || resource.type === "experiment") {
    return resource;
  }
  const items =
    resource.type === "scenario" ? definition.scenarios : definition.metrics;
  if (resolveNavigatedId(items, resource.id) !== null) {
    return resource;
  }
  const renamedId = renamed?.[resource.type].get(resource.id);
  return renamedId !== undefined &&
    resolveNavigatedId(items, renamedId) !== null
    ? { ...resource, id: renamedId }
    : null;
};

/**
 * The location's Simulate resource and selection without what the document
 * lacks. What the document holds keeps its identity: the resource, each
 * item, and the selection whose items it all holds.
 *
 * With `renamed`, a scenario or a metric whose id changed in place stays the
 * resource, under its new id.
 */
export const resolveNavigatedItems = (
  location: NavigatedItems,
  definition: Pick<SDCPN, "scenarios" | "metrics">,
  getItemType: (id: string) => string | null,
  renamed?: RenamedResourceIds,
): NavigatedItems => {
  const selection = location.selection.filter(
    (item: SelectionItem) => getItemType(item.id) === item.type,
  );

  return {
    simulateResource: resolveNavigatedResource(
      location.simulateResource,
      definition,
      renamed,
    ),
    selection:
      selection.length === location.selection.length
        ? location.selection
        : selection,
  };
};
