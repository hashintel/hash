import type { CanvasPoint } from "../../../canvas-scene";
import type { Rect } from "@hashintel/petrinaut-core";

/** Between the boxes and the line around them, in pixels. */
const room = 14;
const cornerRadius = 28;

const cornersOf = ({ x, y, width, height }: Rect): CanvasPoint[] => {
  const [left, top] = [x - room, y - room];
  const [right, bottom] = [x + width + room, y + height + room];

  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
};

/** Whether the last point of `side` lies inside the hull once it goes on to `next`. */
const endsInside = (side: readonly CanvasPoint[], next: CanvasPoint) => {
  const [a, b] = side.slice(-2);

  return (
    a !== undefined &&
    b !== undefined &&
    (b.x - a.x) * (next.y - a.y) <= (b.y - a.y) * (next.x - a.x)
  );
};

/** One side of the convex hull of sorted points, without its last point. */
const hullSide = (points: readonly CanvasPoint[]): CanvasPoint[] => {
  const side: CanvasPoint[] = [];
  for (const point of points) {
    while (endsInside(side, point)) {
      side.pop();
    }
    side.push(point);
  }

  return side.slice(0, -1);
};

/** The point `distance` away from `from` towards `to`, and never past the middle. */
const towards = (from: CanvasPoint, to: CanvasPoint, distance: number) => {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const share = length === 0 ? 0 : Math.min(0.5, distance / length);

  return {
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
  };
};

const written = ({ x, y }: CanvasPoint) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/**
 * The SVG path of one rounded line around some boxes. It is their convex hull,
 * so it passes beside an object that a rectangle around them would cross.
 */
export const outlinePath = (boxes: readonly Rect[]): string => {
  const points = boxes
    .flatMap(cornersOf)
    .toSorted((a, b) => a.x - b.x || a.y - b.y);
  const corners = [...hullSide(points), ...hullSide(points.toReversed())];
  const path = corners.map((corner, index) => {
    const before = corners.at(index - 1) ?? corner;
    const after = corners[(index + 1) % corners.length] ?? corner;

    return [
      index === 0 ? "M" : "L",
      written(towards(corner, before, cornerRadius)),
      "Q",
      written(corner),
      " ",
      written(towards(corner, after, cornerRadius)),
    ].join("");
  });

  return path.length === 0 ? "" : `${path.join("")}Z`;
};
