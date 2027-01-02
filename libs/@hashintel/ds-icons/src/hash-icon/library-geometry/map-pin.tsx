import { useId } from "react";

import { FilledShape } from "../filled-shape";

const pin =
  "M20.5 6.5c0 3.2-3.5 6.5-3.5 6.5s-3.5-3.3-3.5-6.5a3.5 3.5 0 0 1 7 0Z";

const MapPin = () => {
  const maskId = useId();

  return (
    <g fill="none">
      <defs>
        <mask
          id={maskId}
          maskUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="24"
          height="24"
        >
          <rect width="24" height="24" fill="white" stroke="none" />
          <path
            d={pin}
            fill="black"
            stroke="black"
            strokeWidth="calc(var(--hash-icon-stroke-width, 1.75) + 2)"
          />
        </mask>
      </defs>
      <path
        d="M14 9.75 9 8l-6 2v11l6-2 5 2 7-2V7M9 8v11m5-13v15"
        mask={`url(#${maskId})`}
      />
      <FilledShape
        cutout={
          <circle cx="17" cy="6.5" r="1" fill="currentColor" stroke="none" />
        }
      >
        <path d={pin} />
      </FilledShape>
    </g>
  );
};

export const mapPinGeometry = <MapPin />;
