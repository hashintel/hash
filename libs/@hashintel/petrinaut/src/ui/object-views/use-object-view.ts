import { createContext, type RefCallback, use } from "react";

import type { ObjectViewRegistry } from "./object-view-registry";
import type { SelectionItem } from "@hashintel/petrinaut-core";

/** The registry of the editor around a component. Outside one, it keeps nothing. */
export const ObjectViewsContext = createContext<ObjectViewRegistry>({
  register: () => () => {},
  elementsOf: () => [],
  highlight: () => () => {},
});

/**
 * The `ref` for the element that shows an object of the net:
 *
 * ```tsx
 * <div ref={useObjectView({ type: "place", id })}>…</div>
 * ```
 *
 * The element is registered while it is mounted and its view is visible.
 */
export const useObjectView = ({
  type,
  id,
}: SelectionItem): RefCallback<Element> => {
  const { register } = use(ObjectViewsContext);

  return (element) => (element ? register({ type, id }, element) : undefined);
};
