import type { CanvasLinkEnds } from "../../../../../canvas-scene";

/**
 * Whether a line already runs from one node to another, among `links`. Node
 * pairs only, ports aside: an arc into a component port and one out of the
 * same component are a pair at the transition they share.
 *
 * Two arcs that run both ways between two nodes are routed as a pair, so
 * that they do not lie on each other.
 */
export const joinedPairs = (
  links: readonly Pick<CanvasLinkEnds, "sourceId" | "targetId">[],
): ((sourceId: string, targetId: string) => boolean) => {
  const targetsBySource = new Map<string, Set<string>>();
  for (const { sourceId, targetId } of links) {
    const targets = targetsBySource.get(sourceId);
    if (targets) {
      targets.add(targetId);
    } else {
      targetsBySource.set(sourceId, new Set([targetId]));
    }
  }
  return (sourceId, targetId) =>
    targetsBySource.get(sourceId)?.has(targetId) ?? false;
};
