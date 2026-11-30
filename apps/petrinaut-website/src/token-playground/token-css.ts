/**
 * Turns a recipe into CSS that overrides the design system's token variables
 * inside `.petrinaut-root`, and resolves the overridden colors back to hex.
 */

import {
  defaultHueTune,
  hueNames,
  isDefaultHueTune,
  type HueName,
  type HueTune,
  type Recipe,
} from "./recipe";

const rootSelector = ".petrinaut-root";

const stepNumbers = Array.from({ length: 26 }, (_, index) =>
  String(index * 5).padStart(2, "0"),
);
const colorSteps = [
  ...stepNumbers.map((step) => `s${step}`),
  ...stepNumbers.map((step) => `a${step}`),
];

const fontSizeNames = [
  "xxs",
  "xs",
  "sm",
  "base",
  "lg",
  "xl",
  "2xl",
  "3xl",
  "4xl",
] as const;

export type BaseTokens = {
  /** Token variable name to the value the design system declares for it. */
  colors: Record<HueName, Record<string, string>>;
  /** Each hue's solid step (`s90`) as hex: the color its swatch starts on. */
  solids: Record<HueName, string>;
  fontSizes: Record<string, string>;
  fontWeights: { normal: number; medium: number; semibold: number };
};

const readNumber = (
  style: CSSStyleDeclaration,
  name: string,
  fallback: number,
) => {
  const parsed = Number.parseFloat(style.getPropertyValue(name));
  return Number.isFinite(parsed) ? parsed : fallback;
};

const toHexByte = (value: number): string =>
  Math.round(value).toString(16).padStart(2, "0");

/**
 * Resolves CSS colors to the hex the browser paints for them, by painting
 * each on a canvas. Alpha colors are rounded to 8-bit channels. The colors
 * may reference the root's token variables.
 */
export const cssColorsToHex = (root: Element, colors: string[]): string[] => {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return [];
  }

  const probe = document.createElement("span");
  probe.style.display = "none";
  root.append(probe);

  const resolved = colors.map((color) => {
    probe.style.color = "";
    probe.style.color = color;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = window.getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    const [red = 0, green = 0, blue = 0, alpha = 255] = context.getImageData(
      0,
      0,
      1,
      1,
    ).data;
    return `#${toHexByte(red)}${toHexByte(green)}${toHexByte(blue)}${alpha === 255 ? "" : toHexByte(alpha)}`;
  });

  probe.remove();
  return resolved;
};

const solidName = (hueName: HueName): string => `--colors-${hueName}-s90`;

/** A base color with a hue's adjustment applied, as a CSS color. */
export const tunedColor = (baseValue: string, tune: HueTune): string =>
  `oklch(from ${baseValue} clamp(0, calc(l + ${tune.lightness}), 1) calc(c * ${tune.chroma} + ${tune.chromaAdd}) calc(h + ${tune.hue}))`;

/**
 * Reads the design system's own values from the root element. Call it while
 * no override stylesheet is applied.
 */
export const readBaseTokens = (root: Element): BaseTokens => {
  const style = window.getComputedStyle(root);

  const colors = {} as Record<HueName, Record<string, string>>;
  for (const hueName of hueNames) {
    const steps: Record<string, string> = {};
    for (const step of colorSteps) {
      const name = `--colors-${hueName}-${step}`;
      const value = style.getPropertyValue(name).trim();
      if (value !== "") {
        steps[name] = value;
      }
    }
    colors[hueName] = steps;
  }

  const fontSizes: Record<string, string> = {};
  for (const sizeName of fontSizeNames) {
    const name = `--font-sizes-${sizeName}`;
    const value = style.getPropertyValue(name).trim();
    if (value !== "") {
      fontSizes[name] = value;
    }
  }

  const solids = {} as Record<HueName, string>;
  const solidHexes = cssColorsToHex(
    root,
    hueNames.map((hueName) => colors[hueName][solidName(hueName)] ?? "#808080"),
  );
  hueNames.forEach((hueName, index) => {
    solids[hueName] = solidHexes[index] ?? "#808080";
  });

  return {
    colors,
    solids,
    fontSizes,
    fontWeights: {
      normal: readNumber(style, "--font-weights-normal", 400),
      medium: readNumber(style, "--font-weights-medium", 500),
      semibold: readNumber(style, "--font-weights-semibold", 600),
    },
  };
};

export const findTokenRoot = (): Element | null =>
  document.querySelector(rootSelector);

/** The CSS declarations a recipe adds, as name and value pairs. */
export const recipeDeclarations = (
  recipe: Recipe,
  base: BaseTokens,
  defaults: Recipe,
): [name: string, value: string][] => {
  const declarations: [string, string][] = [];

  for (const hueName of hueNames) {
    const tune = recipe.colors[hueName];
    if (isDefaultHueTune(tune)) {
      continue;
    }
    for (const [name, baseValue] of Object.entries(base.colors[hueName])) {
      declarations.push([name, tunedColor(baseValue, tune)]);
    }
  }

  if (recipe.type.size !== 1) {
    for (const [name, baseValue] of Object.entries(base.fontSizes)) {
      declarations.push([name, `calc(${baseValue} * ${recipe.type.size})`]);
    }
  }
  if (recipe.type.leading !== 1) {
    declarations.push(["--leading-factor", String(recipe.type.leading)]);
  }
  if (recipe.type.tracking !== 0) {
    declarations.push(["letter-spacing", `${recipe.type.tracking}em`]);
  }
  if (recipe.type.weightNormal !== defaults.type.weightNormal) {
    declarations.push([
      "--font-weights-normal",
      String(recipe.type.weightNormal),
    ]);
  }
  if (recipe.type.weightMedium !== defaults.type.weightMedium) {
    declarations.push([
      "--font-weights-medium",
      String(recipe.type.weightMedium),
    ]);
  }
  if (recipe.type.weightSemibold !== defaults.type.weightSemibold) {
    declarations.push([
      "--font-weights-semibold",
      String(recipe.type.weightSemibold),
    ]);
  }

  if (recipe.shape.density !== 1) {
    declarations.push(["--density-factor", String(recipe.shape.density)]);
  }
  if (recipe.shape.roundness !== 1) {
    declarations.push(["--roundness-factor", String(recipe.shape.roundness)]);
  }

  return declarations;
};

/**
 * Panda's cascade-layer polyfill raises the design system's token rule to
 * `.petrinaut-root:not(#\#):not(#\#)`. One more `:not(#\#)` outranks it.
 */
const overrideSelector = `${rootSelector}${String.raw`:not(#\#)`.repeat(3)}`;

export const declarationsToCss = (
  declarations: [name: string, value: string][],
): string =>
  declarations.length === 0
    ? ""
    : `${overrideSelector}{${declarations
        .map(([name, value]) => `${name}:${value}`)
        .join(";")}}`;

type Oklch = { lightness: number; chroma: number; hue: number };

/** Reads a CSS color's OKLCH components by letting the browser convert it. */
const cssColorToOklch = (root: Element, color: string): Oklch | null => {
  const probe = document.createElement("span");
  probe.style.display = "none";
  probe.style.color = `oklch(from ${color} l c h)`;
  root.append(probe);
  const computed = window.getComputedStyle(probe).color;
  probe.remove();

  const match = /^oklch\(\s*(\S+)\s+(\S+)\s+([^\s/)]+)/.exec(computed);
  if (!match) {
    return null;
  }
  const [lightness = 0, chroma = 0, hue = 0] = match
    .slice(1)
    .map((part) => Number.parseFloat(part))
    .map((value) => (Number.isFinite(value) ? value : 0));
  return { lightness, chroma, hue };
};

const round = (value: number, places: number): number =>
  Number(value.toFixed(places));

/** Below this chroma a color is treated as grey: its hue carries no meaning. */
const greyChroma = 0.01;

/**
 * The adjustment that turns a scale's solid step into the picked color. The
 * same adjustment is then applied to every step of the scale.
 */
export const tuneFromPickedColor = (
  root: Element,
  baseSolid: string,
  picked: string,
): HueTune => {
  const from = cssColorToOklch(root, baseSolid);
  const to = cssColorToOklch(root, picked);
  if (!from || !to) {
    return { ...defaultHueTune };
  }

  const baseIsGrey = from.chroma < greyChroma;
  const pickedIsGrey = to.chroma < greyChroma;
  const hueShift = pickedIsGrey ? 0 : to.hue - (baseIsGrey ? 0 : from.hue);

  return {
    hue: round(((hueShift + 540) % 360) - 180, 1),
    chroma: baseIsGrey ? 1 : round(to.chroma / from.chroma, 3),
    chromaAdd: baseIsGrey ? round(to.chroma, 4) : 0,
    lightness: round(to.lightness - from.lightness, 4),
  };
};
