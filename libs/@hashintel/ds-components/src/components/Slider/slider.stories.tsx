import { useState } from "react";

import { css, cx } from "@hashintel/ds-helpers/css";

import { formInputSizes } from "../../util/form-shared";
import { Icon } from "../Icon/icon";
import { Slider } from "./slider";

import type { Meta, StoryObj } from "@storybook/react-vite";

type AnySliderProps = React.ComponentProps<typeof Slider>;
type SliderProps = Extract<AnySliderProps, { type?: "bar" | "dot" }>;
type RangeSliderProps = Extract<AnySliderProps, { type: "range" }>;

// `Omit` alone would collapse the `step`/`marks` union
type UncontrolledProps<Props = SliderProps> = Props extends unknown
  ? Omit<Props, "value" | "onChange">
  : never;

type SingleExample = {
  label: string;
  props: UncontrolledProps;
  defaultValue?: number;
};

type RangeExample = {
  label: string;
  range: UncontrolledProps<RangeSliderProps>;
  defaultValue?: [number, number];
};

type Example = SingleExample | RangeExample;

const tones: NonNullable<SliderProps["tone"]>[] = [
  "neutral",
  "brand",
  "success",
];

const widths: NonNullable<SliderProps["width"]>[] = [
  "xs",
  "sm",
  "md",
  "lg",
  "fullWidth",
];

const meta = {
  title: "Components/Slider",
  component: Slider,
  args: {
    tone: "neutral",
    size: "md",
    width: "sm",
    min: 0,
    max: 100,
    step: 1,
    disabled: false,
    invalid: false,
  },
} satisfies Meta<SliderProps>;

export default meta;

type Story = StoryObj<SliderProps>;

const rowsClass = css({
  display: "flex",
  flexDirection: "column",
  gap: "[36px]",
});

const rowClass = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "flex-start",
  columnGap: "[24px]",
  rowGap: "[32px]",
});

const cellClass = css({
  display: "flex",
  flexDirection: "column",
  gap: "[10px]",
});

const fullWidthCellClass = css({
  flexBasis: "[100%]",
});

const verticalCellClass = css({
  alignItems: "center",
  width: "[180px]",
});

const captionClass = css({
  display: "flex",
  justifyContent: "space-between",
  columnGap: "[12px]",
  fontSize: "[12px]",
  color: "neutral.s80",
  whiteSpace: "nowrap",
});

const readoutClass = css({
  color: "neutral.s70",
  fontVariantNumeric: "tabular-nums",
});

const thumbLabelRoomClass = css({
  paddingTop: "[20px]",
});

const verticalStageClass = css({
  display: "flex",
  justifyContent: "center",
  height: "[240px]",
});

const ExampleCell = ({
  label,
  readout,
  orientation,
  showThumbLabel,
  minLabel,
  maxLabel,
  width,
  children,
}: React.PropsWithChildren<
  { label: string; readout?: string } & Pick<
    SliderProps,
    "orientation" | "showThumbLabel" | "minLabel" | "maxLabel" | "width"
  >
>) => {
  const vertical = orientation === "vertical";
  const hasThumbLabel =
    showThumbLabel === "always" || showThumbLabel === "onDrag";
  let stageClass: string | undefined;
  if (vertical) {
    stageClass = verticalStageClass;
  } else if (
    hasThumbLabel &&
    minLabel === undefined &&
    maxLabel === undefined
  ) {
    stageClass = thumbLabelRoomClass;
  }
  return (
    <div
      className={cx(
        cellClass,
        vertical && verticalCellClass,
        !vertical && width === "fullWidth" && fullWidthCellClass,
      )}
    >
      <span className={captionClass}>
        {label}
        {readout !== undefined && (
          <span className={readoutClass}>{readout}</span>
        )}
      </span>
      <div className={stageClass}>{children}</div>
    </div>
  );
};

const SingleExampleCell = ({
  args,
  example,
}: {
  args: SliderProps;
  example: SingleExample;
}) => {
  const [value, setValue] = useState(example.defaultValue ?? 40);
  // Spreading two unions mixes their `step`/`marks` arms
  const merged = { ...args, ...example.props } as UncontrolledProps;
  return (
    <ExampleCell
      label={example.label}
      orientation={merged.orientation}
      showThumbLabel={merged.showThumbLabel}
      minLabel={merged.minLabel}
      maxLabel={merged.maxLabel}
      width={merged.width}
    >
      <Slider
        aria-label={example.label}
        {...merged}
        value={value}
        onChange={setValue}
      />
    </ExampleCell>
  );
};

const RangeExampleCell = ({
  args,
  example,
}: {
  args: SliderProps;
  example: RangeExample;
}) => {
  const [value, setValue] = useState<readonly [number, number]>(
    example.defaultValue ?? [20, 60],
  );
  const merged = {
    ...args,
    ...example.range,
  } as UncontrolledProps<RangeSliderProps>;
  return (
    <ExampleCell
      label={example.label}
      readout={value.join(" – ")}
      orientation={merged.orientation}
      showThumbLabel={merged.showThumbLabel}
      minLabel={merged.minLabel}
      maxLabel={merged.maxLabel}
      width={merged.width}
    >
      <Slider
        aria-label={example.label}
        {...merged}
        value={value}
        onChange={setValue}
      />
    </ExampleCell>
  );
};

const ExampleRows = ({
  args,
  rows,
}: {
  args: SliderProps;
  rows: Example[][];
}) => (
  <div className={rowsClass}>
    {rows.map((row) => (
      <div
        key={row.map((example) => example.label).join()}
        className={rowClass}
      >
        {row.map((example) =>
          "range" in example ? (
            <RangeExampleCell
              key={example.label}
              args={args}
              example={example}
            />
          ) : (
            <SingleExampleCell
              key={example.label}
              args={args}
              example={example}
            />
          ),
        )}
      </div>
    ))}
  </div>
);

const formatPercent = (value: number) => `${value}%`;

const zoomOutIcon = <Icon name="zoomOut" size="sm" />;
const zoomInIcon = <Icon name="zoomIn" size="sm" />;

const qualityMarks = [
  { value: 0, label: "Draft" },
  { value: 1, label: "Standard" },
  { value: 2, label: "High" },
  { value: 3, label: "Lossless" },
];

const cacheSizeMarks = [
  { value: 0, label: "Off" },
  { value: 128, label: "128" },
  { value: 256, label: "256" },
  { value: 512, label: "512" },
  { value: 1024, label: "1024" },
];

const kitchenSink = {
  minLabel: "Low",
  maxLabel: "High",
  marks: [
    { value: 0, label: "0%" },
    { value: 25 },
    { value: 50, label: "50%" },
    { value: 75 },
    { value: 100, label: "100%" },
  ],
  showThumbLabel: "always",
  formatValue: formatPercent,
} satisfies UncontrolledProps;

const defaultRows: Example[][] = [
  ...tones.map<Example[]>((tone) => [
    {
      label: `tone=${tone}, marks`,
      props: { tone, marks: true, step: 25 },
      defaultValue: 50,
    },
    {
      label: `tone=${tone}, marks, disabled`,
      props: { tone, marks: true, step: 25, disabled: true },
      defaultValue: 50,
    },
  ]),
  [
    { label: "invalid", props: { invalid: true } },
    { label: "invalid, disabled", props: { invalid: true, disabled: true } },
  ],
  [
    {
      label: "kitchen sink, disabled",
      props: { ...kitchenSink, disabled: true },
    },
  ],
  [
    { label: "minLabel", props: { minLabel: "Min" } },
    { label: "maxLabel", props: { maxLabel: "Max" } },
    {
      label: "minLabel, maxLabel",
      props: { minLabel: zoomOutIcon, maxLabel: zoomInIcon },
    },
    {
      label: "minLabel, maxLabel, overflowing",
      props: {
        minLabel: "Smallest possible file size",
        maxLabel: "Highest possible image quality",
      },
    },
  ],
  [
    {
      label: "minLabel, inline",
      props: { minLabel: "Min", labelPosition: "inline" },
    },
    {
      label: "maxLabel, inline",
      props: { maxLabel: "Max", labelPosition: "inline" },
    },
    {
      label: "minLabel, maxLabel, inline",
      props: {
        minLabel: zoomOutIcon,
        maxLabel: zoomInIcon,
        labelPosition: "inline",
      },
    },
    {
      label: "minLabel, maxLabel, inline, overflowing",
      props: {
        minLabel: "Smallest possible file size",
        maxLabel: "Highest possible image quality",
        labelPosition: "inline",
      },
    },
  ],
  [{ label: "step=25", props: { step: 25 }, defaultValue: 50 }],
  [
    { label: "marks, step=10", props: { marks: true, step: 10 } },
    {
      label: "labelled marks",
      props: {
        marks: [
          { value: 0, label: "0%" },
          { value: 50, label: "50%" },
          { value: 100, label: "100%" },
        ],
      },
    },
    {
      label: "labelled marks, showTick=false",
      props: {
        marks: [
          { value: 0, label: "0%", showTick: false },
          { value: 50, label: "50%", showTick: false },
          { value: 100, label: "100%", showTick: false },
        ],
      },
    },
    {
      label: "named marks",
      props: { step: "marks", marks: qualityMarks, max: 3 },
      defaultValue: 1,
    },
    {
      label: "uneven marks",
      props: { step: "marks", marks: cacheSizeMarks, max: 1024 },
      defaultValue: 256,
    },
  ],
  [
    { label: "showThumbLabel=onDrag", props: { showThumbLabel: "onDrag" } },
    { label: "showThumbLabel=always", props: { showThumbLabel: "always" } },
    {
      label: "showThumbLabel=always, formatValue",
      props: { showThumbLabel: "always", formatValue: formatPercent },
      defaultValue: 70,
    },
  ],
];

export const Default: Story = {
  render: (args: SliderProps) => <ExampleRows args={args} rows={defaultRows} />,
};

const dotRows: Example[][] = [
  ...tones.map<Example[]>((tone) => [
    { label: `tone=${tone}`, props: { type: "dot", tone } },
    {
      label: `tone=${tone}, disabled`,
      props: { type: "dot", tone, disabled: true },
    },
  ]),
  [
    { label: "invalid", props: { type: "dot", invalid: true } },
    {
      label: "invalid, disabled",
      props: { type: "dot", invalid: true, disabled: true },
    },
  ],
  [
    { label: "marks", props: { type: "dot", marks: true, step: 10 } },
    { label: "kitchen sink", props: { ...kitchenSink, type: "dot" } },
  ],
];

export const Dot: Story = {
  render: (args: SliderProps) => <ExampleRows args={args} rows={dotRows} />,
};

const rangeRows: Example[][] = [
  [
    { label: "range", range: { type: "range" } },
    { label: "range, disabled", range: { type: "range", disabled: true } },
  ],
  [{ label: "minDistance=10", range: { type: "range", minDistance: 10 } }],
  [
    {
      label: "push",
      range: { type: "range", thumbCollisionBehavior: "push" },
    },
    {
      label: "push, minDistance=10",
      range: { type: "range", thumbCollisionBehavior: "push", minDistance: 10 },
    },
  ],
  [
    {
      label: "swap",
      range: { type: "range", thumbCollisionBehavior: "swap" },
    },
    {
      label: "swap, minDistance=10",
      range: { type: "range", thumbCollisionBehavior: "swap", minDistance: 10 },
    },
  ],
  [{ label: "marks", range: { type: "range", marks: true, step: 10 } }],
];

export const Range: Story = {
  render: (args: SliderProps) => <ExampleRows args={args} rows={rangeRows} />,
};

const sizeRows: Example[][] = [
  formInputSizes.map<Example>((size) => ({
    label: `size=${size}`,
    props: { ...kitchenSink, size },
  })),
  formInputSizes.map<Example>((size) => ({
    label: `dot, size=${size}`,
    props: { type: "dot", size, width: "xs" },
  })),
];

export const Sizes: Story = {
  render: (args: SliderProps) => <ExampleRows args={args} rows={sizeRows} />,
};

const widthRows: Example[][] = [
  widths.map<Example>((width) => ({
    label: `width=${width}`,
    props: { ...kitchenSink, width },
  })),
];

export const Widths: Story = {
  render: (args: SliderProps) => <ExampleRows args={args} rows={widthRows} />,
};

const verticalRows: Example[][] = [
  [
    { label: "default", props: { orientation: "vertical" } },
    {
      label: "kitchen sink",
      props: { ...kitchenSink, orientation: "vertical" },
    },
    { label: "dot", props: { type: "dot", orientation: "vertical" } },
    { label: "range", range: { type: "range", orientation: "vertical" } },
    {
      label: "kitchen sink range",
      range: { ...kitchenSink, type: "range", orientation: "vertical" },
    },
  ],
];

export const Vertical: Story = {
  render: (args: SliderProps) => (
    <ExampleRows args={args} rows={verticalRows} />
  ),
};
