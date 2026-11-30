/**
 * Colours derived from a token type's display colour, and the colours used
 * where a type carries none.
 *
 * Nodes and arcs that carry a type's colour take their values from here, so
 * that the derivations for related roles sit together.
 */

import {
  tokenColor,
  type ColorScale,
  tokenVar,
} from "../../../shared/token-color";

const UNTYPED_PLACE_FILL = "var(--colors-neutral-s10)";
const UNTYPED_MINI_MAP_PLACE_FILL = "var(--colors-neutral-s120)";
const UNTYPED_ARC_STROKE = "var(--colors-neutral-s90)";

/** The design system's hue scales, with the hue angle each sits nearest. */
const hueScales = [
  ["red", 0],
  ["orange", 28],
  ["yellow", 50],
  ["green", 140],
  ["blue", 210],
  ["purple", 265],
  ["pink", 325],
  ["red", 360],
] as const;

/**
 * The design system scale nearest to a display colour: its hue picks the
 * scale, and a colour with almost no saturation is neutral. A type's colour
 * is then drawn from that scale's steps, so it follows the palette.
 */
const scaleFor = (typeColor: string): ColorScale => {
  const hex = typeColor.replace("#", "");
  const full =
    hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  const red = Number.parseInt(full.slice(0, 2), 16) / 255;
  const green = Number.parseInt(full.slice(2, 4), 16) / 255;
  const blue = Number.parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const range = max - min;
  if (!Number.isFinite(range) || range < 0.08) {
    return "neutral";
  }
  const sixth =
    max === red
      ? ((green - blue) / range + 6) % 6
      : max === green
        ? (blue - red) / range + 2
        : (red - green) / range + 4;
  const hue = sixth * 60;
  let nearest: ColorScale = "neutral";
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const [name, angle] of hueScales) {
    const distance = Math.abs(hue - angle);
    if (distance < nearestDistance) {
      nearest = name;
      nearestDistance = distance;
    }
  }
  return nearest;
};

const step = (typeColor: string, stepName: string): string =>
  `var(--colors-${scaleFor(typeColor)}-${stepName})`;

export const placeBorderColor = (
  typeColor: string | undefined,
): string | undefined => (typeColor ? step(typeColor, "s100") : undefined);

export const placeFillColor = (typeColor: string | undefined): string =>
  typeColor ? step(typeColor, "s40") : UNTYPED_PLACE_FILL;

export const miniMapPlaceFillColor = (typeColor: string | undefined): string =>
  typeColor ? step(typeColor, "s80") : UNTYPED_MINI_MAP_PLACE_FILL;

export const arcStrokeColor = (typeColor: string | undefined): string =>
  typeColor ? step(typeColor, "s100") : UNTYPED_ARC_STROKE;

/** The colour of the glyph that stands for a type in a list. */
export const typeGlyphColor = (typeColor: string | undefined): string =>
  typeColor ? step(typeColor, "s90") : UNTYPED_ARC_STROKE;

/**
 * A type's colour for a canvas-drawn chart, which needs a resolved colour
 * rather than a CSS variable.
 */
export const typeSeriesColor = (typeColor: string): string =>
  tokenColor(scaleFor(typeColor), "s90");

/** A type's series color as a token reference, for a color that is stored. */
export const typeSeriesVar = (typeColor: string): string =>
  tokenVar(scaleFor(typeColor), "s90");
