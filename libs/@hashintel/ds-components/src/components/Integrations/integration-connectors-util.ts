/**
 * Geometry of the lines that join a source model to the results it feeds. The
 * curve is the one that React Flow draws for a bezier edge, which the flow
 * editor uses for its connections.
 */

type Point = { x: number; y: number };

type Span = { top: number; bottom: number };

// How far a control point sits from its end of the curve. React Flow's default
// curvature is 0.25.
const controlOffset = (distance: number) =>
  distance >= 0 ? 0.5 * distance : 0.25 * 25 * Math.sqrt(-distance);

/**
 * The path of a curve that leaves `start` towards the right and arrives at
 * `end` from the left.
 */
export const connectorPath = (start: Point, end: Point) => {
  const offset = controlOffset(end.x - start.x);

  return `M${start.x},${start.y} C${start.x + offset},${start.y} ${end.x - offset},${end.y} ${end.x},${end.y}`;
};

/**
 * The corners of an arrowhead that points right, with its tip at `tip`.
 */
export const arrowheadPoints = (
  tip: Point,
  { length, width }: { length: number; width: number },
) =>
  [
    [tip.x - length, tip.y - width / 2],
    [tip.x, tip.y],
    [tip.x - length, tip.y + width / 2],
  ]
    .map((corner) => corner.join(","))
    .join(" ");

/**
 * Where to scroll a column to, to bring the next of `boxes` that is out of
 * view into it: the first that starts below the top of the view, or failing
 * that the first of all, so that repeated calls go round them. Gives nothing
 * when every box is in view.
 *
 * `start` puts the top of the box at the top of the view, which suits a box
 * taller than the view. `nearest` moves the view only as far as the box.
 */
export const nextScrollTop = ({
  boxes,
  view,
  scrollTop,
  align,
}: {
  /** The boxes in order, placed as the view is. */
  boxes: Span[];
  view: Span;
  scrollTop: number;
  align: "start" | "nearest";
}) => {
  // Positions are not whole numbers, so a pixel either way still counts.
  const hidden = boxes.filter(
    (box) => box.top < view.top - 1 || box.bottom > view.bottom + 1,
  );
  const next = hidden.find((box) => box.top > view.top + 1) ?? hidden[0];

  if (!next) {
    return undefined;
  }

  return align === "nearest" && next.top > view.top
    ? scrollTop + next.bottom - view.bottom
    : scrollTop + next.top - view.top;
};

/**
 * How far down the side of a box a line meets it. The line aims for `offset`
 * below the top of the box. Once that point has scrolled above the view, the
 * line stays `inset` below the top of the view for as long as the box reaches
 * that far, and then leaves with the bottom of the box.
 */
export const anchorY = ({
  box,
  view,
  offset,
  inset,
}: {
  box: Span;
  view: Span;
  offset: number;
  inset: number;
}) =>
  Math.min(Math.max(box.top + offset, view.top + inset), box.bottom - inset);
