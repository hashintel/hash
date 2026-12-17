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
      s10: "#f3f7ff",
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
      s10: "#ebfcea",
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
      s10: "#fff6db",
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
    kind: "normal",
    solids: {
      s10: "#fff7f3",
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
      s10: "#fff3f4",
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
      s10: "#fff3fa",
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
      s10: "#fbf3ff",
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

/** From this step up, an accent step's `fg` token is always `white`. */
const firstWhiteFgStep = 50;

/**
 * Degrees added to the OKLCH hue of every neutral step, in either direction,
 * before its dark-mode and alpha steps are derived. Neutral has little chroma
 * and each solid is rounded to 8-bit sRGB, so a small shift moves nothing.
 */
const neutralHueShift = 15;

/**
 * Multiplies the OKLCH chroma of every neutral step, at the same point: 0 gives
 * pure greys and 1 leaves the palette as listed.
 */
const neutralChromaMultiplier = 1;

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

/**
 * Rotates the OKLCH hue of `color` by `hueShift` degrees and multiplies its
 * chroma by `chromaMultiplier`, keeping its lightness. A result outside sRGB
 * loses chroma until it fits.
 */
const retint = (
  color: Color,
  hueShift: number,
  chromaMultiplier: number,
): Color => {
  if (hueShift === 0 && chromaMultiplier === 1) {
    return color;
  }
  const [lightness, chroma, hue] = color.to("oklch").coords;
  return new Color("oklch", [
    lightness ?? 0,
    (chroma ?? 0) * Math.max(chromaMultiplier, 0),
    (hue ?? 0) + hueShift,
  ]).toGamut({ space: "srgb" });
};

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
 * Each solid step of an accent palette nests an `fg` token for text on it.
 * From `s50` up it is `white`. Below that it is `white` or the palette's last
 * step, whichever has the higher WCAG contrast ratio against the step in that
 * mode. Both candidates flip in dark mode, so one is always light and the
 * other dark.
 */
const generateBaseTokens = ({
  name,
  kind,
  solids,
}: PaletteSource): ColorTokens => {
  const isNeutral = kind === "neutral";
  const toLightSolid = (hex: string): number[] =>
    toLevels(
      retint(
        new Color(hex),
        isNeutral ? neutralHueShift : 0,
        isNeutral ? neutralChromaMultiplier : 1,
      ),
    );
  const lightSolids = Object.values(solids).map(toLightSolid);
  const toDark = darkMapper(lightSolids);
  const inkKey = Object.keys(solids).at(-1);
  const lightInk = lightSolids.at(-1) ?? [];
  const ink = { _light: lightInk, _dark: toDark(lightInk) };
  const lowestAlpha = { _light: 0, _dark: 0 };
  const tokens: ColorTokens = {};

  for (const [solidKey, hex] of Object.entries(solids)) {
    const alphaKey = `a${solidKey.slice(1)}`;
    const lightSolid = toLightSolid(hex);
    const solidValues: Record<string, string> = {};
    const alphaValues: Record<string, string> = {};
    const fgValues: Record<string, string> = {};

    for (const { condition, backdrop } of modes) {
      const solid = condition === "_dark" ? toDark(lightSolid) : lightSolid;
      const overlay = overBackdrop(solid, backdrop, lowestAlpha[condition]);
      lowestAlpha[condition] = overlay.alpha;

      const surface = [backdrop, backdrop, backdrop];
      fgValues[condition] =
        Number(solidKey.slice(1)) < firstWhiteFgStep &&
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
 * Generate the pole tokens. `white` is the surface: pure white, and pure
 * black in dark mode. `black` is the ink: the darkest neutral step, which
 * inverts with the neutral scale. `pureBlack` is true black, inverting to
 * white, for the rare case where the neutral ink is not dark enough.
 * Truly static shadows/scrims must use literal rgba values instead.
 */
function generateStaticColorTokens(): string {
  const neutral = paletteSources.find(({ kind }) => kind === "neutral");
  const darkestNeutral = Object.keys(neutral?.solids ?? {}).at(-1);
  if (!neutral || !darkestNeutral) {
    throw new Error("black needs a neutral palette to point at");
  }

  const pureWhite = toOklch({ channels: [255, 255, 255], alpha: 255 });
  const pureBlack = toOklch({ channels: [0, 0, 0], alpha: 255 });

  return `import { defineSemanticTokens } from "@pandacss/dev";

export const staticColors = defineSemanticTokens.colors({
  white: { value: { _light: "${pureWhite}", _dark: "${pureBlack}" } },
  black: { value: "{colors.${neutral.name}.${darkestNeutral}}" },
  pureBlack: { value: { _light: "${pureBlack}", _dark: "${pureWhite}" } },
});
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

/** The white, black and pureBlack pole tokens, which invert in dark mode. */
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
