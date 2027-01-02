import { mapStatusProgress } from "../shared/status-progress";
import { FilledShape } from "./filled-shape";

const sector = (percent: number) => {
  const radius = 5.5;
  if (percent === 0) return null;
  if (percent === 100) return <circle cx="12" cy="12" r={radius} />;

  const angle = (percent / 100) * 2 * Math.PI;
  const x = (12 + radius * Math.sin(angle)).toFixed(3);
  const y = (12 - radius * Math.cos(angle)).toFixed(3);
  return (
    <path
      d={`M12 12V${12 - radius}A${radius} ${radius} 0 ${percent > 50 ? 1 : 0} 1 ${x} ${y}Z`}
    />
  );
};

const ring = <circle cx="12" cy="12" r="9" fill="none" />;

export const statusGeometry = {
  statusBacklog: (
    <circle
      cx="12"
      cy="12"
      r="9"
      fill="none"
      pathLength="24"
      strokeDasharray="1 1"
      strokeWidth="calc(var(--hash-icon-stroke-width, 1.75) * 1.25)"
    />
  ),
  statusNextUp: (
    <circle
      cx="12"
      cy="12"
      r="8.5"
      fill="none"
      strokeWidth="calc(var(--hash-icon-stroke-width, 1.75) * 1.6)"
    />
  ),
  ...mapStatusProgress((percent) => (
    <>
      {ring}
      <g fill="currentColor" stroke="none">
        {sector(percent)}
      </g>
    </>
  )),
  statusDuplicate: (
    <FilledShape cutout={<path d="M6.5 13.5l7-7m-3 11 7-7" />}>
      <circle cx="12" cy="12" r="9" />
    </FilledShape>
  ),
  statusTriage: (
    <FilledShape
      cutout={
        <path
          d="M4.75 12 10 7v3.5h4V7l5.25 5L14 17v-3.5h-4V17Z"
          fill="currentColor"
          stroke="none"
        />
      }
    >
      <circle cx="12" cy="12" r="9" />
    </FilledShape>
  ),
};
