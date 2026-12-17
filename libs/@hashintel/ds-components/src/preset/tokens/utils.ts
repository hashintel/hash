/**
 * Palette category:
 * - "normal": accent palettes, whose vivid color is `s50`
 * - "bright": accent palettes whose vivid color is a light step, `s30` (yellow)
 * - "neutral": the gray scale, which runs `s05`–`s90` and has no `fg` tokens
 */
export type PaletteKind = "normal" | "bright" | "neutral";

type Step = { value: string };

const transparent: Step = { value: "transparent" };
const white: Step = { value: "{colors.white}" };

const states = (rest: Step, hover: Step, active: Step) => ({
  DEFAULT: rest,
  hover,
  active,
});

/**
 * The appearance variants of the neutral palette. The scale is compressed near
 * the surface, so soft rests on `s15` and defined on `s30`. The solid fill is
 * the ink itself, and lightens on hover and press.
 */
const createNeutralVariants = (ps: (step: string) => Step) => {
  const ink = states(ps("s80"), ps("s90"), ps("s90"));
  const solidFill = states(ps("s90"), ps("s80"), ps("s70"));

  return {
    ghost: {
      bg: states(transparent, ps("a15"), ps("a20")),
      bd: states(transparent, ps("a30"), ps("a40")),
      fg: ink,
    },
    outline: {
      bg: states(white, ps("s15"), ps("s20")),
      bd: states(ps("a40"), ps("a50"), ps("a60")),
      fg: ink,
    },
    soft: {
      bg: states(ps("s15"), ps("s20"), ps("s30")),
      bd: states(ps("a30"), ps("a40"), ps("a50")),
      fg: ink,
    },
    defined: {
      bg: states(ps("s30"), ps("s40"), ps("s50")),
      bd: states(ps("a40"), ps("a50"), ps("a60")),
      fg: ink,
    },
    solid: {
      bg: solidFill,
      bd: solidFill,
      fg: states(white, white, white),
    },
  };
};

/**
 * The appearance variants of an accent palette. Hover and press each move the
 * fill and the border one step toward the ink. Ghost has no fill or border at
 * rest. On hover it takes the fill and border soft has at rest, as alpha steps
 * so that it can sit on any surface.
 *
 * Text is `s60` at rest. On hover and press, and in every state of solid, it
 * is the `fg` of the step that fills that state.
 */
const createAccentVariants = (
  ps: (step: string) => Step,
  solidSteps: { rest: string; hover: string; active: string },
) => {
  const textOn = (hoverFill: string, activeFill: string) =>
    states(ps("s60"), ps(`${hoverFill}.fg`), ps(`${activeFill}.fg`));
  const solidFill = states(
    ps(solidSteps.rest),
    ps(solidSteps.hover),
    ps(solidSteps.active),
  );

  return {
    ghost: {
      bg: states(transparent, ps("a10"), ps("a20")),
      bd: states(transparent, ps("a30"), ps("a40")),
      fg: textOn("s10", "s20"),
    },
    outline: {
      bg: states(white, ps("s10"), ps("s20")),
      bd: states(ps("a40"), ps("a50"), ps("a60")),
      fg: textOn("s10", "s20"),
    },
    soft: {
      bg: states(ps("s10"), ps("s20"), ps("s30")),
      bd: states(ps("a30"), ps("a40"), ps("a50")),
      fg: textOn("s20", "s30"),
    },
    defined: {
      bg: states(ps("s20"), ps("s30"), ps("s40")),
      bd: states(ps("a40"), ps("a50"), ps("a60")),
      fg: textOn("s30", "s40"),
    },
    solid: {
      bg: solidFill,
      bd: solidFill,
      fg: states(
        ps(`${solidSteps.rest}.fg`),
        ps(`${solidSteps.hover}.fg`),
        ps(`${solidSteps.active}.fg`),
      ),
    },
  };
};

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
 * Creates the semantic structure referencing a specific palette.
 * The palette must be a valid token path like "colors.blue" or "colors.neutral".
 *
 * ghost, outline, soft, defined, solid — the appearance variants, lowest
 *       emphasis first. Each has a `bg`, a `bd` and an `fg` color, and each of
 *       those a resting, a `hover` and an `active` state.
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
      return { ...createNeutralVariants(ps), ...createNeutralSet(ps) };
    case "bright":
      return {
        ...createAccentVariants(ps, {
          rest: "s30",
          hover: "s40",
          active: "s50",
        }),
        ...createAccentSet(ps, {
          rest: "s30",
          pressed: "s40",
          disabled: "s20",
        }),
      };
    case "normal":
      return {
        ...createAccentVariants(ps, {
          rest: "s50",
          hover: "s60",
          active: "s70",
        }),
        ...createAccentSet(ps, {
          rest: "s50",
          pressed: "s60",
          disabled: "s30",
        }),
      };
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
