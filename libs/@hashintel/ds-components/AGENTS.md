# @hashintel/ds-components - Agent Context

## Purpose

`@hashintel/ds-components` is now the source-owning design-system package.

It owns:

- the Panda preset source in `src/preset/**`
- token/codegen scripts in `scripts/**`
- the component library in `src/components/**`
- the token/demo surface in `src/tokens/**`, `.storybook/`, and `tests/**`

It still consumes the generated runtime styling utilities from `@hashintel/ds-helpers`.

## Architecture

```
┌─────────────────────────────────────┐
│           ds-components             │
│  preset source + scripts + demos    │
└──────────────────────┬──────────────┘
                       │
                       │ panda codegen
                       ▼
              ┌─────────────────┐
              │   ds-helpers    │
              │ generated only  │
              │ styled-system   │
              └────────┬────────┘
                       ▼
              css(), cva(), jsx runtime
```

Boundary rules:

- `ds-components` generates `../ds-helpers/styled-system` via Panda `outdir`.
- `ds-helpers` must not depend on `ds-components`.
- `@hashintel/ds-components/preset` is the canonical public styling entrypoint.
- `@hashintel/ds-components/tokens` is the public package-owned token export for `tokens` and `semanticTokens`.

## Panda CSS Configuration

### panda.config.ts

```ts
import { defineConfig } from "@pandacss/dev";

import { preset } from "./src/preset";

export default defineConfig({
  importMap: "@hashintel/ds-helpers",
  outdir: "../ds-helpers/styled-system",
  include: [
    "./src/components/**/*.{ts,tsx}",
    "./src/primitives/**/*.{ts,tsx}",
    "./src/util/**/*.{ts,tsx}",
  ],
  jsxFramework: "react",
  outExtension: "mjs",
  preflight: false,
  presets: [preset],
  strictPropertyValues: true,
  strictTokens: true,
  validation: "error",
});
```

Key points:

- `src/preset.ts` is the local source of truth for the preset.
- publish codegen writes to `../ds-helpers/styled-system`
- `panda.local.config.ts` also writes to `../ds-helpers/styled-system`; it only broadens the scanned demo/story globs.
- `build:buildinfo` ships everything `panda.config.ts` extracts to consumers, so it excludes story and test files. `panda.local.config.ts` clears that exclusion for Storybook, and `panda.docs.config.ts` adds the stories to the docs build info, standing in for the `css()` calls in the `.mdx` pages that Panda can't read.
- `jsxStyleProps: "minimal"`: under Panda's default `"all"`, any prop named like a CSS property on any capitalised JSX tag is read as a style (`<Tooltip position="right">` shipped `position: right`). Codegen follows the setting, so the `@hashintel/ds-helpers/jsx` components take styles through `css` and their pattern props only (`<VStack gap="2" css={{ alignItems: "center" }}>`).
- `panda.local.config.ts` exists separately for local demo surfaces such as Storybook

### Token Naming Patterns (Strict Mode)

With `strictTokens: true`, you must use the exact token names:

| Token Type       | ❌ Invalid               | ✅ Valid                                     |
| ---------------- | ------------------------ | -------------------------------------------- |
| Spacing          | `spacing.4`, `default.4` | `"4"`, `"2"`, `"0.5"`                        |
| Radii            | `radius.2`, `md.2`       | `sm`, `md`, `lg`, `xl`, `full`               |
| FontSize         | `size.textsm`            | `xxs`, `xs`, `sm`, `base`, `lg`, `xl`, `2xl` |
| LineHeight       | `leading.none.textsm`    | `none.text-sm`, `normal.text-base`           |
| LetterSpacing    | `wide`, `0.04em`         | `uppercase` (for text set in capitals)       |
| Arbitrary values | `64px`                   | `[64px]`                                     |

Spacing is the standard Panda scale, runtime-scaled via `--density-factor`. Radii are scaled via `--roundness-factor` and use the Panda names with their own values (see `src/preset/tokens.ts`): `xs` 2px, `sm` 4px, `md` 6px, `lg` 8px, `xl` 10px, `2xl` 12px, `3xl` 16px, `4xl` 24px, `full`. From `xl` up each name is one step smaller than Panda's, and the Figma radius collection names the same values differently (`lg-xl` 10px, `xl` 12px, `2xl` 16px, `3xl` 24px).

Token types for stories and public token access should come from `@hashintel/ds-helpers/tokens`.

### Import Patterns

Component implementation continues to use the generated styling runtime from `@hashintel/ds-helpers`:

```tsx
import { css, cva, cx } from "@hashintel/ds-helpers/css";
import { Box, Flex, Stack } from "@hashintel/ds-helpers/jsx";
```

When you need token lookup helpers or token types, use:

```ts
import { token, type Token } from "@hashintel/ds-helpers/tokens";
```

## Color Token Naming

### White, Black & Pure Black (mode-relative poles)

Three single tokens, which invert in dark mode:

```
white       # the surface: pure white, and pure black in dark mode
black       # the ink: the darkest neutral step, `neutral.s90`
pureBlack   # true black, and white in dark mode
```

Use `black` by default. `pureBlack` strays from the neutral palette, so each
use of it needs a reason the neutral ink cannot meet.

For a translucent white or ink, mix the token with `transparent`, giving the
transparency as the percentage:
`[color-mix(in srgb, {colors.white}, transparent 25%)]`.

Truly static shadows and scrims must use literal rgba values instead of these
tokens.

### Palettes

Eight light/dark-aware palettes, generated by `scripts/generate-colors.ts` into `src/preset/tokens/gen/colors/`. Each has a solid (`s*`) and an alpha (`a*`) scale, written in OKLCH:

```
{blue,green,yellow,orange,red,pink,purple}.{s10–s70}   # steps of 10
{blue,green,yellow,orange,red,pink,purple}.{a10–a70}
{blue,green,yellow,orange,red,pink,purple}.{s10–s70}.fg
neutral.{s05,s10,s15,s20–s90}                          # steps of 10 from s20
neutral.{a05,a10,a15,a20–a90}
```

The scales are mode-relative, like `white` and `black`: a low step sits near the surface and a high step near the ink. `blue.s20` is a light tint in light mode and a dark one in dark mode; `blue.s70` is the reverse.

The light-mode solids are the hex values listed in the script; `neutralHueShift` and `neutralChromaMultiplier` there rotate the OKLCH hue of every neutral step by a number of degrees and scale its chroma first. The script derives each dark-mode solid from them: it maps the light solid's OKLCH lightness through a light-to-dark tone curve, then takes the color the palette's own ramp (white, its solids, black) has at that lightness. A color near lightness 0.65 keeps about the same lightness in both modes.

Each alpha step renders as the solid step of the same number when laid over the mode's surface, white in light mode and black in dark mode. It is as transparent as that allows, so steps nearer the surface are more transparent. A solid with an sRGB channel at the far end from the surface (0 in light mode, 255 in dark mode) has no transparent equivalent, so its alpha step is opaque.

Each solid step of an accent palette also has an `fg` token for text placed on it, such as `red.s50.fg`. From `s50` up it is `white`. Below that it resolves to `white` or to the palette's `s70`, whichever has the higher WCAG contrast ratio against the step in that mode. Both candidates flip in dark mode, so one is always light and the other dark. `neutral` has no `fg` tokens.

#### Picking steps

The steps the components use for each role:

| Role                              | Accent palette                                        | Neutral                                                                                   |
| --------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Tinted fill                       | `s10` soft or subtle, `s20` defined; hover a step up  | `s10`–`s30`                                                                               |
| Border                            | `s30` on an `s20` fill, one step beyond the fill      | `s30` for dividers, `s40` for field borders, `s50` for their hover                        |
| Solid fill                        | `s50`, `s60` on hover, `s70` pressed (yellow: `s30`)  | `s90`                                                                                     |
| Text on a fill of the palette     | the fill step's `fg`                                  | `white` on `s80` and `s90`                                                                |
| Colored text on a neutral surface | `s60` at body size, `s50` for short or large emphasis | `s90` headings, `s80` body, `s70` secondary, `s60` hints, `s50` placeholders and disabled |

`s10` is the lightest tint of an accent palette. The soft variants of Banner, Toast, Chip and InlineHighlight and the subtle Button rest on it. A bordered container holding neutral text takes `white` and carries its tone in the border.

### Appearance Variants (`ghost`, `outline`, `soft`, `defined`, `solid`)

Every palette carries five appearance variants, listed here from the lowest emphasis to the highest. The same five exist at the root referencing `neutral` (`soft.bg`, `solid.fg.hover`, …). Each variant has a background (`bg`), a border (`bd`) and a text (`fg`) color:

```
{ghost,outline,soft,defined,solid}.{bg,bd,fg}.{hover,active}
```

The bare name is the resting state (`blue.soft.bg`); `hover` and `active` nest under it (`blue.soft.bg.hover`).

| Variant   | At rest, in an accent palette                                         |
| --------- | --------------------------------------------------------------------- |
| `ghost`   | No fill and no border. On hover it has the colors `soft` has at rest. |
| `outline` | `white` fill, `a40` border                                            |
| `soft`    | `s10` fill, `a30` border                                              |
| `defined` | `s20` fill, `a40` border                                              |
| `solid`   | `s50` fill (yellow: `s30`), border of the same color                  |

Hover and press each move the fill and the border one step toward the ink. Text is `s60` at rest. On hover and press, and in every state of `solid`, it is the `fg` of the step that fills that state.

`neutral` follows the same pattern on its own steps: `soft` rests on `s15` and `defined` on `s30`, text is `s80` and then `s90`, and `solid` rests on `s90` and lightens to `s80` and `s70`.

A recipe reads all three colors of a state from the variant it renders:

```ts
css({
  colorPalette: "blue",
  backgroundColor: "colorPalette.soft.bg",
  borderColor: "colorPalette.soft.bd",
  color: "colorPalette.soft.fg",
  _hover: {
    backgroundColor: "colorPalette.soft.bg.hover",
    borderColor: "colorPalette.soft.bd.hover",
    color: "colorPalette.soft.fg.hover",
  },
});
```

`createSemanticSet` in `src/preset/tokens/utils.ts` builds the variants and the semantic sets below.

### Semantic Sets (`bg.*`, `bgSolid.*`, `fg.*`, `bd.*`)

Every palette carries a semantic set (`blue.fg.link`, `red.bd.solid`, …), and the same set exists at the root referencing `neutral` (`fg.muted`, `bg.surface`, …). The structure is built by `createSemanticSet` in `src/preset/tokens/utils.ts`.

The bare group name is the resting state (`fg.muted`); interaction states nest under it (`fg.muted.hover`).

**Backgrounds** — `bg.*` is alpha-based; `bgSolid.*` is the opaque equivalent:

```
bg.{min,surface,subtle,shaded,solid}.{hover,active,disabled}
bgSolid.{min,surface,subtle,shaded,solid}.{hover,active,disabled}
```

**Foregrounds (`fg.*`):**

```
fg.max
fg.heading
fg.onSolid                               # contrast color for solid backgrounds
fg.{body,muted,subtle}.{hover,disabled}
fg.link.{hover,active,disabled}
```

**Borders (`bd.*`):**

```
bd.{subtle,solid,strong}.{hover,active,disabled}
```

### Text (`text.*`)

A four-level text color scale drawn from `neutral`, strongest first:

```
text.dark      # neutral.s90
text.base      # neutral.s80
text.light     # neutral.s70
text.lighter   # neutral.s60
```

The names describe light mode. Like the neutral steps they reference, the tokens flip in dark mode, where `text.dark` is the lightest of the four.

### Status Aliases

`status.{info,success,warning,error}` alias the blue/green/yellow/red palettes respectively, scales and semantic sets included:

```
status.error.s50
status.warning.a30
status.info.a60
```

### colorPalette Switching

Recipes can defer the palette choice to Panda's `colorPalette` property:

```ts
css({
  colorPalette: "red",
  color: "colorPalette.s60",
  borderColor: "colorPalette.a40",
});
```

### Semantic Shadows

```
elevation.{drop,lift,raise,float}.{macro,micro}
```

## Fonts

The font tokens in `src/preset/tokens.ts` default to the system fonts and read `--salt-font-body` and `--salt-font-mono`, which a host sets to use its own fonts. The README's "Fonts" section is the consumer-facing description.

HASH's brand typefaces, HASH Sans and HASH Mono, live in `libs/@local/brand-fonts`, and their license forbids redistributing them. Storybook loads them in `.storybook/preview.tsx`. Never import them from `src/**` or `docs/**`, and never copy their files into this package: anything there can end up in `dist`. `build:pack` runs that package's `check-package-fonts.mjs`, which fails the pack when a brand font is in the files about to be published.

## Component Patterns

### Recipe Definition

Components use `cva()` for variant-based styling:

```tsx
import { cva } from "@hashintel/ds-helpers/css";

const buttonRecipe = cva({
  base: {
    display: "inline-flex",
    alignItems: "center",
    // ...base styles
  },
  variants: {
    variant: {
      solid: {},
      subtle: {},
      ghost: {},
    },
    tone: {
      neutral: {},
      brand: {},
      error: {},
    },
    size: {
      sm: { height: "[28px]", px: "2" },
      md: { height: "[32px]", px: "3" },
      lg: { height: "[40px]", px: "4" },
    },
  },
  compoundVariants: [
    {
      variant: "solid",
      tone: "brand",
      css: {
        backgroundColor: "blue.s50",
        color: "white",
        _hover: { backgroundColor: "blue.s60" },
      },
    },
  ],
});
```

### Ark UI Integration

Components wrap Ark UI primitives with Panda styling:

```tsx
import { Checkbox as ArkCheckbox } from "@ark-ui/react/checkbox";

import { css } from "@hashintel/ds-helpers/css";

export const Checkbox = (props) => (
  <ArkCheckbox.Root className={css({/* styles */})} {...props}>
    <ArkCheckbox.Control className={css({/* styles */})}>
      <ArkCheckbox.Indicator>{/* check icon */}</ArkCheckbox.Indicator>
    </ArkCheckbox.Control>
    <ArkCheckbox.Label>{props.children}</ArkCheckbox.Label>
  </ArkCheckbox.Root>
);
```

## Scripts

| Script                 | Description                                                        |
| ---------------------- | ------------------------------------------------------------------ |
| `yarn dev`             | Start the primary Storybook-based demo loop                        |
| `yarn dev:lib`         | Watch the publishable component library build                      |
| `yarn codegen`         | Generate token source files and `../ds-helpers/styled-system`      |
| `yarn build`           | Build the component library entrypoints                            |
| `yarn build:storybook` | Build the Storybook demo surface                                   |
| `yarn lint:eslint`     | Lint the publishable package surface                               |
| `yarn lint:tsc`        | TypeScript type checking                                           |
| `yarn test:unit`       | Run the Vitest unit suites without the Playwright snapshot harness |
| `yarn test:snapshots`  | Build Storybook and run the Playwright snapshot suite              |

## Published MDX Docs

The `src/components/*/*.docs.mdx` pages render in Storybook and are also
published for external sites (see README "Published Component Docs"). The
published pages must work compiled as React Server Components (fumadocs on
Next.js), where hooks, inline functions, and property access through client
references are all illegal — the pipeline restructures the pages accordingly
and fails the build on violations:

- `build:docs-demos` (pre-tsdown) extracts every module-level export except
  `meta` from each page into a generated client module
  (`docs/demos/<slug>.gen.tsx` → `@hashintel/ds-components/docs/demos/<slug>`),
  and generates `compound-parts.gen.tsx`, which flattens compound members the
  page bodies use (`Banner.Title` → `BannerTitle`). The generated files are
  excluded from tsc (inline MDX components were never type-checked) and are
  validated by the tsdown compile plus render verification.
- `tsdown` builds those plus the doc blocks as entry points
  (`dist/docs/blocks/<name>.js`), all sharing chunks with the component
  entries so every surface uses one module instance per component, and banners
  every output with `"use client"`.
- `build:docs-mdx` emits the portable MDX to `dist/docs/mdx/<slug>.mdx`: meta
  duplicated as YAML frontmatter, Storybook `Meta` stripped, leading
  title/description dropped, moved exports removed and imported back from the
  demos module, react imports pruned to server-safe names, relative imports
  rewritten to package specifiers, each `<Stage>`'s Code tab baked in as a
  literal `code` attribute via `.storybook/remark-stage-code.ts` (so the
  displayed code keeps the authored `Banner.Title`-style API and `noop`
  renders as `() => {}`), and compound members in live JSX flattened. Each
  page is then gated (no hooks/functions/compound members in the published
  module), compile-checked with @mdx-js/mdx, and server-rendered against the
  published entries — which is also where the `meta` for the frontmatter is
  read from. The `meta` export stays in the files because page bodies
  reference it (`meta.links.source`). The script also writes hand-maintained
  `.d.ts` stubs for the doc blocks and errors on any block lacking one.
- Inline handlers in docs examples are authored as `onX={noop}`
  (`src/util/noop.ts`, published flat as `@hashintel/ds-components/noop`) —
  client-module exports cross the RSC boundary as references where inline
  arrows cannot. Interactive stateful examples are authored as inline
  exported components (the extraction moves them); `DemoState` makes
  controlled examples live.
- `codegen:docgen` generates `docs/blocks/props-table/docgen-registry.gen.ts`,
  the identity-keyed prop-docs registry `PropsTable` falls back to where
  Storybook's `__docgenInfo` injection is absent. Parser options are shared
  with `.storybook/main.ts` via `docs/docgen-options.ts`.
- `build:buildinfo:docs` ships the doc blocks' style usage to
  `dist/docs/panda.buildinfo.json` (`panda.docs.config.ts`), separate from the
  main buildinfo so app consumers don't carry docs-only CSS.

## File Structure

```
libs/@hashintel/ds-components/
├── .storybook/             # Storybook/demo harness
├── src/
│   ├── components/
│   ├── preset/             # Panda preset source of truth
│   ├── tokens/             # Token stories and fixtures
│   ├── tokens.ts           # Public `./tokens` facade
├── scripts/                # Token/codegen scripts
├── tests/                  # Snapshot/demo tests
├── panda.config.ts
├── panda.local.config.ts
├── package.json
└── tsconfig.json
```

## Regenerating Tokens

When tokens or preset inputs change:

```bash
# 1. Regenerate token source files inside ds-components
cd libs/@hashintel/ds-components
yarn codegen:colors
yarn codegen:tokens

# 2. Regenerate the styled-system artifact in ds-helpers
yarn codegen

# 3. Verify the package surface still compiles
yarn lint:tsc
```

## Related Packages

- **ds-helpers**: generated Panda styled-system artifact (`libs/@hashintel/ds-helpers`)
