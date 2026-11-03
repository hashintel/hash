/**
 * A drawn view laid out for the chat's narrow column: nodes in rows from
 * top to bottom, each one below everything that points at it, so
 * dependencies read downwards. Rows are
 * the longest path from a node with no incoming edge; cycles are cut where
 * the walk first closes them. Within a row, nodes sit near the middle of
 * their parents, one sweep down, and a row wider than the column wraps.
 */

import type { ViewEdge, ViewGraph, ViewNode } from "./protocol";

export interface PlacedNode {
  node: ViewNode;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedEdge {
  edge: ViewEdge;
  /** An SVG path from the source's lower edge to the target's upper edge. */
  path: string;
  /** True when the edge climbs, against the row order: part of a cycle. */
  upward: boolean;
}

export interface ViewLayout {
  width: number;
  height: number;
  nodes: PlacedNode[];
  edges: PlacedEdge[];
}

const nodeHeight = 30;
const rowGap = 44;
const lineGap = 12;
const columnGap = 14;
const margin = 8;
const characterWidth = 7;
const padding = 20;
const maximumLabel = 28;

export const labelOf = (node: ViewNode): string =>
  node.label.length > maximumLabel
    ? `${node.label.slice(0, maximumLabel - 1)}…`
    : node.label;

const widthOf = (node: ViewNode): number =>
  Math.max(56, labelOf(node).length * characterWidth + padding);

/** Each node's row: the longest path to it, over the edges that make no cycle. */
export const rowsOf = (graph: ViewGraph): Map<string, number> => {
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.from !== edge.to) {
      outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
    }
  }
  // Depth-first order, dropping edges that close a cycle.
  const state = new Map<string, "open" | "closed">();
  const order: string[] = [];
  const acyclic = new Map<string, string[]>();
  const visit = (id: string): void => {
    state.set(id, "open");
    for (const next of outgoing.get(id) ?? []) {
      if (state.get(next) === "open") {
        continue;
      }
      acyclic.set(id, [...(acyclic.get(id) ?? []), next]);
      if (!state.has(next)) {
        visit(next);
      }
    }
    state.set(id, "closed");
    order.push(id);
  };
  for (const node of graph.nodes) {
    if (!state.has(node.id)) {
      visit(node.id);
    }
  }
  const rows = new Map(graph.nodes.map((node) => [node.id, 0]));
  for (const id of order.reverse()) {
    for (const next of acyclic.get(id) ?? []) {
      rows.set(next, Math.max(rows.get(next) ?? 0, (rows.get(id) ?? 0) + 1));
    }
  }
  return rows;
};

export const layoutView = (
  graph: ViewGraph,
  { maxWidth = 400 }: { maxWidth?: number } = {},
): ViewLayout => {
  const rows = rowsOf(graph);
  const byRow: ViewNode[][] = [];
  for (const node of graph.nodes) {
    const row = rows.get(node.id) ?? 0;
    byRow[row] = [...(byRow[row] ?? []), node];
  }
  const centres = new Map<string, number>();
  const parentsOf = (id: string): string[] =>
    graph.edges.filter((edge) => edge.to === id).map((edge) => edge.from);
  const placed: PlacedNode[] = [];
  let width = 0;
  // The top of the line being filled; a rank wider than the column wraps
  // onto more lines, closer together than the ranks are.
  let y = margin;
  byRow.forEach((nodes = []) => {
    // Order by where the parents sit, keeping the given order on ties.
    const ordered = nodes
      .map((node, index) => {
        const parents = parentsOf(node.id).flatMap((id) => {
          const centre = centres.get(id);
          return centre === undefined ? [] : [centre];
        });
        const key =
          parents.length === 0
            ? Number.POSITIVE_INFINITY
            : parents.reduce((sum, value) => sum + value, 0) / parents.length;
        return { node, index, key };
      })
      .toSorted((left, right) =>
        left.key === right.key
          ? left.index - right.index
          : left.key - right.key,
      );
    let x = margin;
    for (const { node } of ordered) {
      const nodeWidth = widthOf(node);
      if (x > margin && x + nodeWidth + margin > maxWidth) {
        width = Math.max(width, x - columnGap + margin);
        x = margin;
        y += nodeHeight + lineGap;
      }
      placed.push({ node, x, y, width: nodeWidth, height: nodeHeight });
      centres.set(node.id, x + nodeWidth / 2);
      x += nodeWidth + columnGap;
    }
    width = Math.max(width, x - columnGap + margin);
    y += nodeHeight + rowGap;
  });
  // Centre each line in the widest.
  const lineWidths = new Map<number, number>();
  for (const box of placed) {
    lineWidths.set(
      box.y,
      Math.max(lineWidths.get(box.y) ?? 0, box.x + box.width),
    );
  }
  const nodes = placed.map((box) => ({
    ...box,
    x: box.x + (width - margin - (lineWidths.get(box.y) ?? 0)) / 2,
  }));
  const boxes = new Map(nodes.map((box) => [box.node.id, box]));
  const edges = graph.edges.flatMap((edge): PlacedEdge[] => {
    const from = boxes.get(edge.from);
    const to = boxes.get(edge.to);
    if (from === undefined || to === undefined || from === to) {
      return [];
    }
    const upward = to.y <= from.y;
    const x1 = from.x + from.width / 2;
    const x2 = to.x + to.width / 2;
    const y1 = upward ? from.y : from.y + from.height;
    const y2 = upward ? to.y + to.height : to.y;
    const bend = Math.max(18, Math.abs(y2 - y1) / 2);
    const direction = upward ? -1 : 1;
    return [
      {
        edge,
        upward,
        path: `M${x1} ${y1} C${x1} ${y1 + bend * direction} ${x2} ${y2 - bend * direction} ${x2} ${y2}`,
      },
    ];
  });
  return {
    width: Math.max(width, 120),
    height: placed.length === 0 ? margin * 2 + nodeHeight : y - rowGap + margin,
    nodes,
    edges,
  };
};
