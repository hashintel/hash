import { FilledShape } from "../filled-shape";
import { CompactDollar } from "./shared/compact-dollar";

export const messageDollarGeometry = (
  <g fill="none">
    <FilledShape cutout={<CompactDollar x={12} y={10.5} />}>
      <path d="M3 3.5h18v14h-11l-5 4v-4H3Z" />
    </FilledShape>
  </g>
);
