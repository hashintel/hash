import { cx } from "@hashintel/ds-helpers/css";

import LoadingSvg from "../Icon/svgs/regular/loading.svg";
import { styles } from "./loading-spinner.recipe";

import type { DataAttributes } from "../../util/dom";
import type { FormInputSize } from "../../util/form-shared";

export type LoadingSpinnerVariant = "default" | "bars";

const spokes = [
  { rotation: 0, opacity: 1 },
  { rotation: 30, opacity: 0.93 },
  { rotation: 60, opacity: 0.83 },
  { rotation: 90, opacity: 0.73 },
  { rotation: 120, opacity: 0.63 },
  { rotation: 150, opacity: 0.53 },
  { rotation: 180, opacity: 0.43 },
  { rotation: 210, opacity: 0.33 },
  { rotation: 240, opacity: 0.25 },
  { rotation: 270, opacity: 0.2 },
  { rotation: 300, opacity: 0.15 },
  { rotation: 330, opacity: 0.1 },
] as const;

export const LoadingSpinner = ({
  size = "md",
  variant = "default",
  className,
  ...dataAttributes
}: {
  size?: FormInputSize;
  /** The spinner's visual style: `default` rotates smoothly, `bars` ticks through discrete spokes. */
  variant?: LoadingSpinnerVariant;
  className?: string;
} & DataAttributes) => {
  if (variant === "bars") {
    return (
      <svg
        {...dataAttributes}
        viewBox="0 0 24 24"
        className={cx(styles({ size, variant: "bars" }), className)}
      >
        {spokes.map((spoke) => (
          <rect
            key={spoke.rotation}
            x={11}
            y={2}
            width={2}
            height={6}
            rx={1}
            fill="currentColor"
            opacity={spoke.opacity}
            transform={`rotate(${spoke.rotation} 12 12)`}
          />
        ))}
      </svg>
    );
  }

  return (
    <LoadingSvg
      {...dataAttributes}
      className={cx(styles({ size, variant }), className)}
    />
  );
};

LoadingSpinner.displayName = "LoadingSpinner";
