import { FilledShape } from "../filled-shape";

export const buildingSearchGeometry = (
  <g fill="none">
    <FilledShape
      cutout={
        <path
          d="M5 7h1.25M8.25 7H9.5M5 10.5h1.25M8.25 10.5H9.5M5 14h1.25M8.25 14H9.5M6 21v-3h2.5v3"
          strokeWidth="calc(var(--hash-icon-stroke-width) * .75)"
        />
      }
    >
      <rect x="2.5" y="3" width="9.5" height="18" rx="0.5" />
    </FilledShape>
    <circle cx="18.25" cy="15.25" r="3.1" />
    <path d="m20.4 17.4 2.55 2.55" />
  </g>
);
