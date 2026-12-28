import { useId } from "react";

import { Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { ImportChoice } from "../shared/import-flow";

/** One answer the visitor can give, as a card. */
export type ChoiceOption = {
  choice: ImportChoice;
  label: string;
  hint: string;
  /** The answer as a picture: one sheet per net shown, true for a net it imports. */
  sheets: readonly boolean[];
};

const groupStyle = css({
  display: "grid",
  gridAutoFlow: "column",
  gridAutoColumns: "[minmax(0, 1fr)]",
  gap: "2",
});

const cardStyle = css({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "0.5",
  padding: "3",
  borderRadius: "lg",
  border: "[1px solid {colors.neutral.s40}]",
  backgroundColor: "neutral.s00",
  color: "neutral.s70",
  cursor: "pointer",
  transition:
    "[background-color 140ms ease, border-color 140ms ease, color 140ms ease]",
  "&:hover:not([data-selected=true])": {
    backgroundColor: "neutral.s05",
    borderColor: "neutral.s60",
  },
  "&[data-selected=true]": {
    backgroundColor: "blue.s10",
    borderColor: "blue.s60",
    color: "blue.s90",
  },
  "&:has(input:focus-visible)": {
    outline: "[2px solid {colors.blue.a60}]",
    outlineOffset: "[1px]",
  },
  _motionReduce: { transition: "[none]" },
});

/** The radio itself: in the page for the keyboard and for assistive technology, never drawn. */
const inputStyle = css({
  position: "absolute",
  inset: "[0]",
  width: "full",
  height: "full",
  margin: "[0]",
  opacity: "[0]",
  cursor: "pointer",
});

const pictogramStyle = css({
  display: "block",
  marginBottom: "1.5",
});

/** A sheet is 10 wide, and the next one starts 13 further. */
const sheetPitch = 13;

const labelStyle = css({
  textStyle: "sm",
  fontWeight: "semibold",
  color: "fg.heading",
});

const hintStyle = css({
  textStyle: "xs",
  color: "fg.muted",
});

const tickStyle = css({
  position: "absolute",
  top: "2.5",
  right: "2.5",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "[18px]",
  height: "[18px]",
  borderRadius: "full",
  backgroundColor: "blue.s85",
  color: "neutral.s00",
  opacity: "[0]",
  transform: "scale(0.5)",
  transition:
    "[opacity 120ms ease, transform 240ms cubic-bezier(0.2, 1.5, 0.4, 1)]",
  "[data-selected=true] > &": {
    opacity: "[1]",
    transform: "scale(1)",
  },
  _motionReduce: { transition: "[none]" },
});

const sheetStyle = css({
  stroke: "[currentColor]",
  strokeWidth: "[1.2]",
  fill: "[none]",
  strokeOpacity: "[0.55]",
  strokeDasharray: "[2 2]",
  "&[data-taken=true]": {
    fill: "[currentColor]",
    fillOpacity: "[0.22]",
    strokeOpacity: "[1]",
    strokeDasharray: "[none]",
  },
});

/** A row of sheets, the imported ones filled: the answer as a picture. */
const ChoicePictogram = ({ sheets }: { sheets: readonly boolean[] }) => {
  const width = sheets.length * sheetPitch - 1;

  return (
    <svg
      aria-hidden="true"
      className={pictogramStyle}
      height={22}
      viewBox={`0 0 ${width} 22`}
      width={width}
    >
      {sheets.map((taken, index) => (
        <rect
          className={sheetStyle}
          data-taken={taken}
          height={14}
          // The sheets of an answer never change place.
          // eslint-disable-next-line react/no-array-index-key
          key={index}
          rx={2.5}
          width={10}
          x={1 + index * sheetPitch}
          y={4}
        />
      ))}
    </svg>
  );
};

/**
 * The answers side by side, one of them always chosen. Each card is a radio
 * button, so the arrow keys move between them.
 */
export const ChoiceCards = ({
  options,
  value,
  onChange,
}: {
  options: readonly ChoiceOption[];
  value: ImportChoice;
  onChange: (choice: ImportChoice) => void;
}) => {
  const name = useId();

  return (
    <div aria-label="Nets to import" className={groupStyle} role="radiogroup">
      {options.map((option) => (
        <label
          className={cardStyle}
          data-selected={option.choice === value}
          key={option.choice}
        >
          <input
            checked={option.choice === value}
            className={inputStyle}
            name={name}
            onChange={() => onChange(option.choice)}
            type="radio"
            value={option.choice}
          />
          <ChoicePictogram sheets={option.sheets} />
          <span className={labelStyle}>{option.label}</span>
          <span className={hintStyle}>{option.hint}</span>
          <span aria-hidden="true" className={tickStyle}>
            <Icon name="check" size="xs" />
          </span>
        </label>
      ))}
    </div>
  );
};
