import { FilledShape } from "../filled-shape";

export const fileCertificateGeometry = (
  <FilledShape cutout={<path fill="none" d="M17 3v5h4" />}>
    <path d="M10 3h7l4 4v14H10v-7a4 4 0 0 0 0-6Z" />
    <path d="M4 14v8l3-2 3 2v-8" />
    <circle cx="7" cy="11" r="4" />
  </FilledShape>
);
