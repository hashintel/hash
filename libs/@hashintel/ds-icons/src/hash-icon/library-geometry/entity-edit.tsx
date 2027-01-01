import { FilledShape } from "../filled-shape";

export const entityEditGeometry = (
  <g fill="none">
    <FilledShape cutout={<path d="M2.5 6l6 3 6-3m-6 3v7" />}>
      <path d="M2.5 6 8.5 3l6 3v7l-6 3-6-3Z" />
    </FilledShape>
    <path d="m13 18.75 6-6 3 3-6 6-3.5.5Z" />
  </g>
);
