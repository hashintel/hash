import CheckSvg from "../components/Icon/svgs/regular/check.svg";
import MinusSvg from "../components/Icon/svgs/regular/minus.svg";

import type { SVGAttributes } from "react";

/** The tick drawn inside a checked checkbox, or the dash of the indeterminate state */
export const CheckboxTick = ({
  indeterminate,
  title,
  ...props
}: {
  indeterminate?: boolean;
  /** Names the mark for assistive technology. Omit where the mark is decorative. */
  title?: string;
} & SVGAttributes<SVGElement>) => {
  const Mark = indeterminate ? MinusSvg : CheckSvg;
  return (
    <Mark
      aria-hidden={title === undefined}
      aria-label={title}
      role={title === undefined ? undefined : "img"}
      {...props}
    />
  );
};
