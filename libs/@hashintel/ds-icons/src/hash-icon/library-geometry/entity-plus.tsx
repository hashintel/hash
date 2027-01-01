import { FilledShape } from "../filled-shape";

export const entityPlusGeometry = (
  <g fill="none">
    <FilledShape cutout={<path d="M2.5 6l6 3 6-3m-6 3v7" />}>
      <path d="M2.5 6 8.5 3l6 3v7l-6 3-6-3Z" />
    </FilledShape>
    <path d="M18.5 13.75v8.5M14.25 18h8.5" />
  </g>
);
