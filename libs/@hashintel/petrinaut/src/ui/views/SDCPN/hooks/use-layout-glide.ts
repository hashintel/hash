import { useEffect, useState } from "react";

import { useAnimationsEnabled } from "../../../shared/use-animations-enabled";
import { springRemainder } from "../viewport-animator";

import type { ActiveNetDefinition } from "../../../../react/document/active-net-context";
import type {
  CanvasLayout,
  CanvasNodeOffsets,
  CanvasPoint,
} from "../canvas-scene";

/** How long the nodes take to reach a new arrangement. */
export const glideSeconds = 0.45;

/**
 * The share of its way a node still has to go `seconds` into a glide: the
 * course of the camera, which sets off for the new arrangement at the same
 * time, brought to nothing where the glide ends.
 */
export const glideRemainder = (seconds: number): number => {
  const atEnd = springRemainder(glideSeconds);
  return Math.max(0, (springRemainder(seconds) - atEnd) / (1 - atEnd));
};

const nodesOf = (net: ActiveNetDefinition) => [
  ...net.places,
  ...net.transitions,
  ...net.componentInstances,
];

/**
 * How far from its new place each node of `net` stands as the layout that
 * places the nodes changes from `previous` to `next`. A null layout is the
 * positions the net holds. `underWay` is how far a glide in flight had left
 * each node from its place under `previous`. A node that stands in its new
 * place is left out.
 */
export const glideStarts = (
  net: ActiveNetDefinition,
  previous: CanvasLayout | null,
  next: CanvasLayout | null,
  underWay: CanvasNodeOffsets | null,
): CanvasNodeOffsets => {
  const starts = new Map<string, CanvasPoint>();
  for (const node of nodesOf(net)) {
    const from = previous?.get(node.id) ?? node;
    const to = next?.get(node.id) ?? node;
    const drift = underWay?.get(node.id);
    const x = from.x - to.x + (drift?.x ?? 0);
    const y = from.y - to.y + (drift?.y ?? 0);
    if (x !== 0 || y !== 0) {
      starts.set(node.id, { x, y });
    }
  }
  return starts;
};

const offsetsAt = (
  starts: CanvasNodeOffsets,
  seconds: number,
): CanvasNodeOffsets => {
  const share = glideRemainder(seconds);
  return new Map(
    [...starts].map(([id, start]) => [
      id,
      { x: start.x * share, y: start.y * share },
    ]),
  );
};

/**
 * Moves the nodes to a new arrangement instead of redrawing them there: when
 * the automatic layout is turned on or off, or works out a new layout for a
 * net that changed. Gives how far from its place each node is drawn, frame by
 * frame, and null once they are all in place.
 *
 * The nodes go straight to their places, with no glide, when:
 *
 * - the canvas does not show this net yet (`drawn` is false), or the net is
 *   another one (`netKey` changed);
 * - animations are off, or the viewer asked for reduced motion;
 * - the net has more than `maxNodes` nodes: every node and arc is drawn
 *   again on each frame of a glide.
 *
 * A layout that changes while the nodes are moving sends them on from where
 * they have got to.
 */
export const useLayoutGlide = ({
  net,
  netKey,
  layout,
  drawn,
  maxNodes,
}: {
  net: ActiveNetDefinition;
  /** Names the net, so the layout of another net is not glided to. */
  netKey: string;
  /** The layout that places the nodes, or null for the positions the net holds. */
  layout: CanvasLayout | null;
  /** Whether the canvas shows this net already. */
  drawn: boolean;
  maxNodes: number;
}): CanvasNodeOffsets | null => {
  const animations = useAnimationsEnabled();
  const [shown, setShown] = useState({ netKey, layout });
  const [glide, setGlide] = useState<{ starts: CanvasNodeOffsets } | null>(
    null,
  );
  const [seconds, setSeconds] = useState(0);

  const offsets = glide ? offsetsAt(glide.starts, seconds) : null;

  if (shown.netKey !== netKey || shown.layout !== layout) {
    setShown({ netKey, layout });
    const starts =
      drawn &&
      animations &&
      shown.netKey === netKey &&
      nodesOf(net).length <= maxNodes
        ? glideStarts(net, shown.layout, layout, offsets)
        : null;
    setGlide(starts && starts.size > 0 ? { starts } : null);
    setSeconds(0);
  }

  // The frame clock: one render per frame while a glide is under way.
  useEffect(() => {
    if (!glide) {
      return;
    }
    let frame = 0;
    let startedAt: number | null = null;
    const tick = (time: number) => {
      if (startedAt === null) {
        startedAt = time;
      }
      const elapsed = (time - startedAt) / 1_000;
      if (elapsed >= glideSeconds) {
        setGlide((current) => (current === glide ? null : current));
        return;
      }
      setSeconds(elapsed);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [glide]);

  return offsets;
};
