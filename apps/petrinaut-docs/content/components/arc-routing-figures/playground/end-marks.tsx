import type { RoutedFigureArc } from "../shared/figure-net";
import type { PlacedArcEnd } from "@hashintel/petrinaut-core";

/** How long the two marks of an end are drawn. */
const markLength = 30;

const EndMark = ({ point, normal, direction }: PlacedArcEnd) => (
  <>
    <line
      className="pnd-net-normal"
      x1={point.x}
      y1={point.y}
      x2={point.x + normal.x * markLength}
      y2={point.y + normal.y * markLength}
    />
    <line
      className="pnd-net-direction"
      x1={point.x}
      y1={point.y}
      x2={point.x + direction.x * markLength}
      y2={point.y + direction.y * markLength}
    />
    <circle className="pnd-net-end" cx={point.x} cy={point.y} r={3.5} />
  </>
);

/**
 * What routing decided for each end of each arc: a dot on its point, a dashed
 * line straight out of the outline there, and a line the way the end leaves.
 */
export const EndMarks = ({ arcs }: { arcs: readonly RoutedFigureArc[] }) =>
  arcs.map(({ id, placed }) => (
    <g key={id}>
      <EndMark {...placed.source} />
      <EndMark {...placed.target} />
    </g>
  ));
