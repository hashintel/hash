/**
 * A recipe is the set of adjustments the token playground applies on top of
 * the design system's own token values. It holds adjustments, not values, so
 * the same recipe can be opened on any build of the design system.
 */

export const hueNames = [
  "neutral",
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
] as const;

export type HueName = (typeof hueNames)[number];

export type HueTune = {
  /** Degrees added to the OKLCH hue of every step. */
  hue: number;
  /** Factor applied to the OKLCH chroma of every step. */
  chroma: number;
  /**
   * Amount added to the OKLCH chroma of every step. Used for a scale that
   * starts grey, where a factor has nothing to multiply.
   */
  chromaAdd: number;
  /** Amount added to the OKLCH lightness (0 to 1) of every step. */
  lightness: number;
};

export type TypeTune = {
  /** Factor applied to every font size. */
  size: number;
  /** Factor applied to every line height. */
  leading: number;
  /** Letter spacing in em, set on the root. */
  tracking: number;
  weightNormal: number;
  weightMedium: number;
  weightSemibold: number;
};

export type ShapeTune = {
  /** Factor applied to every spacing token. */
  density: number;
  /** Factor applied to every radius token. */
  roundness: number;
};

/**
 * The color model the sliders work in. A hue's adjustment is read as lightness,
 * chroma and hue in OKLCH, or as lightness, saturation and hue in HSL.
 */
export const colorSpaces = ["oklch", "hsl"] as const;

export type ColorSpace = (typeof colorSpaces)[number];

export const defaultColorSpace: ColorSpace = "oklch";

const isColorSpace = (value: unknown): value is ColorSpace =>
  colorSpaces.some((space) => space === value);

/** The palette that stands for the design system's own values. */
export const codePalette = "code";

export type Recipe = {
  /** The palette the adjustments start from: `code` or a Figma mode name. */
  palette: string;
  space: ColorSpace;
  colors: Record<HueName, HueTune>;
  type: TypeTune;
  shape: ShapeTune;
};

export const defaultHueTune: HueTune = {
  hue: 0,
  chroma: 1,
  chromaAdd: 0,
  lightness: 0,
};

export const createDefaultRecipe = (weights: {
  normal: number;
  medium: number;
  semibold: number;
}): Recipe => ({
  palette: codePalette,
  space: defaultColorSpace,
  colors: {
    neutral: { ...defaultHueTune },
    red: { ...defaultHueTune },
    orange: { ...defaultHueTune },
    yellow: { ...defaultHueTune },
    green: { ...defaultHueTune },
    blue: { ...defaultHueTune },
    purple: { ...defaultHueTune },
    pink: { ...defaultHueTune },
  },
  type: {
    size: 1,
    leading: 1,
    tracking: 0,
    weightNormal: weights.normal,
    weightMedium: weights.medium,
    weightSemibold: weights.semibold,
  },
  shape: { density: 1, roundness: 1 },
});

export const isDefaultHueTune = (tune: HueTune): boolean =>
  tune.hue === 0 &&
  tune.chroma === 1 &&
  tune.chromaAdd === 0 &&
  tune.lightness === 0;

type RecipeDiff = {
  palette?: string;
  space?: ColorSpace;
  colors?: Partial<Record<HueName, Partial<HueTune>>>;
  type?: Partial<TypeTune>;
  shape?: Partial<ShapeTune>;
};

const diffGroup = <T extends Record<string, number>>(
  current: T,
  defaults: T,
): Partial<T> | undefined => {
  const changed = Object.entries(current).filter(
    ([key, value]) => defaults[key] !== value,
  );
  return changed.length > 0
    ? (Object.fromEntries(changed) as Partial<T>)
    : undefined;
};

/** The parts of a recipe that differ from the defaults. */
export const diffRecipe = (recipe: Recipe, defaults: Recipe): RecipeDiff => {
  const colors: Partial<Record<HueName, Partial<HueTune>>> = {};
  for (const hueName of hueNames) {
    const hueDiff = diffGroup(recipe.colors[hueName], defaults.colors[hueName]);
    if (hueDiff) {
      colors[hueName] = hueDiff;
    }
  }

  const diff: RecipeDiff = {};
  if (recipe.palette !== defaults.palette) {
    diff.palette = recipe.palette;
  }
  if (recipe.space !== defaults.space) {
    diff.space = recipe.space;
  }
  if (Object.keys(colors).length > 0) {
    diff.colors = colors;
  }
  const typeDiff = diffGroup(recipe.type, defaults.type);
  if (typeDiff) {
    diff.type = typeDiff;
  }
  const shapeDiff = diffGroup(recipe.shape, defaults.shape);
  if (shapeDiff) {
    diff.shape = shapeDiff;
  }
  return diff;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mergeGroup = <T extends Record<string, number>>(
  defaults: T,
  patch: unknown,
): T => {
  if (!isRecord(patch)) {
    return { ...defaults };
  }
  const merged: Record<string, number> = { ...defaults };
  for (const key of Object.keys(defaults)) {
    const value = patch[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      merged[key] = value;
    }
  }
  return merged as T;
};

/** Reads a recipe from untrusted input, keeping only known numeric fields. */
export const mergeRecipe = (defaults: Recipe, patch: unknown): Recipe => {
  if (!isRecord(patch)) {
    return defaults;
  }
  const patchColors = isRecord(patch.colors) ? patch.colors : {};
  const colors = { ...defaults.colors };
  for (const hueName of hueNames) {
    colors[hueName] = mergeGroup(
      defaults.colors[hueName],
      patchColors[hueName],
    );
  }
  return {
    palette:
      typeof patch.palette === "string" ? patch.palette : defaults.palette,
    space: isColorSpace(patch.space) ? patch.space : defaults.space,
    colors,
    type: mergeGroup(defaults.type, patch.type),
    shape: mergeGroup(defaults.shape, patch.shape),
  };
};

export const encodeRecipeDiff = (diff: RecipeDiff): string =>
  btoa(JSON.stringify(diff))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

export const decodeRecipeDiff = (encoded: string): unknown => {
  try {
    const base64 = encoded.replaceAll("-", "+").replaceAll("_", "/");
    return JSON.parse(atob(base64)) as unknown;
  } catch {
    return undefined;
  }
};
