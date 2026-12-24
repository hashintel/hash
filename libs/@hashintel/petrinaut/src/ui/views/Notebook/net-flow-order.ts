/**
 * The order tokens flow through a net, computed from its arcs alone: where a
 * node sits on the canvas plays no part.
 */

import type { NetGraph, NetGraphEdge } from "./notebook-model";

const edgeKey = (edge: NetGraphEdge) => `${edge.from} ${edge.to}`;

const groupTargets = (edges: NetGraphEdge[]): Map<string, string[]> => {
  const byFrom = new Map<string, string[]>();
  for (const edge of edges) {
    const existing = byFrom.get(edge.from);
    if (existing === undefined) {
      byFrom.set(edge.from, [edge.to]);
    } else {
      existing.push(edge.to);
    }
  }
  return byFrom;
};

/**
 * The edges that close a cycle, found by an iterative depth-first search.
 * Without them the graph has no cycle.
 */
const findBackEdges = (graph: NetGraph): Set<string> => {
  const targetsByNode = groupTargets(graph.edges);
  const backEdges = new Set<string>();
  /** 0 = unvisited, 1 = on the current path, 2 = finished. */
  const state = new Map<string, 0 | 1 | 2>();

  for (const root of graph.nodes) {
    if ((state.get(root.id) ?? 0) !== 0) {
      continue;
    }
    state.set(root.id, 1);
    const stack: { id: string; nextTarget: number }[] = [
      { id: root.id, nextTarget: 0 },
    ];

    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      const targets = targetsByNode.get(frame.id) ?? [];

      if (frame.nextTarget >= targets.length) {
        state.set(frame.id, 2);
        stack.pop();
        continue;
      }

      const target = targets[frame.nextTarget]!;
      frame.nextTarget += 1;
      const targetState = state.get(target) ?? 0;

      if (targetState === 1) {
        backEdges.add(edgeKey({ from: frame.id, to: target }));
      } else if (targetState === 0) {
        state.set(target, 1);
        stack.push({ id: target, nextTarget: 0 });
      }
    }
  }

  return backEdges;
};

/**
 * The ids of the places and transitions of `graph`, each after everything
 * that feeds it: sorted by the length of the longest path that leads to a
 * node, and in the order of the graph among nodes at the same depth. An arc
 * that closes a cycle is left out, so a loop reads from where it is entered.
 */
export const netFlowOrder = (graph: NetGraph): string[] => {
  const backEdges = findBackEdges(graph);
  const forwardEdges = graph.edges.filter(
    (edge) => !backEdges.has(edgeKey(edge)),
  );
  const targetsByNode = groupTargets(forwardEdges);

  const depth = new Map<string, number>(graph.nodes.map(({ id }) => [id, 0]));
  const waitingOn = new Map<string, number>(
    graph.nodes.map(({ id }) => [id, 0]),
  );
  for (const edge of forwardEdges) {
    waitingOn.set(edge.to, (waitingOn.get(edge.to) ?? 0) + 1);
  }

  const queue = graph.nodes
    .filter(({ id }) => waitingOn.get(id) === 0)
    .map(({ id }) => id);
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]!;
    for (const target of targetsByNode.get(id) ?? []) {
      depth.set(
        target,
        Math.max(depth.get(target) ?? 0, (depth.get(id) ?? 0) + 1),
      );
      const remaining = (waitingOn.get(target) ?? 0) - 1;
      waitingOn.set(target, remaining);
      if (remaining === 0) {
        queue.push(target);
      }
    }
  }

  return graph.nodes
    .map(({ id }) => id)
    .toSorted(
      (left, right) => (depth.get(left) ?? 0) - (depth.get(right) ?? 0),
    );
};
