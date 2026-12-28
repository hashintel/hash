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
| LetterSpacing    | `wide`, `0.04em`         | `smallCaps` (for text set in capitals)       |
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

### Black & White (mode-relative poles)

Base colors with alpha scales (steps of 5). These invert in dark mode
(`white` → `#000000`, `black` → `#ffffff`, alpha scales likewise), mirroring
the neutral scale's `s00`/`a125` endpoints — `white` means "the surface pole",
`black` "the ink pole":

```
black, black.a00–a125
white, white.a00–a125
```

Truly static shadows and scrims must use literal rgba values instead of these
tokens.

### Palettes

Eight light/dark-aware palettes (generated into `src/preset/tokens/gen/colors/`), each with a solid (`s*`) and an alpha (`a*`) scale in steps of 5:

```
{neutral,blue,green,orange,red,yellow,pink,purple}.{s00–s125}
{neutral,blue,green,orange,red,yellow,pink,purple}.{a00–a125}
```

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

### Status Aliases

`status.{info,success,warning,error}` alias the blue/green/orange/red palettes respectively, scales and semantic sets included:

```
status.error.s90
status.warning.a30
status.info.a60
```

### colorPalette Switching

Recipes can defer the palette choice to Panda's `colorPalette` property:

```ts
css({
  colorPalette: "red",
  color: "colorPalette.s110",
  borderColor: "colorPalette.a60",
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
        backgroundColor: "blue.s90",
        color: "blue.s00",
        _hover: { backgroundColor: "blue.s85" },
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

## Figma Design System

The designs live in the Figma file "Design System", key `WmnosvOvi4Blw0HK0jh1mG`, 1 page per component. The package has no Code Connect set-up, so the Figma MCP cannot tell you which export a design maps to. Use this section for that.

### Finding a component

1. `get_metadata` with the file key and no `nodeId` lists the pages with their IDs. Component pages sit under the `CONTROLS`, `CONTENT`, `CONTAINER`, `CHARTS`, `AI COMPONENTS` and `PETRINAUT` divider pages; `EXPLORATION`, `TO BE FIGURED OUT` and `UTILITY` hold unfinished work.
2. `get_metadata` with the page ID lists the component sets and components on that page with their node IDs.
3. `get_screenshot` or `get_design_context` with that node ID shows the component. A set with many variants needs `maxDimension` 1600 to 2000 to read.

Names starting with `_` (`_AccordionItem`, `_SearchBar`) are private parts of a public set and have no export of their own. The Figma `Icons` page uses Lucide names; the `Icon` component ships Font Awesome SVGs (`iconNames` in `src/components/Icon/icon-util.ts`), so match icons by meaning and check the name exists in `iconNames`.

### Figma name to export

Most exports share their Figma name (`Button`, `Checkbox`, `Dialog`, `Drawer`, `Menu`, `Popover`, `Select`, `Toggle`, `Tooltip`, ...). These do not:

| Figma                                                                              | Export                                                    |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `Segment` page, `SegmentedControl/Text` and `SegmentedControl/Icon`                | `SegmentedControl`                                        |
| `Input (String)`, `Input (with Action)`, `Input (Sensitive Toggle)`, `Input (PIN)` | `TextInput`                                               |
| `Input (Number)`, `stepper`                                                        | `NumberInput`                                             |
| `Input (Textarea)`                                                                 | `TextArea`                                                |
| `Multi-select`                                                                     | `Select` with `MultiSelectItem`                           |
| `Range Input`, `Slider`                                                            | `Slider`                                                  |
| `IconButton`, `Link button`                                                        | `Button` (with `iconName` and no label, `variant="link"`) |
| `FieldSet`, `Label`, `FieldPrompt`, `Form set`, `Form group`                       | `Form`, `Form.Field`, `Form.Section`, `Form.Row`          |
| `Inline banner`                                                                    | `Banner`                                                  |
| `Chips`                                                                            | `Chip`                                                    |
| `Alert Modal`, `ModalCloseButton`, `ModalTitle`, `ModalDescription`                | `Dialog`                                                  |
| `Loader`                                                                           | `LoadingSpinner`                                          |
| `counter` on the `Filter` page                                                     | `Filter`                                                  |
| `RadioDefaultItem`                                                                 | `Radio`                                                   |
| `Breadcrumbs`                                                                      | `BreadCrumbs` (folder `Breadcumbs/`)                      |
| `_SearchBar`                                                                       | `SelectableListSearch`                                    |

Exports with no Figma design: `NetworkGraph`, `RightClickMenu`, `TextMark`, `CharacterCount`, `HelpTooltip`, `FilterGroup`, `SortMenu`. Their stories are the reference. Figma components with no export yet include `Accordion`, `datePicker`, `Code container`, `ColorInput`, `pagination`, `Switch`, `ToggleGroup`, `table`, `Tabs`, `Timeline`, `Toast`, `EmptyState`, `Card`, `ActionCard`, the tree view, the charts and the AI chat components.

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
