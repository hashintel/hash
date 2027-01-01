import { HashIcon, useHashIconPackEnabled } from "@hashintel/ds-icons";
import { StaticHashIcon } from "@hashintel/ds-icons/static";

import type { SVGProps } from "react";

type BrunchIconProps = SVGProps<SVGSVGElement> & {
  size?: number | string;
  title?: string;
};

export const BrunchIcon = ({ size = 15, title, ...props }: BrunchIconProps) => {
  const experimentalIcons = useHashIconPackEnabled();
  if (experimentalIcons) {
    return (
      <HashIcon
        width={size}
        height={size}
        aria-label={title}
        {...props}
        name="agent"
      />
    );
  }
  return (
    <StaticHashIcon
      aria-hidden={title === undefined ? true : undefined}
      aria-label={title}
      fill="none"
      height={size}
      role={title === undefined ? undefined : "img"}
      width={size}
      {...props}
      name="assistant"
    />
  );
};
