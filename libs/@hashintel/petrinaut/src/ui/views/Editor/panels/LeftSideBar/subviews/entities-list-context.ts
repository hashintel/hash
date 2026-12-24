import { createContext } from "react";

import type { CellOrder } from "../../../../Notebook/notebook-order";

/**
 * What the header of the Entities section sets and the list below it reads.
 * The two are drawn apart, so neither can hold it for the other.
 */
export type EntitiesListState = {
  /** The text the list is filtered by while the search is open. */
  query: string;
  setQuery: (query: string) => void;
  /** The order of the cells while the list shows definitions. */
  cellOrder: CellOrder;
  setCellOrder: (order: CellOrder) => void;
};

export const EntitiesListContext = createContext<EntitiesListState>({
  query: "",
  setQuery: () => {},
  cellOrder: "document",
  setCellOrder: () => {},
});
