/**
 * Turns a recipe into CSS that overrides the design system's token variables
 * inside `.petrinaut-root`, and resolves the overridden colors back to hex.
 */

import {
  hueNames,
  isDefaultHueTune,
  type HueName,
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

  return {
    colors,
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
      declarations.push([
        name,
        `oklch(from ${baseValue} clamp(0, calc(l + ${tune.lightness}), 1) calc(c * ${tune.chroma}) calc(h + ${tune.hue}))`,
      ]);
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

const toHexByte = (value: number): string =>
  Math.round(value).toString(16).padStart(2, "0");

/**
 * Resolves each overridden color to the hex the browser paints for it, by
 * painting it on a canvas. Alpha colors are rounded to 8-bit channels.
 */
export const resolveColorsToHex = (
  root: Element,
  names: string[],
): Record<string, string> => {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return {};
  }

  const probe = document.createElement("span");
  probe.style.display = "none";
  root.append(probe);

  const resolved: Record<string, string> = {};
  for (const name of names) {
    probe.style.color = `var(${name})`;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = window.getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    const [red = 0, green = 0, blue = 0, alpha = 255] = context.getImageData(
      0,
      0,
      1,
      1,
    ).data;
    resolved[name] =
      `#${toHexByte(red)}${toHexByte(green)}${toHexByte(blue)}${alpha === 255 ? "" : toHexByte(alpha)}`;
  }

  probe.remove();
  return resolved;
};
