import { FilledShape } from "../filled-shape";

export const orbitGeometry = (
  <g fill="none">
    <FilledShape>
      <circle cx="12" cy="12" r="3.25" />
    </FilledShape>
    <g transform="rotate(-35 12 12)">
      <path d="M19.8 16A9.5 7 0 1 1 19.8 8" />
      <circle cx="21.5" cy="12" r="2.5" fill="currentColor" stroke="none" />
    </g>
  </g>
);
