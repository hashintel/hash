import { StaticHashIcon } from "@hashintel/ds-icons/static";

import type { StaticHashIconProps } from "@hashintel/ds-icons/static";

type IconProps = Omit<StaticHashIconProps, "name">;

export const CaretIcon = (props: IconProps) => (
  <StaticHashIcon name="chevronRight" {...props} />
);

export const BarsIcon = (props: IconProps) => (
  <StaticHashIcon name="menu" {...props} />
);

export const CloseIcon = (props: IconProps) => (
  <StaticHashIcon name="close" {...props} />
);

export const MagnifierIcon = (props: IconProps) => (
  <StaticHashIcon name="search" {...props} />
);

export const LaptopIcon = (props: IconProps) => (
  <StaticHashIcon name="laptop" {...props} />
);
