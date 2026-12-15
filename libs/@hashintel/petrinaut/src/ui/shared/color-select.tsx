import { Select } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

const colorSwatchStyle = css({
  width: "4",
  height: "4",
  borderRadius: "xs",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  flexShrink: 0,
});

// One step under the text of the select it sits in.
const colorCodeStyle = cva({
  base: { fontFamily: "mono" },
  variants: {
    size: {
      sm: { textStyle: "xs" },
      md: { textStyle: "sm" },
    },
  },
});

type ColorSelectSize = "sm" | "md";

const itemContainerStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  width: "[100%]",
});

/** Ten colours that tell apart well, to pick one from. */
const colorPool = [
  { value: "#5594ff", text: "Blue" },
  { value: "#ff1621", text: "Red" },
  { value: "#28b721", text: "Green" },
  { value: "#f5b600", text: "Amber" },
  { value: "#b116ff", text: "Violet" },
  { value: "#ff16a2", text: "Pink" },
  { value: "#28b721", text: "Teal" },
  { value: "#ff9055", text: "Orange" },
  { value: "#166cff", text: "Indigo" },
  { value: "#66d561", text: "Lime" },
];

const ColorItem = ({
  value,
  size,
}: {
  value: string;
  size: ColorSelectSize;
}) => (
  <div className={itemContainerStyle}>
    <div className={colorSwatchStyle} style={{ backgroundColor: value }} />
    <span className={colorCodeStyle({ size })}>{value}</span>
  </div>
);

interface ColorSelectProps {
  value: string;
  onChange: (color: string) => void;
  disabled?: boolean;
}

export const ColorSelect: React.FC<ColorSelectProps> = ({
  value,
  onChange,
  disabled,
}) => (
  <Select
    required
    value={value}
    onChange={onChange}
    items={colorPool}
    disabled={disabled}
    size="md"
    renderItem={(itemValue) => <ColorItem value={itemValue} size="md" />}
  />
);

const noColor = "none";
const noColorLabel = "Default";

interface OptionalColorSelectProps {
  value: string | null;
  onChange: (color: string | null) => void;
  disabled?: boolean;
}

/** A colour from the same pool, or none at all. */
export const OptionalColorSelect: React.FC<OptionalColorSelectProps> = ({
  value,
  onChange,
  disabled,
}) => (
  // A colour set in a file or by a tool can sit outside the pool: the select
  // keeps a value it has no item for on offer.
  <Select
    required
    value={value ?? noColor}
    onChange={(next) => onChange(next === noColor ? null : next)}
    items={[{ value: noColor, text: noColorLabel }, ...colorPool]}
    disabled={disabled}
    size="sm"
    renderItem={(itemValue) =>
      itemValue === noColor ? (
        <span>{noColorLabel}</span>
      ) : (
        <ColorItem value={itemValue} size="sm" />
      )
    }
  />
);
