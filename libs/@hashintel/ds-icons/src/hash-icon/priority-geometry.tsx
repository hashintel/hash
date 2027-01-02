import { FilledShape } from "./filled-shape";

const priorityBars = (level: 1 | 2 | 3) => (
  <g fill="currentColor">
    {[7, 11.5, 16].map((height, index) => (
      <rect
        key={height}
        x={3 + index * 7.5}
        y={20 - height}
        width="3"
        height={height}
        rx="0.5"
        opacity={index < level ? 1 : 0.4}
      />
    ))}
  </g>
);

export const priorityGeometry = {
  priorityNone: <path d="M2.25 12h4.5m3 0h4.5m3 0h4.5" />,
  priorityUrgent: (
    <FilledShape
      cutout={
        <g fill="currentColor" stroke="none">
          <path d="M10.5 6h3l-.5 7.5h-2Z" />
          <circle cx="12" cy="16.5" r="1.5" />
        </g>
      }
    >
      <rect x="2.5" y="2.5" width="19" height="19" rx="2" />
    </FilledShape>
  ),
  priorityHigh: priorityBars(3),
  priorityMedium: priorityBars(2),
  priorityLow: priorityBars(1),
};
