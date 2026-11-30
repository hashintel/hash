/**
 * The color part of the token playground. Each hue shows its live scale as a
 * strip of steps and opens into lightness, chroma and hue sliders whose tracks
 * are painted with the colors they produce.
 */

import { useMemo, useState } from "react";

import { apcaContrast, wcagRatio } from "./contrast";
import {
  codePalette,
  colorSpaces,
  defaultHueTune,
  hueNames,
  isDefaultHueTune,
  type ColorSpace,
  type HueName,
  type HueTune,
} from "./recipe";
import {
  colorVariable,
  cssColorsToHex,
  tunedColor,
  type ScaleColors,
} from "./token-css";

const stripSteps = [
  "s10",
  "s20",
  "s30",
  "s40",
  "s50",
  "s60",
  "s70",
  "s80",
  "s90",
  "s100",
  "s110",
  "s120",
];

const solidStep = "s90";

const hueLabels: Record<HueName, string> = {
  neutral: "Neutral",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
};

const paletteLabel = (palette: string): string =>
  palette === codePalette
    ? "Code today"
    : `Figma: ${palette.charAt(0).toUpperCase()}${palette.slice(1)}`;

const spaceLabels: Record<ColorSpace, string> = {
  oklch: "OKLCH",
  hsl: "HSL",
};

const signed = (value: number, places: number): string =>
  `${value > 0 ? "+" : ""}${value.toFixed(places)}`;

/** Evenly spaced values from `min` to `max`, both included. */
const spread = (min: number, max: number, count: number): number[] =>
  Array.from(
    { length: count },
    (_, index) => min + ((max - min) * index) / (count - 1),
  );

const gradient = (colors: string[]): string =>
  `linear-gradient(to right, ${colors.join(", ")})`;

type TuneSliderProps = {
  label: string;
  readout: string;
  value: number;
  min: number;
  max: number;
  step: number;
  track: string;
  onChange: (value: number) => void;
};

const TuneSlider = ({
  label,
  readout,
  value,
  min,
  max,
  step,
  track,
  onChange,
}: TuneSliderProps) => (
  <label className="tp-slider">
    <span className="tp-slider-label">{label}</span>
    <input
      className="tp-range"
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ background: track }}
      onChange={(event) => onChange(Number(event.currentTarget.value))}
    />
    <span className="tp-slider-readout">{readout}</span>
  </label>
);

type ContrastScoresProps = {
  root: Element;
  /** The scale's strip steps as CSS colors, in strip order. */
  colors: string[];
};

const score = (value: number): string =>
  value >= 10 ? value.toFixed(0) : value.toFixed(1);

/** Each step's contrast against white, lined up under the hue's strip. */
const ContrastScores = ({ root, colors }: ContrastScoresProps) => {
  const hexes = useMemo(() => cssColorsToHex(root, colors), [root, colors]);
  const white = "#ffffff";

  return (
    <div className="tp-scores">
      <span className="tp-slider-label">WCAG 2</span>
      <span className="tp-score-row">
        {hexes.map((hex, index) => (
          <span key={stripSteps[index]}>{score(wcagRatio(hex, white))}</span>
        ))}
      </span>
      <span className="tp-slider-label">APCA</span>
      <span className="tp-score-row">
        {hexes.map((hex, index) => (
          <span key={stripSteps[index]}>
            {apcaContrast(hex, white).toFixed(0)}
          </span>
        ))}
      </span>
      <p className="tp-note">
        Each step against white. WCAG 2 AA pass: 4.5 for text, 3 for large text
        and UI.
        <br />
        APCA has no official pass yet. Its guide: 75 body text, 60 large text.
      </p>
    </div>
  );
};

type HueEditorProps = {
  root: Element;
  stepColors: string[];
  hueName: HueName;
  solid: string;
  tune: HueTune;
  space: ColorSpace;
  onChange: (tune: HueTune) => void;
};

const HueEditor = ({
  root,
  stepColors,
  hueName,
  solid,
  tune,
  space,
  onChange,
}: HueEditorProps) => {
  const chromaLabel = space === "hsl" ? "Saturation" : "Chroma";
  /** A grey scale has no chroma to multiply, so its slider adds chroma. */
  const startsGrey = hueName === "neutral";
  const trackFor = (values: number[], toTune: (value: number) => HueTune) =>
    gradient(values.map((value) => tunedColor(solid, toTune(value), space)));

  return (
    <div className="tp-editor">
      <TuneSlider
        label="Lightness"
        readout={signed(tune.lightness, 3)}
        value={tune.lightness}
        min={-0.3}
        max={0.3}
        step={0.005}
        track={trackFor(spread(-0.3, 0.3, 7), (lightness) => ({
          ...tune,
          lightness,
        }))}
        onChange={(lightness) => onChange({ ...tune, lightness })}
      />
      {startsGrey ? (
        <TuneSlider
          label={chromaLabel}
          readout={signed(tune.chromaAdd, 3)}
          value={tune.chromaAdd}
          min={0}
          max={0.06}
          step={0.001}
          track={trackFor(spread(0, 0.06, 5), (chromaAdd) => ({
            ...tune,
            chromaAdd,
          }))}
          onChange={(chromaAdd) => onChange({ ...tune, chromaAdd })}
        />
      ) : (
        <TuneSlider
          label={chromaLabel}
          readout={`×${tune.chroma.toFixed(2)}`}
          value={tune.chroma}
          min={0}
          max={2}
          step={0.01}
          track={trackFor(spread(0, 2, 7), (chroma) => ({ ...tune, chroma }))}
          onChange={(chroma) => onChange({ ...tune, chroma })}
        />
      )}
      <TuneSlider
        label="Hue"
        readout={`${signed(tune.hue, 0)}°`}
        value={tune.hue}
        min={startsGrey ? 0 : -180}
        max={startsGrey ? 360 : 180}
        step={1}
        track={trackFor(
          spread(startsGrey ? 0 : -180, startsGrey ? 360 : 180, 13),
          (hue) => ({
            ...tune,
            hue,
            chromaAdd: startsGrey ? Math.max(tune.chromaAdd, 0.03) : 0,
          }),
        )}
        onChange={(hue) => onChange({ ...tune, hue })}
      />
      <ContrastScores root={root} colors={stepColors} />
      <button
        className="tp-link"
        type="button"
        disabled={isDefaultHueTune(tune)}
        onClick={() => onChange({ ...defaultHueTune })}
      >
        Reset {hueLabels[hueName].toLowerCase()}
      </button>
    </div>
  );
};

type ColorPanelProps = {
  root: Element;
  palettes: string[];
  palette: string;
  onPaletteChange: (palette: string) => void;
  space: ColorSpace;
  onSpaceChange: (space: ColorSpace) => void;
  scales: ScaleColors;
  tunes: Record<HueName, HueTune>;
  onTuneChange: (hueName: HueName, tune: HueTune) => void;
  /** Puts the palette, the slider model and every hue back to the defaults. */
  onReset: () => void;
  canReset: boolean;
};

export const ColorPanel = ({
  root,
  palettes,
  palette,
  onPaletteChange,
  space,
  onSpaceChange,
  scales,
  tunes,
  onTuneChange,
  onReset,
  canReset,
}: ColorPanelProps) => {
  const [openHue, setOpenHue] = useState<HueName | null>(null);

  return (
    <section className="tp-colors">
      <label className="tp-field">
        <span className="tp-field-label">Palette</span>
        <select
          className="tp-select"
          value={palette}
          onChange={(event) => onPaletteChange(event.currentTarget.value)}
        >
          {palettes.map((name) => (
            <option key={name} value={name}>
              {paletteLabel(name)}
            </option>
          ))}
        </select>
      </label>
      <div className="tp-field">
        <span className="tp-field-label">Sliders</span>
        <span className="tp-segments" role="group" aria-label="Color model">
          {colorSpaces.map((name) => (
            <button
              key={name}
              className="tp-segment"
              type="button"
              aria-pressed={space === name}
              onClick={() => onSpaceChange(name)}
            >
              {spaceLabels[name]}
            </button>
          ))}
        </span>
      </div>

      {hueNames.map((hueName) => {
        const tune = tunes[hueName];
        const scale = scales[hueName];
        const isOpen = openHue === hueName;
        return (
          <div key={hueName} className="tp-hue" data-open={isOpen}>
            <button
              className="tp-hue-row"
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpenHue(isOpen ? null : hueName)}
            >
              <span className="tp-hue-name">
                {hueLabels[hueName]}
                {isDefaultHueTune(tune) ? null : (
                  <span className="tp-dot" title="Changed" />
                )}
              </span>
              <span className="tp-strip">
                {stripSteps.map((step) => (
                  <span
                    key={step}
                    className="tp-strip-step"
                    style={{
                      background: tunedColor(
                        scale[colorVariable(hueName, step)] ?? "transparent",
                        tune,
                        space,
                      ),
                    }}
                  />
                ))}
              </span>
            </button>
            {isOpen ? (
              <HueEditor
                root={root}
                stepColors={stripSteps.map((step) =>
                  tunedColor(
                    scale[colorVariable(hueName, step)] ?? "transparent",
                    tune,
                    space,
                  ),
                )}
                hueName={hueName}
                solid={scale[colorVariable(hueName, solidStep)] ?? "#808080"}
                tune={tune}
                space={space}
                onChange={(next) => onTuneChange(hueName, next)}
              />
            ) : null}
          </div>
        );
      })}
      <button
        className="tp-link tp-reset-all"
        type="button"
        disabled={!canReset}
        onClick={onReset}
      >
        Reset all colors
      </button>
    </section>
  );
};
