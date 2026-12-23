import type { SelectionItem } from "@hashintel/petrinaut-core";

/** The objects on one editor's screen, and the elements that show each. */
export interface ObjectViewRegistry {
  /** Records that `element` shows `item`, until the returned function is called. */
  readonly register: (item: SelectionItem, element: Element) => () => void;
  /** Every mounted element that shows `item`, scrolled out of sight or not. */
  readonly elementsOf: (item: SelectionItem) => readonly Element[];
}

const keyOf = ({ type, id }: SelectionItem) => `${type}:${id}`;

export const createObjectViewRegistry = (): ObjectViewRegistry => {
  const elementsByKey = new Map<string, Set<Element>>();

  return {
    register: (item, element) => {
      const key = keyOf(item);
      const elements = elementsByKey.get(key) ?? new Set();
      elementsByKey.set(key, elements.add(element));

      return () => {
        elements.delete(element);
        if (elements.size === 0 && elementsByKey.get(key) === elements) {
          elementsByKey.delete(key);
        }
      };
    },
    elementsOf: (item) => [...(elementsByKey.get(keyOf(item)) ?? [])],
  };
};
