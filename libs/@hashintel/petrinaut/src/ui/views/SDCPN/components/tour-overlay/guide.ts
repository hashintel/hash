import { outlinePath } from "./guide/outline";

import type { RunningTour } from "../../../../tour/tour-player";
import type { CanvasPoint } from "../../canvas-scene";
import type { Rect } from "@hashintel/petrinaut-core";

/** From the edge of an object to the dot beside it, in pixels. */
const landing = 12;

export const centerOf = ({ x, y, width, height }: Rect): CanvasPoint => ({
  x: x + width / 2,
  y: y + height / 2,
});

const isIn = ({ x, y, width, height }: Rect, point: CanvasPoint): boolean =>
  point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height;

/**
 * The point beside `box`, on its side that faces the card. A card with no room
 * beside the box can lie over that side, and the point is then on the other.
 */
const besideOf = (box: Rect, card: Rect): CanvasPoint => {
  const center = centerOf(box);
  const to = centerOf(card);
  const [dx, dy] =
    to.x === center.x && to.y === center.y
      ? [0, 1]
      : [to.x - center.x, to.y - center.y];
  const share = Math.min(
    (box.width / 2 + landing) / Math.abs(dx),
    (box.height / 2 + landing) / Math.abs(dy),
  );
  const facing = { x: center.x + dx * share, y: center.y + dy * share };

  return isIn(card, facing)
    ? { x: center.x - dx * share, y: center.y - dy * share }
    : facing;
};

/** The time a flight takes, in milliseconds: longer when further, within limits. */
const flightTime = (from: CanvasPoint, to: CanvasPoint) =>
  Math.min(620, 240 + Math.hypot(to.x - from.x, to.y - from.y) * 0.6);

const easeInOut = (t: number) =>
  t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;

const between = (from: CanvasPoint, to: CanvasPoint, share: number) => ({
  x: from.x + (to.x - from.x) * share,
  y: from.y + (to.y - from.y) * share,
});

/**
 * Draws the gesture of a step, one frame per call: the dot flies from the card,
 * or from where the last step left it, to the objects, and stays with them.
 */
export const createGuide = ({
  dot,
  line,
}: {
  dot: HTMLElement;
  line: SVGPathElement;
}) => {
  let drawn: RunningTour | null = null;
  let at: CanvasPoint | null = null;
  /** The leg the dot is on. Once it has landed it stays with its goal. */
  let flight: { from: CanvasPoint; start: number; landed: boolean } | null =
    null;
  /** How many objects the dot of a `trace` has passed over. */
  let passed = 0;

  return ({
    shown,
    boxes,
    card,
    animated,
    now,
  }: {
    shown: RunningTour;
    /** The boxes of the step's objects, in the order of its `items`. */
    boxes: readonly Rect[];
    card: Rect;
    animated: boolean;
    now: number;
  }) => {
    // By tour and index, not by step: a tour that starts again is a new tour
    // with the same steps, and one step can stand at two places in a tour.
    if (shown.tour !== drawn?.tour || shown.index !== drawn.index) {
      drawn = shown;
      flight = null;
      passed = 0;
    }
    const { step } = shown;
    const surrounds = step.gesture === "surround";
    const traces = step.gesture === "trace";
    line.setAttribute("d", surrounds ? outlinePath(boxes) : "");

    const target = traces ? boxes.at(-1) : boxes[0];
    dot.toggleAttribute("data-shown", target !== undefined && !surrounds);
    if (!target || surrounds) {
      at = null;
      return;
    }

    const next =
      traces && animated && passed < boxes.length ? boxes[passed] : undefined;
    const goal = next ? centerOf(next) : besideOf(target, card);
    flight ??= { from: at ?? centerOf(card), start: now, landed: false };
    // Not by time alone: a goal that moves away makes for a longer flight.
    const time =
      animated && !flight.landed
        ? Math.min(1, (now - flight.start) / flightTime(flight.from, goal))
        : 1;
    flight.landed = time === 1;
    at = between(flight.from, goal, easeInOut(time));
    dot.style.setProperty("transform", `translate(${at.x}px, ${at.y}px)`);
    if (time === 1 && next) {
      passed += 1;
      flight = { from: goal, start: now, landed: false };
    }
  };
};
