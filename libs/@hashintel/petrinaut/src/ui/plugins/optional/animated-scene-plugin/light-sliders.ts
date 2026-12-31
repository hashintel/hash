/**
 * The light of a scene as the sliders the editor shows for it. Each slider
 * counts in whole steps, so that the look's own light is one of them.
 */
import { lightLimits, lightPresets } from "./scene-light";

import type { VisualizerLightSlider } from "../../plugin-visualizer";
import type { LightBase, SceneLight } from "./scene-light";

const percent = (value: number) => `${value}%`;
const turned = (value: number) =>
  value === 0 ? "0°" : `${value > 0 ? "+" : "−"}${Math.abs(value)}°`;

/** The sliders for `light`, whose key light the look sets as `base` says. */
export const lightSliders = (
  light: SceneLight,
  base: LightBase,
): VisualizerLightSlider[] => {
  const limits = lightLimits[base.limits];
  const strength = Math.round(light.strength * 100);
  const fill = Math.round(light.fill * 100);
  const warmth = Math.round(light.warmth * 100);
  const haze = Math.round(light.haze * 100);
  // Whole degrees from the look's height, within the limits of its light.
  // The look's own height is always a step, even where it lies outside them.
  const lowest = Math.min(0, Math.ceil(limits.lowest - base.height));
  const highest = Math.max(0, Math.floor(limits.highest - base.height));
  const height = Math.min(highest, Math.max(lowest, light.height));
  // Light turned under open sky can be more than sun through windows takes.
  const turn = Math.min(limits.turn, Math.max(-limits.turn, light.turn));
  return [
    // No slider goes below half the look's light, so the scene never goes dark.
    {
      id: "strength",
      label: "Strength",
      value: strength,
      min: 50,
      max: 200,
      step: 5,
      text: percent(strength),
    },
    {
      id: "fill",
      label: "Fill",
      value: fill,
      min: 60,
      max: 200,
      step: 5,
      text: percent(fill),
    },
    {
      id: "warmth",
      label: "Warmth",
      value: warmth,
      min: -100,
      max: 100,
      step: 5,
      text:
        warmth === 0
          ? "Neutral"
          : `${warmth > 0 ? "Warm" : "Cool"} ${Math.abs(warmth)}%`,
    },
    {
      id: "turn",
      label: "Direction",
      value: turn,
      min: -limits.turn,
      max: limits.turn,
      step: 5,
      text: turned(turn),
    },
    {
      id: "height",
      label: "Height",
      value: height,
      min: lowest,
      max: highest,
      step: 1,
      text: `${Math.round(base.height + height)}° up`,
    },
    {
      id: "haze",
      label: "Haze",
      value: haze,
      min: 0,
      max: 100,
      step: 5,
      text: haze === 0 ? "Off" : percent(haze),
    },
  ];
};

const moved = (light: SceneLight, id: string, value: number): SceneLight => {
  switch (id) {
    case "strength":
    case "fill":
    case "warmth":
    case "haze":
      return { ...light, [id]: value / 100 };
    case "turn":
    case "height":
      return { ...light, [id]: value };
    default:
      return light;
  }
};

/** `light` with the slider `id` at `value`, named for the preset it comes back to, if any. */
export const withSlider = (
  light: SceneLight,
  id: string,
  value: number,
): SceneLight => {
  const next = moved(light, id, value);
  const keys = [
    "strength",
    "fill",
    "warmth",
    "turn",
    "height",
    "haze",
  ] as const;
  return (
    lightPresets.find((preset) =>
      keys.every((key) => preset[key] === next[key]),
    ) ?? { ...next, preset: null }
  );
};
