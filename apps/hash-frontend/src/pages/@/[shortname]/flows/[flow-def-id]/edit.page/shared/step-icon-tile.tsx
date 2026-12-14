import { Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import type { StepTone } from "./step-display";
import type { IconName } from "@hashintel/ds-components";

/** Each hue's tile is its lightest step, with the icon in that step's text color. */
const tones: Record<StepTone, string> = {
  yellow: css({ bg: "yellow.s20", color: "yellow.s20.fg" }),
  blue: css({ bg: "blue.s20", color: "blue.s20.fg" }),
  pink: css({ bg: "pink.s20", color: "pink.s20.fg" }),
  orange: css({ bg: "orange.s20", color: "orange.s20.fg" }),
  green: css({ bg: "green.s20", color: "green.s20.fg" }),
  purple: css({ bg: "purple.s20", color: "purple.s20.fg" }),
  neutral: css({ bg: "neutral.s20", color: "neutral.s70" }),
};

const tile = css({
  display: "flex",
  flexShrink: "0",
  alignItems: "center",
  justifyContent: "center",
});
const tileSizes = {
  small: css({ width: "[14px]", height: "[14px]", borderRadius: "[3px]" }),
  stack: css({ width: "4", height: "4", borderRadius: "sm" }),
  row: css({ width: "5", height: "5", borderRadius: "sm" }),
  large: css({ width: "6", height: "6", borderRadius: "sm" }),
  header: css({ width: "10", height: "10", borderRadius: "lg" }),
};
const iconSizes = {
  small: "xxs",
  stack: "xxs",
  row: "xs",
  large: "xs",
  header: "sm",
} as const;

/**
 * A rounded square in the step's hue: small in the Steps and Add tabs, stack and row in "Used in" at rest and open,
 * large on canvas cards, and the panel header's 40px tile. Figma's icons are 10px, 14px and 20px, which `Icon` has no
 * sizes for, so the nearest smaller ones are used.
 */
export const StepIconTile = ({
  icon,
  tone,
  size,
}: {
  icon: IconName;
  tone: StepTone;
  size: keyof typeof tileSizes;
}) => (
  <span className={cx(tile, tileSizes[size], tones[tone])}>
    <Icon name={icon} size={iconSizes[size]} />
  </span>
);
