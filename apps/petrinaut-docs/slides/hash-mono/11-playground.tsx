import { useState } from "react";

import { Label, Page } from "./components/page";

import type { CSSProperties } from "react";

export const title = "Playground";
export const notes =
  "Type any line to compare it in four settings. The options change the first row, the width axis. The tracking row is set to the same advance as the first, so the two always take the same room. The last two rows are fixed: HASH Mono as shipped and JetBrains Mono. With stroke thickness kept, the weight rises as the width drops, as on the stems slide.";

/** Vertical stem thickness of the upright masters, in font units, by weight. */
const stems: [weight: number, stem: number][] = [
  [200, 55],
  [300, 65],
  [400, 73],
  [500, 103],
  [600, 118],
  [700, 133],
  [800, 150],
  [900, 167],
];

const interpolate = (
  table: [number, number][],
  from: number,
  input: 0 | 1,
): number => {
  const output = input === 0 ? 1 : 0;
  const first = table[0];
  const last = table[table.length - 1];
  if (first === undefined || last === undefined) {
    return from;
  }
  if (from <= first[input]) {
    return first[output];
  }
  for (let i = 1; i < table.length; i++) {
    const low = table[i - 1];
    const high = table[i];
    if (low !== undefined && high !== undefined && from <= high[input]) {
      const share = (from - low[input]) / (high[input] - low[input]);
      return low[output] + share * (high[output] - low[output]);
    }
  }
  return last[output];
};

/** The weight whose stems, squeezed to `width`, are as thick as `weight` at full width. */
const compensatedWeight = (weight: number, width: number): number =>
  Math.round(
    interpolate(stems, (interpolate(stems, weight, 0) * 100) / width, 1),
  );

const advance = 0.62;

const Range = ({
  name,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) => (
  <label className="hm-range">
    <span>
      {name} <b>{value}</b>
    </span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  </label>
);

const Toggle = ({
  name,
  checked,
  onChange,
}: {
  name: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <label className="hm-toggle">
    <input
      type="checkbox"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
    {name}
  </label>
);

const Playground = () => {
  const [text, setText] = useState("rate * infected -> recovered != 0");
  const [width, setWidth] = useState(88);
  const [weight, setWeight] = useState(410);
  const [size, setSize] = useState(3);
  const [keepStems, setKeepStems] = useState(true);
  const [ligatures, setLigatures] = useState(false);
  const [maths, setMaths] = useState(false);

  const rendered = keepStems ? compensatedWeight(weight, width) : weight;
  const narrow = (advance * width) / 100;
  const features = [ligatures ? '"dlig"' : "", maths ? '"ss20"' : ""]
    .filter((feature) => feature !== "")
    .join(", ");
  const base: CSSProperties = { fontSize: `${size}cqw` };

  const rows: {
    name: string;
    value: string;
    face: "width" | "shipped" | "reference";
    style: CSSProperties;
  }[] = [
    {
      name: `Width ${width}`,
      value: `${narrow.toFixed(3)} em, weight ${rendered}`,
      face: "width",
      style: {
        fontVariationSettings: `"wght" ${rendered}, "wdth" ${width}`,
        fontFeatureSettings: features === "" ? undefined : features,
      },
    },
    {
      name: "Tracking only",
      value: `${narrow.toFixed(3)} em, tracked ${(narrow - advance).toFixed(3)}`,
      face: "shipped",
      style: {
        fontVariationSettings: `"wght" ${weight}`,
        letterSpacing: `${narrow - advance}em`,
      },
    },
    {
      name: "HASH Mono today",
      value: "0.630 em",
      face: "shipped",
      style: {
        fontVariationSettings: `"wght" ${weight}`,
        letterSpacing: "0.01em",
      },
    },
    {
      name: "JetBrains Mono",
      value: "0.600 em",
      face: "reference",
      style: {
        fontWeight: weight,
        fontVariantLigatures: ligatures ? "normal" : "none",
      },
    },
  ];

  return (
    <Page
      index="11"
      section="Playground"
      title="Type a line and compare four settings"
    >
      <div className="hm-play">
        <input
          className="hm-play__text"
          type="text"
          value={text}
          spellCheck={false}
          aria-label="Text to compare"
          onChange={(event) => setText(event.target.value)}
        />
        <div className="hm-play__options">
          <Range
            name="Width"
            value={width}
            min={60}
            max={100}
            onChange={setWidth}
          />
          <Range
            name="Weight"
            value={weight}
            min={200}
            max={900}
            step={10}
            onChange={setWeight}
          />
          <Range
            name="Size"
            value={size}
            min={1.5}
            max={6}
            step={0.25}
            onChange={setSize}
          />
          <Toggle
            name="Keep stroke thickness"
            checked={keepStems}
            onChange={setKeepStems}
          />
          <Toggle
            name="Ligatures"
            checked={ligatures}
            onChange={setLigatures}
          />
          <Toggle name="Maths operators" checked={maths} onChange={setMaths} />
        </div>
      </div>
      {rows.map((row) => (
        <div className="hm-row hm-play__row" key={row.name}>
          <Label name={row.name} value={row.value} />
          <div
            className="hm-specimen"
            data-face={row.face}
            style={{ ...base, ...row.style }}
          >
            {text === "" ? " " : text}
          </div>
        </div>
      ))}
    </Page>
  );
};

export default Playground;
