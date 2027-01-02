export const CompactDollar = ({
  x,
  y,
  stemHeight = 8.5,
}: {
  x: number;
  y: number;
  stemHeight?: number;
}) => (
  <g transform={`translate(${x} ${y})`}>
    <path
      strokeWidth="calc(var(--hash-icon-stroke-width) * .68)"
      d={`M2.15-1.6C2.15-3.7-2.15-3.7-2.15-1.5S2.15-.6 2.15 1.5s-4.3 2.2-4.3.15M0-${stemHeight / 2}V${stemHeight / 2}`}
    />
  </g>
);
