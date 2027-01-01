import { createContext, type RefCallback, use } from "react";

import type { ObjectViewRegistry } from "./object-view-registry";
import type { SelectionItem } from "@hashintel/petrinaut-core";

/** A registry that keeps nothing, for views that no reader should find. */
export const noObjectViews: ObjectViewRegistry = {
  register: () => () => {},
  elementsOf: () => [],
  highlight: () => () => {},
};

/** The registry of the editor around a component. Outside one, it keeps nothing. */
export const ObjectViewsContext =
  createContext<ObjectViewRegistry>(noObjectViews);

/**
 * The `ref` for the element that shows an object of the net, or that shows
 * none when `item` is null:
 *
 * ```tsx
 * <div ref={useObjectView({ type: "place", id })}>…</div>
 * ```
 *
 * The element is registered while it is mounted and its view is visible.
 */
export const useObjectView = (
  item: SelectionItem | null,
): RefCallback<Element> => {
  // It calls no hook but `use`, which `infer` mode would skip. A new function
  // on each render would make React register the element again each time.
  "use memo";
  const { register } = use(ObjectViewsContext);
  const type = item?.type;
  const id = item?.id;

  return (element) =>
    element && type !== undefined && id !== undefined
      ? register({ type, id }, element)
      : undefined;
};
