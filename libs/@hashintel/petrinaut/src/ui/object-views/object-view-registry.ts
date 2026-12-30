import type { SelectionItem } from "@hashintel/petrinaut-core";

/** The objects on one editor's screen, and the elements that show each. */
export interface ObjectViewRegistry {
  /** Records that `element` shows `item`, until the returned function is called. */
  readonly register: (item: SelectionItem, element: Element) => () => void;
  /** Every mounted element that shows `item`, scrolled out of sight or not. */
  readonly elementsOf: (item: SelectionItem) => readonly Element[];
  /**
   * Highlights every element that shows one of `items`, those that mount
   * later included, until the returned function is called. An object stays
   * highlighted until each call that named it has ended.
   */
  readonly highlight: (items: readonly SelectionItem[]) => () => void;
}

const keyOf = ({ type, id }: SelectionItem) => `${type}:${id}`;

export const createObjectViewRegistry = (): ObjectViewRegistry => {
  const elementsByKey = new Map<string, Set<Element>>();
  const highlights = new Set<ReadonlySet<string>>();

  /** Writes the attribute `highlightStyle` draws from. */
  const mark = (key: string, element: Element) =>
    element.toggleAttribute(
      "data-object-highlighted",
      [...highlights].some((keys) => keys.has(key)),
    );
  const markAll = (keys: ReadonlySet<string>) => {
    for (const key of keys) {
      for (const element of elementsByKey.get(key) ?? []) {
        mark(key, element);
      }
    }
  };

  return {
    register: (item, element) => {
      const key = keyOf(item);
      const elements = elementsByKey.get(key) ?? new Set();
      elementsByKey.set(key, elements.add(element));
      mark(key, element);

      return () => {
        element.removeAttribute("data-object-highlighted");
        elements.delete(element);
        if (elements.size === 0 && elementsByKey.get(key) === elements) {
          elementsByKey.delete(key);
        }
      };
    },
    elementsOf: (item) => [...(elementsByKey.get(keyOf(item)) ?? [])],
    highlight: (items) => {
      const keys = new Set(items.map(keyOf));
      highlights.add(keys);
      markAll(keys);

      return () => {
        highlights.delete(keys);
        markAll(keys);
      };
    },
  };
};
