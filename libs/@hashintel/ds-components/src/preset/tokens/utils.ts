/**
 * Palette category:
 * - "normal": accent palettes, whose vivid color is `s50`
 * - "bright": accent palettes whose vivid color is a light step, `s30` (yellow)
 * - "neutral": the gray scale, which runs `s05`–`s90` and has no `fg` tokens
 */
export type PaletteKind = "normal" | "bright" | "neutral";

type Step = { value: string };

const transparent: Step = { value: "transparent" };

/**
 * The neutral scale has five steps lighter than `s40`, so each background tier
 * gets its own rest step and moves one or two steps toward the ink on hover and
 * press.
 */
const createNeutralSet = (ps: (step: string) => Step) => {
  const solid = {
    DEFAULT: ps("s90"),
    hover: ps("s80"),
    active: ps("s80"),
    disabled: ps("s40"),
  };

  return {
    bg: {
      min: {
        DEFAULT: transparent,
        hover: ps("a05"),
        active: ps("a10"),
        disabled: transparent,
      },
      surface: {
        DEFAULT: ps("a10"),
        hover: ps("a15"),
        active: ps("a20"),
        disabled: ps("a05"),
      },
      subtle: {
        DEFAULT: ps("a30"),
        hover: ps("a40"),
        active: ps("a50"),
        disabled: ps("a15"),
      },
      shaded: {
        DEFAULT: ps("a40"),
        hover: ps("a50"),
        active: ps("a60"),
        disabled: ps("a30"),
      },
      solid,
    },
    bgSolid: {
      min: {
        DEFAULT: { value: "{colors.white}" },
        hover: ps("s05"),
        active: ps("s10"),
        disabled: { value: "{colors.white}" },
      },
      surface: {
        DEFAULT: ps("s10"),
        hover: ps("s15"),
        active: ps("s20"),
        disabled: ps("s05"),
      },
      subtle: {
        DEFAULT: ps("s30"),
        hover: ps("s40"),
        active: ps("s50"),
        disabled: ps("s15"),
      },
      shaded: {
        DEFAULT: ps("s40"),
        hover: ps("s50"),
        active: ps("s60"),
        disabled: ps("s30"),
      },
      solid,
    },
    fg: {
      max: { value: "{colors.black}" },
      onSolid: { value: "{colors.white}" },
      heading: ps("s90"),
      body: {
        DEFAULT: ps("s80"),
        hover: ps("s90"),
        disabled: ps("s60"),
      },
      muted: {
        DEFAULT: ps("s70"),
        hover: ps("s80"),
        disabled: ps("s50"),
      },
      subtle: {
        DEFAULT: ps("s60"),
        hover: ps("s70"),
        disabled: ps("s40"),
      },
      link: {
        DEFAULT: ps("s80"),
        hover: ps("s90"),
        active: ps("s80"),
        disabled: ps("s60"),
      },
    },
    bd: {
      subtle: {
        DEFAULT: ps("a30"),
        hover: ps("a40"),
        active: ps("a40"),
        disabled: ps("a15"),
      },
      solid: {
        DEFAULT: ps("a40"),
        hover: ps("a50"),
        active: ps("a50"),
        disabled: ps("a30"),
      },
      strong: {
        DEFAULT: ps("a50"),
        hover: ps("a60"),
        active: ps("a60"),
        disabled: ps("a40"),
      },
    },
  };
};

/**
 * An accent scale has two light tints. The surface tier is unfilled at rest
 * and takes the lighter, `s10`, on hover and press; the subtle tier rests on
 * `s20`. Borders start a step beyond that so they stay visible on a tinted
 * fill.
 */
const createAccentSet = (
  ps: (step: string) => Step,
  solidSteps: { rest: string; pressed: string; disabled: string },
) => {
  const solid = {
    DEFAULT: ps(solidSteps.rest),
    hover: ps(solidSteps.pressed),
    active: ps(solidSteps.pressed),
    disabled: ps(solidSteps.disabled),
  };

  return {
    bg: {
      min: {
        DEFAULT: transparent,
        hover: ps("a20"),
        active: ps("a30"),
        disabled: transparent,
      },
      surface: {
        DEFAULT: transparent,
        hover: ps("a10"),
        active: ps("a10"),
        disabled: transparent,
      },
      subtle: {
        DEFAULT: ps("a20"),
        hover: ps("a30"),
        active: ps("a40"),
        disabled: ps("a20"),
      },
      shaded: {
        DEFAULT: ps("a30"),
        hover: ps("a40"),
        active: ps("a40"),
        disabled: ps("a20"),
      },
      solid,
    },
    bgSolid: {
      min: {
        DEFAULT: { value: "{colors.white}" },
        hover: ps("s20"),
        active: ps("s30"),
        disabled: { value: "{colors.white}" },
      },
      surface: {
        DEFAULT: { value: "{colors.white}" },
        hover: ps("s10"),
        active: ps("s10"),
        disabled: { value: "{colors.white}" },
      },
      subtle: {
        DEFAULT: ps("s20"),
        hover: ps("s30"),
        active: ps("s40"),
        disabled: ps("s20"),
      },
      shaded: {
        DEFAULT: ps("s30"),
        hover: ps("s40"),
        active: ps("s40"),
        disabled: ps("s20"),
      },
      solid,
    },
    fg: {
      max: ps("s70"),
      onSolid: ps(`${solidSteps.rest}.fg`),
      heading: ps("s70"),
      body: {
        DEFAULT: ps("s60"),
        hover: ps("s70"),
        disabled: ps("s40"),
      },
      muted: {
        DEFAULT: ps("s50"),
        hover: ps("s60"),
        disabled: ps("s30"),
      },
      subtle: {
        DEFAULT: ps("s40"),
        hover: ps("s50"),
        disabled: ps("s30"),
      },
      link: {
        DEFAULT: ps("s60"),
        hover: ps("s70"),
        active: ps("s60"),
        disabled: ps("s40"),
      },
    },
    bd: {
      subtle: {
        DEFAULT: ps("a30"),
        hover: ps("a40"),
        active: ps("a40"),
        disabled: ps("a20"),
      },
      solid: {
        DEFAULT: ps("a40"),
        hover: ps("a50"),
        active: ps("a50"),
        disabled: ps("a30"),
      },
      strong: {
        DEFAULT: ps("a50"),
        hover: ps("a60"),
        active: ps("a60"),
        disabled: ps("a40"),
      },
    },
  };
};

/**
 * Creates the bg/fg/bd semantic structure referencing a specific palette.
 * The palette must be a valid token path like "colors.blue" or "colors.neutral".
 *
 * bg — alpha-based layers from transparent (min) through surface/subtle/shaded
 *       up to opaque solid; provides hover/active/disabled for each.
 * bgSolid — solid-color equivalents of bg, using opaque s* steps instead of alpha a*.
 *           Use for surfaces that must not blend (popovers, dialogs, dropdowns).
 * fg — text hierarchy from max (strongest) through heading/body/muted/subtle,
 *       plus link and onSolid (contrast color for solid backgrounds).
 * bd — alpha-based borders at three weights: subtle, solid, strong.
 */
export function createSemanticSet(
  palette: string = "neutral",
  kind: PaletteKind = "normal",
) {
  const ps = (step: string) => ({ value: `{${palette}.${step}}` });

  switch (kind) {
    case "neutral":
      return createNeutralSet(ps);
    case "bright":
      return createAccentSet(ps, {
        rest: "s30",
        pressed: "s40",
        disabled: "s20",
      });
    case "normal":
      return createAccentSet(ps, {
        rest: "s50",
        pressed: "s60",
        disabled: "s30",
      });
  }
}

/**
 * Wraps a base palette (solid and alpha scales) with semantic tokens (bg, fg, bd).
 * This allows colorPalette switching to work - each palette has the full structure.
 */
export function withSemantics<T extends Record<string, unknown>>(
  paletteName: string,
  baseTokens: T,
  kind: PaletteKind = "normal",
) {
  return {
    ...baseTokens,
    ...createSemanticSet(`colors.${paletteName}`, kind),
  };
}
