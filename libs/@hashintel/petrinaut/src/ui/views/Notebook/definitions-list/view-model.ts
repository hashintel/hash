import {
  buildConnectionIndex,
  buildDependentCounts,
  buildNetGraph,
  buildNotebookCells,
} from "../notebook-model";

import type { ActiveNetDefinition } from "../../../../react/document/active-net-context";
import type {
  CellConnections,
  DependentCount,
  NetGraph,
  NotebookCell,
} from "../notebook-model";

/**
 * What the list derives from the net alone. An update that leaves the net as
 * it is (a selection, a search, a focus move) derives none of it again.
 */
export type NotebookViewModel = {
  /** The cells in the order the net stores them. */
  documentCells: NotebookCell[];
  connectionIndex: Map<string, CellConnections>;
  dependentCounts: Map<string, DependentCount>;
  /** The places and transitions with their arcs, which give the token flow. */
  netGraph: NetGraph;
};

export const buildNotebookViewModel = (
  net: ActiveNetDefinition,
): NotebookViewModel => {
  const connectionIndex = buildConnectionIndex(net);
  return {
    documentCells: buildNotebookCells(net),
    connectionIndex,
    dependentCounts: buildDependentCounts(connectionIndex),
    netGraph: buildNetGraph(net),
  };
};
