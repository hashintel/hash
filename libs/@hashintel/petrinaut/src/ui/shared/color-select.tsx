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
  { value: "#3b82f6", text: "Blue" },
  { value: "#ef4444", text: "Red" },
  { value: "#10b981", text: "Green" },
  { value: "#f59e0b", text: "Amber" },
  { value: "#8b5cf6", text: "Violet" },
  { value: "#ec4899", text: "Pink" },
  { value: "#14b8a6", text: "Teal" },
  { value: "#f97316", text: "Orange" },
  { value: "#6366f1", text: "Indigo" },
  { value: "#84cc16", text: "Lime" },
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
