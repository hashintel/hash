/**
 * Color token generator.
 *
 * Emits each palette in `paletteSources` as a solid scale (`s*`) and a matching
 * alpha scale (`a*`), both in OKLCH, in light and dark mode. An alpha step is
 * the most transparent color that renders as its solid step over the mode's
 * surface. Each solid step of an accent palette also carries an `fg` token, the
 * text color to use on it.
 * Semantic tokens (bg, fg, bd) are composed per palette for colorPalette support.
 *
 * Run with: tsx scripts/generate-colors.ts
 */

import fs from "node:fs";
import { join } from "node:path";

import Color from "colorjs.io";

import { withSemantics, type PaletteKind } from "../src/preset/tokens/utils";

const OUTPUT_DIR = "src/preset/tokens/gen/colors";
const BARREL_FILE_PATH = "src/preset/tokens/gen/colors.gen.ts";

type PaletteSource = {
  name: string;
  kind: PaletteKind;
  /** Solid token name to hex, lightest first. */
  solids: Record<`s${string}`, string>;
};

const paletteSources: readonly PaletteSource[] = [
  {
    name: "blue",
    kind: "normal",
    solids: {
      s20: "#cfe1ff",
      s30: "#94bcff",
      s40: "#5594ff",
      s50: "#166cff",
      s60: "#003ca3",
      s70: "#00225c",
    },
  },
  {
    name: "green",
    kind: "normal",
    solids: {
      s20: "#b1ecae",
      s30: "#66d561",
      s40: "#28b721",
      s50: "#20931b",
      s60: "#104b0e",
      s70: "#082707",
    },
  },
  {
    name: "yellow",
    kind: "bright",
    solids: {
      s20: "#ffe085",
      s30: "#f5b600",
      s40: "#cc9800",
      s50: "#a37a00",
      s60: "#5c4400",
      s70: "#332600",
    },
  },
  {
    name: "orange",
    kind: "bright",
    solids: {
      s20: "#ffe0cf",
      s30: "#ffba94",
      s40: "#ff9055",
      s50: "#ff6716",
      s60: "#a33900",
      s70: "#5c2000",
    },
  },
  {
    name: "red",
    kind: "normal",
    solids: {
      s20: "#ffcfd2",
      s30: "#ff949a",
      s40: "#ff555e",
      s50: "#ff1621",
      s60: "#a30008",
      s70: "#5c0005",
    },
  },
  {
    name: "pink",
    kind: "normal",
    solids: {
      s20: "#ffcfec",
      s30: "#ff94d4",
      s40: "#ff55bb",
      s50: "#ff16a2",
      s60: "#a30062",
      s70: "#5c0037",
    },
  },
  {
    name: "purple",
    kind: "normal",
    solids: {
      s20: "#efcfff",
      s30: "#db94ff",
      s40: "#c655ff",
      s50: "#b116ff",
      s60: "#6d00a3",
      s70: "#3d005c",
    },
  },
  {
    name: "neutral",
    kind: "neutral",
    solids: {
      s05: "#fdfdfe",
      s10: "#fafbfc",
      s15: "#f9fafb",
      s20: "#f3f4f6",
      s30: "#eef0f2",
      s40: "#cbcfd7",
      s50: "#b4bac5",
      s60: "#838b9a",
      s70: "#798191",
      s80: "#4a5565",
      s90: "#101828",
    },
  },
];

type ColorTokens = Record<string, unknown>;
type ColorPalette = { name: string; tokens: ColorTokens };

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getSrgbChannel(color: Color, channel: "r" | "g" | "b"): number {
  return color.srgb[channel] ?? 0;
}

function toRgba(color: Color): string {
  const r = clamp(Math.round(getSrgbChannel(color, "r") * 255), 0, 255);
  const g = clamp(Math.round(getSrgbChannel(color, "g") * 255), 0, 255);
  const b = clamp(Math.round(getSrgbChannel(color, "b") * 255), 0, 255);
  const a = clamp(Math.round(color.alpha * 1000) / 1000, 0, 1);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function interpolateColorRgba(colorA: string, colorB: string): string {
  let a: Color;
  const b = new Color(colorB);

  if (colorA === "transparent" || colorA === "rgba(0, 0, 0, 0)") {
    a = new Color(b);
    a.alpha = 0;
  } else {
    a = new Color(colorA);
  }

  const mid = a.mix(b, 0.5, { space: "oklch" });
  return toRgba(mid);
}

function extrapolateColorRgba(colorA: string, colorB: string): string {
  const a = new Color(colorA);
  const b = new Color(colorB);

  const aOklch = a.to("oklch");
  const bOklch = b.to("oklch");

  const dL = bOklch.get("l") - aOklch.get("l");
  const dC = bOklch.get("c") - aOklch.get("c");
  const hA = aOklch.get("h") || 0;
  const hB = bOklch.get("h") || 0;
  const dH = hB - hA;
  const dAlpha = b.alpha - a.alpha;

  const result = new Color("oklch", [
    clamp(bOklch.get("l") + dL, 0, 1),
    Math.max(0, bOklch.get("c") + dC),
    (hB + dH) % 360,
  ]);
  result.alpha = clamp(b.alpha + dAlpha, 0, 1);

  return toRgba(result);
}

/**
 * How far, in 8-bit levels, an alpha color's unrounded blend over its backdrop
 * may sit from its solid. The slack keeps renderers that blend in float and
 * renderers that round the color to 8 bits first on the same result.
 */
const maxBlendError = 0.25;

/**
 * Light-mode lightness to dark-mode lightness, in OKLCH. Each pair is the mean
 * lightness of one Radix Colors step in its light and its dark scale, taken
 * over gray, blue, green, yellow, orange, red, pink and purple. The accent
 * steps 9 and 10 are left out: Radix holds them fixed between modes rather
 * than mapping them by tone. White and black map to each other.
 */
const darkLightnessStops: readonly Stop[] = [
  { at: 1, value: [0] },
  { at: 0.993, value: [0.187] },
  { at: 0.982, value: [0.21] },
  { at: 0.959, value: [0.262] },
  { at: 0.932, value: [0.301] },
  { at: 0.901, value: [0.341] },
  { at: 0.864, value: [0.388] },
  { at: 0.815, value: [0.451] },
  { at: 0.748, value: [0.533] },
  { at: 0.549, value: [0.794] },
  { at: 0.326, value: [0.918] },
  { at: 0, value: [1] },
];

/** The surface each mode's alpha scale is matched against. */
const modes = [
  { condition: "_light", backdrop: 255 },
  { condition: "_dark", backdrop: 0 },
] as const;

type Stop = { at: number; value: number[] };

/** A color as whole 8-bit sRGB levels, `alpha` included. */
type Levels = { channels: number[]; alpha: number };

const srgbChannels = (color: Color): number[] =>
  color.to("srgb").coords.map((channel) => channel ?? 0);

const toLevels = (color: Color): number[] =>
  srgbChannels(color).map((channel) =>
    clamp(Math.round(channel * 255), 0, 255),
  );

const fromLevels = (channels: number[]): Color => {
  const [red = 0, green = 0, blue = 0] = channels;
  return new Color("srgb", [red / 255, green / 255, blue / 255]);
};

/** The WCAG 2 contrast ratio between two colors, from 1 to 21. */
const contrast = (a: number[], b: number[]): number =>
  fromLevels(a).contrast(fromLevels(b), "WCAG21");

const formatNumber = (value: number, decimals: number): string =>
  String(Number(value.toFixed(decimals)));

/** Serialises with enough decimals to convert back to the same 8-bit levels. */
const toOklch = ({ channels, alpha }: Levels): string => {
  const [lightness = 0, chroma = 0, hue = 0] = fromLevels(channels)
    .to("oklch")
    .coords.map((coord) => coord ?? 0);
  const roundedChroma = formatNumber(chroma, 5);
  // An achromatic color has no meaningful hue.
  const roundedHue = roundedChroma === "0" ? "0" : formatNumber(hue, 3);
  const opacity = alpha < 255 ? ` / ${formatNumber(alpha / 255, 4)}` : "";

  return `oklch(${formatNumber(lightness, 5)} ${roundedChroma} ${roundedHue}${opacity})`;
};

/** Interpolates linearly between the stops either side of `at`; stops descend. */
const sample = (stops: readonly Stop[], at: number): number[] => {
  const above = stops.findLast((stop) => stop.at >= at) ?? stops[0];
  const below = stops.find((stop) => stop.at <= at) ?? stops.at(-1);
  if (!above || !below) {
    throw new Error("Cannot sample an empty list of stops");
  }

  const span = above.at - below.at;
  const progress = span === 0 ? 0 : (above.at - at) / span;

  return above.value.map(
    (from, index) => from + ((below.value[index] ?? from) - from) * progress,
  );
};

/**
 * Returns the dark-mode counterpart of any of a palette's light-mode solids.
 * The palette's ramp, from white through its solids to black, is resampled at
 * the solid's dark-mode lightness, so a dark color keeps the hue and chroma the
 * palette has at that lightness.
 */
const darkMapper = (lightSolids: number[][]) => {
  const ramp: Stop[] = [
    { at: 1, value: [0, 0] },
    ...lightSolids.map((solid) => {
      const [lightness = 0, a = 0, b = 0] =
        fromLevels(solid).to("oklab").coords;
      return { at: lightness ?? 0, value: [a ?? 0, b ?? 0] };
    }),
    { at: 0, value: [0, 0] },
  ];

  if (ramp.some((stop, index) => stop.at >= (ramp[index - 1]?.at ?? 2))) {
    throw new Error("Palette solids must run from lightest to darkest");
  }

  return (lightSolid: number[]): number[] => {
    const [lightness] = fromLevels(lightSolid).to("oklab").coords;
    const [darkLightness = 0] = sample(darkLightnessStops, lightness ?? 0);
    const [a = 0, b = 0] = sample(ramp, darkLightness);

    return toLevels(
      new Color("oklab", [darkLightness, a, b]).toGamut({ space: "srgb" }),
    );
  };
};

/**
 * The most transparent color, at an alpha of `minAlpha` or more, that renders
 * as `solid` over a white (255) or black (0) `backdrop`. A solid with a channel
 * at the far end from the backdrop has no such color short of itself, fully
 * opaque.
 */
const overBackdrop = (
  solid: number[],
  backdrop: number,
  minAlpha: number,
): Levels => {
  const lowestAlpha = Math.max(
    minAlpha,
    ...solid.map((channel) => Math.abs(channel - backdrop)),
  );

  for (let alpha = lowestAlpha; alpha < 255; alpha++) {
    const fits = solid.map((channel) => {
      const exact = backdrop + ((channel - backdrop) * 255) / alpha;
      const level = Math.round(exact);
      return { level, blendError: (Math.abs(level - exact) * alpha) / 255 };
    });

    if (fits.every(({ blendError }) => blendError <= maxBlendError)) {
      return { channels: fits.map(({ level }) => level), alpha };
    }
  }

  return { channels: solid, alpha: 255 };
};

/**
 * Throws unless `value` renders as `solid` over `backdrop`, whether the
 * renderer blends in float or rounds the color to 8 bits first.
 */
const assertRendersAs = (
  token: string,
  value: string,
  solid: number[],
  backdrop: number,
): void => {
  const color = new Color(value);
  const alpha = Math.round(color.alpha * 255);
  const renderings = [
    srgbChannels(color).map((channel) =>
      Math.round(color.alpha * channel * 255 + (1 - color.alpha) * backdrop),
    ),
    toLevels(color).map((level) =>
      Math.round((level * alpha + backdrop * (255 - alpha)) / 255),
    ),
  ];

  for (const rendered of renderings) {
    if (rendered.join() !== solid.join()) {
      throw new Error(
        `${token} ${value} renders as rgb(${rendered.join(", ")}) over rgb(${backdrop}, ${backdrop}, ${backdrop}), expected rgb(${solid.join(", ")})`,
      );
    }
  }
};

/**
 * Generate the solid and alpha scales for a palette, in light and dark mode.
 * An alpha step renders as its solid step over the mode's backdrop. Alpha never
 * falls along a scale, so a step nearer the backdrop is at least as transparent
 * as every step further from it.
 *
 * Each solid step of an accent palette nests an `fg` token for text on it:
 * `white` or the palette's last step, whichever has the higher WCAG contrast
 * ratio against the step in that mode. Both candidates flip in dark mode, so
 * one is always light and the other dark.
 */
const generateBaseTokens = ({
  name,
  kind,
  solids,
}: PaletteSource): ColorTokens => {
  const lightSolids = Object.values(solids).map((hex) =>
    toLevels(new Color(hex)),
  );
  const toDark = darkMapper(lightSolids);
  const inkKey = Object.keys(solids).at(-1);
  const lightInk = lightSolids.at(-1) ?? [];
  const ink = { _light: lightInk, _dark: toDark(lightInk) };
  const lowestAlpha = { _light: 0, _dark: 0 };
  const tokens: ColorTokens = {};

  for (const [solidKey, hex] of Object.entries(solids)) {
    const alphaKey = `a${solidKey.slice(1)}`;
    const lightSolid = toLevels(new Color(hex));
    const solidValues: Record<string, string> = {};
    const alphaValues: Record<string, string> = {};
    const fgValues: Record<string, string> = {};

    for (const { condition, backdrop } of modes) {
      const solid = condition === "_dark" ? toDark(lightSolid) : lightSolid;
      const overlay = overBackdrop(solid, backdrop, lowestAlpha[condition]);
      lowestAlpha[condition] = overlay.alpha;

      const surface = [backdrop, backdrop, backdrop];
      fgValues[condition] =
        contrast(solid, ink[condition]) > contrast(solid, surface)
          ? `{colors.${name}.${inkKey}}`
          : "{colors.white}";

      const solidValue = toOklch({ channels: solid, alpha: 255 });
      const alphaValue = toOklch(overlay);
      assertRendersAs(
        `${name}.${solidKey} ${condition}`,
        solidValue,
        solid,
        backdrop,
      );
      assertRendersAs(
        `${name}.${alphaKey} ${condition}`,
        alphaValue,
        solid,
        backdrop,
      );

      solidValues[condition] = solidValue;
      alphaValues[condition] = alphaValue;
    }

    tokens[solidKey] =
      kind === "neutral"
        ? { value: solidValues }
        : { DEFAULT: { value: solidValues }, fg: { value: fgValues } };
    tokens[alphaKey] = { value: alphaValues };
  }

  return tokens;
};

const createColorPalette = (source: PaletteSource): ColorPalette => ({
  name: source.name,
  tokens: withSemantics(source.name, generateBaseTokens(source), source.kind),
});

const VALID_IDENTIFIER_RE = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/;

function tokenKeySortOrder(key: string): number {
  const alphaMatch = key.match(/^a(\d+)$/);
  if (alphaMatch) {
    return 20000 + Number(alphaMatch[1]);
  }
  const solidMatch = key.match(/^s(\d+)$/);
  if (solidMatch) {
    return 10000 + Number(solidMatch[1]);
  }
  return 30000;
}

/**
 * Format tokens as TypeScript object literal string.
 */
function formatTokensForOutput(tokens: ColorTokens): string {
  const formatValue = (value: unknown, sortKeys = false): string => {
    if (value === undefined) {
      return "undefined";
    }

    if (typeof value !== "object" || value === null) {
      return JSON.stringify(value) ?? "undefined";
    }

    if (Array.isArray(value)) {
      return `[${value.map((v) => formatValue(v)).join(", ")}]`;
    }

    let entries = Object.entries(value);
    if (sortKeys) {
      entries = entries.sort(
        ([a], [b]) => tokenKeySortOrder(a) - tokenKeySortOrder(b),
      );
    }
    const formatted = entries
      .map(([key, val]) => {
        const keyStr = VALID_IDENTIFIER_RE.test(key)
          ? key
          : JSON.stringify(key);
        return `${keyStr}: ${formatValue(val)}`;
      })
      .join(", ");

    return `{ ${formatted} }`;
  };

  return formatValue(tokens, true);
}

/**
 * Generate file content for a color palette.
 */
function generateFileContent(palette: ColorPalette): string {
  const tokens = formatTokensForOutput(palette.tokens);

  return `import { defineSemanticTokens } from "@pandacss/dev";

export const ${palette.name} = defineSemanticTokens.colors(${tokens});
`;
}

/**
 * Write a color palette file.
 */
function writeColorFile(palette: ColorPalette): void {
  const filePath = join(process.cwd(), OUTPUT_DIR, `${palette.name}.gen.ts`);
  const content = generateFileContent(palette);

  fs.writeFileSync(filePath, content, "utf8");
  console.log(`📄 Created ${palette.name}.gen.ts`);
}

/**
 * Generate black and white as mode-relative pole tokens: they invert in dark
 * mode (white ↔ black), matching the neutral scale's s00/a125 endpoints, so
 * "white" always means "the surface pole" and "black" "the ink pole".
 * Scales use a00-a120 with half-steps (a05, a15, ..., a115) interpolated in OKLCH.
 * Truly static shadows/scrims must use literal rgba values instead.
 */
function generateStaticColorTokens(): string {
  const alphas = [
    0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95,
  ];

  function buildAlphaScale(r: number, g: number, b: number): string[] {
    const values: string[] = [];
    for (let i = 0; i < alphas.length; i++) {
      const a = alphas[i]!;
      values.push(`rgba(${r}, ${g}, ${b}, ${a})`);

      if (i < alphas.length - 1) {
        const currentVal = `rgba(${r}, ${g}, ${b}, ${a})`;
        const nextVal = `rgba(${r}, ${g}, ${b}, ${alphas[i + 1]})`;
        values.push(
          interpolateColorRgba(a === 0 ? "transparent" : currentVal, nextVal),
        );
      }
    }

    // a125: extrapolate from a115 → a120 delta
    const lastIdx = alphas.length - 1;
    const a115Val = `rgba(${r}, ${g}, ${b}, ${alphas[lastIdx - 1]})`;
    const a120Val = `rgba(${r}, ${g}, ${b}, ${alphas[lastIdx]})`;
    const a115Mid = interpolateColorRgba(a115Val, a120Val);
    values.push(extrapolateColorRgba(a115Mid, a120Val));

    return values;
  }

  function buildSemanticLines(light: string[], dark: string[]): string {
    const lines: string[] = [];
    for (let i = 0; i < light.length; i++) {
      const key = `a${String(i * 5).padStart(2, "0")}`;
      lines.push(
        `  ${key}: { value: { _light: "${light[i]}", _dark: "${dark[i]}" } },`,
      );
    }
    return lines.join("\n");
  }

  const blackScale = buildAlphaScale(0, 0, 0);
  const whiteScale = buildAlphaScale(255, 255, 255);

  const blackLines = buildSemanticLines(blackScale, whiteScale);
  const whiteLines = buildSemanticLines(whiteScale, blackScale);

  return `import { defineSemanticTokens } from "@pandacss/dev";

const black = defineSemanticTokens.colors({
  DEFAULT: { value: { _light: "#000000", _dark: "#ffffff" } },
${blackLines}
});

const white = defineSemanticTokens.colors({
  DEFAULT: { value: { _light: "#ffffff", _dark: "#000000" } },
${whiteLines}
});

export const staticColors = { black, white };
`;
}

/**
 * Generate the barrel file that exports all colors.
 * Aliases are composed in main.ts, not generated here.
 */
function writeBarrelFile(colorNames: string[]): void {
  const filePath = join(process.cwd(), BARREL_FILE_PATH);

  const imports = colorNames
    .map((name) => `import { ${name} } from "./colors/${name}.gen";`)
    .join("\n");

  const staticImport = `import { staticColors } from "./colors/static.gen";`;

  const colorExports = colorNames.join(",\n  ");

  const content = `${imports}
${staticImport}

/** Color palettes: solid and alpha scales plus semantic tokens. */
export const palettes = {
  ${colorExports},
};

/** Black/white pole tokens (invert in dark mode) with alpha scales. */
export { staticColors };

/** Re-export individual palettes for direct import. */
export { ${colorExports} };
`;

  fs.writeFileSync(filePath, content, "utf8");
  console.log(`📄 Created colors.gen.ts (barrel file)`);
}

/**
 * Write static colors file.
 */
function writeStaticColorsFile(): void {
  const filePath = join(process.cwd(), OUTPUT_DIR, "static.gen.ts");
  const content = generateStaticColorTokens();

  fs.writeFileSync(filePath, content, "utf8");
  console.log(`📄 Created static.gen.ts`);
}

/**
 * Main entry point.
 */
function main(): void {
  console.log("🎨 Generating color tokens...\n");

  const palettes = paletteSources.map(createColorPalette);

  const outputPath = join(process.cwd(), OUTPUT_DIR);
  fs.rmSync(outputPath, { recursive: true, force: true });
  fs.mkdirSync(outputPath, { recursive: true });

  // Generate static colors (black, white)
  writeStaticColorsFile();

  // Generate semantic color palettes
  console.log(`\n📦 Generating ${palettes.length} color palettes:`);
  palettes.forEach(writeColorFile);

  // Generate barrel file
  console.log("\n📦 Generating barrel file:");
  writeBarrelFile(palettes.map((p) => p.name));

  console.log(`\n✅ Generated ${palettes.length} color palettes`);
}

main();
