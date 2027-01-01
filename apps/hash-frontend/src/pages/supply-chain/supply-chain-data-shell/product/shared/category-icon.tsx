import { StaticHashIcon } from "@hashintel/ds-icons/static";

import type { CategoryIcon as CategoryIconType } from "../../../shared/categories";

interface CategoryIconProps {
  icon: CategoryIconType;
  size?: number;
  color?: string;
  className?: string;
}

const categoryIcons = {
  puzzle: "puzzlePiece",
  clock: "clock",
  blocks: "cubes",
  "search-check": "searchCheck",
  truck: "truck",
} as const;

export const CategoryIcon = ({
  icon,
  size = 12,
  color = "currentColor",
  className,
}: CategoryIconProps) => (
  <StaticHashIcon
    name={categoryIcons[icon]}
    size={size}
    color={color}
    className={className}
    style={{ flexShrink: 0, minWidth: size, minHeight: size }}
  />
);
