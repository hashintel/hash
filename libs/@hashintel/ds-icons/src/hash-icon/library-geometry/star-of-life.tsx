import { FilledShape } from "../filled-shape";
import { rodOfAsclepiusGeometry } from "./rod-of-asclepius";

export const starOfLifeGeometry = (
  <g fill="none">
    <FilledShape
      cutout={
        <g transform="translate(5.52 5.52) scale(.54)">
          {rodOfAsclepiusGeometry}
        </g>
      }
    >
      <path d="M8.75 1.85h6.5v4.52l3.92-2.26 3.25 5.63L18.5 12l3.92 2.26-3.25 5.63-3.92-2.26v4.52h-6.5v-4.52l-3.92 2.26-3.25-5.63L5.5 12 1.58 9.74l3.25-5.63 3.92 2.26Z" />
    </FilledShape>
  </g>
);
