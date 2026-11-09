/**
 * Pure projections of an SDCPN into the notebook view's data: the flat,
 * document-ordered list of cells and the token-flow graph the explorer draws.
 * The dependency graph itself lives in `views/shared/definition-dependencies`.
 */

import {
  transitionInputPlaceIds,
  transitionOutputPlaceIds,
} from "../shared/definition-dependencies";

import type { ActiveNetDefinition } from "../../../react/state/active-net-context";
import type {
  Color,
  DifferentialEquation,
  Parameter,
  Place,
  SelectionItem,
  Transition,
} from "@hashintel/petrinaut-core";

export type NotebookCell =
  | { kind: "place"; id: string; place: Place }
  | { kind: "transition"; id: string; transition: Transition }
  | { kind: "type"; id: string; color: Color }
  | { kind: "differentialEquation"; id: string; equation: DifferentialEquation }
  | { kind: "parameter"; id: string; parameter: Parameter };

export type NotebookCellKind = NotebookCell["kind"];

/**
 * Cells in document order — the order entities are stored in the net
 * definition.
 */
export function buildNotebookCells(net: ActiveNetDefinition): NotebookCell[] {
  return [
    ...net.places.map((place): NotebookCell => ({
      kind: "place",
      id: place.id,
      place,
    })),
    ...net.transitions.map((transition): NotebookCell => ({
      kind: "transition",
      id: transition.id,
      transition,
    })),
    ...net.types.map((color): NotebookCell => ({
      kind: "type",
      id: color.id,
      color,
    })),
    ...net.differentialEquations.map((equation): NotebookCell => ({
      kind: "differentialEquation",
      id: equation.id,
      equation,
    })),
    ...net.parameters.map((parameter): NotebookCell => ({
      kind: "parameter",
      id: parameter.id,
      parameter,
    })),
  ];
}

export function cellToSelectionItem(cell: NotebookCell): SelectionItem {
  return { type: cell.kind, id: cell.id };
}

export function cellName(cell: NotebookCell): string {
  switch (cell.kind) {
    case "place":
      return cell.place.name || cell.id;
    case "transition":
      return cell.transition.name || cell.id;
    case "type":
      return cell.color.name || cell.id;
    case "differentialEquation":
      return cell.equation.name || cell.id;
    case "parameter":
      return cell.parameter.name || cell.id;
  }
}

/**
 * Case-insensitive fuzzy subsequence match of `query` against `name`
 * (whitespace in the query is ignored). Returns the indices of the matched
 * characters in `name`, or `null` when the query doesn't match.
 */
export function fuzzyMatchName(query: string, name: string): number[] | null {
  const indices: number[] = [];
  let searchFrom = 0;
  // Lowercase one character at a time, on both sides: lowercasing a whole
  // string can change its length (e.g. "İ" → "i̇"), which would split one
  // typed query character into two match steps and leave the returned
  // indices misaligned with the original name.
  for (const char of query) {
    if (char.trim() === "") {
      continue;
    }
    const needle = char.toLowerCase();
    let index = -1;
    for (let at = searchFrom; at < name.length; at += 1) {
      if (
        name
          .slice(at, at + char.length)
          .toLowerCase()
          .startsWith(needle)
      ) {
        index = at;
        break;
      }
    }
    if (index === -1) {
      return null;
    }
    indices.push(index);
    searchFrom = index + 1;
  }
  return indices;
}

// Keyed weakly by the net object: edits produce a new definition object, so
// each cache entry stays valid for as long as its net is reachable. Without
// this, every arc of every rendered summary rescans the place array.
const placeNamesByNet = new WeakMap<ActiveNetDefinition, Map<string, string>>();

export function placeName(net: ActiveNetDefinition, placeId: string): string {
  let names = placeNamesByNet.get(net);
  if (names === undefined) {
    names = new Map(
      net.places.map((place) => [place.id, place.name || place.id]),
    );
    placeNamesByNet.set(net, names);
  }
  return names.get(placeId) ?? placeId;
}

export type NetGraphNodeKind = "place" | "transition";

export type NetGraphNode = {
  id: string;
  name: string;
  kind: NetGraphNodeKind;
};

/** A directed arc between two net nodes, in token-flow direction. */
export type NetGraphEdge = { from: string; to: string };

export type NetGraph = { nodes: NetGraphNode[]; edges: NetGraphEdge[] };

/**
 * The whole net as a directed graph of places and transitions: an input arc
 * becomes place → transition, an output arc transition → place. Arcs to
 * component ports, and arcs naming a place that no longer exists, are
 * skipped. Only places and transitions appear — this graph describes token
 * flow.
 */
export function buildNetGraph(net: ActiveNetDefinition): NetGraph {
  const nodes: NetGraphNode[] = [
    ...net.places.map((place): NetGraphNode => ({
      id: place.id,
      name: place.name || place.id,
      kind: "place",
    })),
    ...net.transitions.map((transition): NetGraphNode => ({
      id: transition.id,
      name: transition.name || transition.id,
      kind: "transition",
    })),
  ];

  const placeIds = new Set(net.places.map(({ id }) => id));
  const edges: NetGraphEdge[] = [];
  const seen = new Set<string>();

  const add = (from: string, to: string) => {
    const key = `${from} ${to}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    edges.push({ from, to });
  };

  for (const transition of net.transitions) {
    for (const placeId of transitionInputPlaceIds(transition)) {
      if (placeIds.has(placeId)) {
        add(placeId, transition.id);
      }
    }
    for (const placeId of transitionOutputPlaceIds(transition)) {
      if (placeIds.has(placeId)) {
        add(transition.id, placeId);
      }
    }
  }

  return { nodes, edges };
}

export {
  arcPlaceId,
  buildConnectionIndex,
  buildDependentCounts,
  buildNodeNeighbourhood,
  noConnections,
  transitionInputPlaceIds,
  transitionOutputPlaceIds,
} from "../shared/definition-dependencies";
export type {
  DefinitionConnections as CellConnections,
  DefinitionRef as NodeRef,
  DependentCount,
  NodeNeighbourhood,
} from "../shared/definition-dependencies";
