import { useId } from "react";

const round = (value: number) => Number(value.toFixed(3));

const trailEdge = (offset: number) => ({
  tip: round(12 + 1.57 * offset),
  shoulder: round(14.2 + 1.57 * offset),
  middle: round(14.35 + 0.86 * offset),
  bend: round(13.9505 + 0.86 * offset),
  left: round(1.4 - 0.95 * offset),
  rise: round(9.58 - 0.95 * offset),
  back: round(6.6 - 0.95 * offset),
});

const orbitPaths = (strokeWidth: number | string) => {
  const width = Number(strokeWidth);
  const halfWidth =
    (Number.isFinite(width) ? Math.min(2.5, Math.max(0, width)) : 1.75) / 2;
  const outer = trailEdge(halfWidth);
  const inner = trailEdge(-halfWidth);

  const outside =
    `M22 ${outer.tip}C19.65 ${outer.shoulder} 16.3 ${outer.middle} 12 ${outer.middle}` +
    `C7.7 ${outer.middle} ${outer.left} ${outer.bend} ${outer.left} 12`;
  const behind =
    `C${outer.left} ${outer.rise} 6 ${outer.back} 12 ${outer.back}L12 ${inner.back}` +
    `C6 ${inner.back} ${inner.left} ${inner.rise} ${inner.left} 12`;
  const inside =
    `C${inner.left} ${inner.bend} 7.7 ${inner.middle} 12 ${inner.middle}` +
    `C16.3 ${inner.middle} 19.65 ${inner.shoulder} 22 ${inner.tip}Z`;

  return {
    front: `${outside}L${inner.left} 12${inside}`,
    trail: `${outside}${behind}${inside}`,
  };
};

export const OrbitGeometry = ({
  strokeWidth,
}: {
  strokeWidth: number | string;
}) => {
  const planetMask = useId();
  const trailMask = useId();
  const { front, trail } = orbitPaths(strokeWidth);

  return (
    <g transform="rotate(-32 12 12)" fill="currentColor" stroke="none">
      <defs>
        <mask
          id={planetMask}
          maskUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="24"
          height="24"
        >
          <rect width="24" height="24" fill="white" />
          <path
            d={front}
            fill="black"
            stroke="black"
            strokeWidth="2"
            strokeLinejoin="miter"
            strokeMiterlimit={2}
          />
        </mask>
        <mask
          id={trailMask}
          maskUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="24"
          height="24"
        >
          <rect width="24" height="24" fill="white" />
          <path d="M4.5 12a7.5 7.5 0 0 1 15 0Z" fill="black" />
          <circle cx="22" cy="12.7" r="2.9" fill="black" />
        </mask>
      </defs>
      <circle cx="12" cy="12" r="6.5" mask={`url(#${planetMask})`} />
      <path d={trail} mask={`url(#${trailMask})`} />
      <circle cx="22" cy="12.7" r="1.9" />
    </g>
  );
};
