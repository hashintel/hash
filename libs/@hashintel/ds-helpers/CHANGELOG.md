# @hashintel/ds-helpers

## 0.3.0

### Minor Changes

- Stop shipping invalid styles in `panda.buildinfo.json`: those extracted from story and test files, and from component props named like CSS properties (`position`, `overflow`, `width`, `direction`). The `@hashintel/ds-helpers/jsx` components now take styles through the `css` prop and their pattern props only (`<VStack gap="2" css={{ alignItems: "center" }}>`), not as individual style props. ([#10452](https://github.com/hashintel/hash/pull/10452))

- **Breaking:** `fonts.display` is removed in favour of `fonts.body`, `fonts.body` and `fonts.mono` now default to the system fonts instead of Inter and Geist Mono, and `--font-inter`, `--font-inter-tight` and `--font-geist-mono` are no longer read. To use Inter, Geist Mono or any other font, load it and set the new `--salt-font-body` and `--salt-font-mono` CSS variables. ([#10616](https://github.com/hashintel/hash/pull/10616))

### Patch Changes

- Add a `letterSpacings.smallCaps` token, the letter spacing for small text set in capitals. ([#10736](https://github.com/hashintel/hash/pull/10736))

## 0.2.2

### Patch Changes

- Ship the generated `styled-system` files in the package tarball. ([#9328](https://github.com/hashintel/hash/pull/9328))

## 0.2.1

### Patch Changes

- Publish the generated `styled-system` files in the package tarball. ([#8732](https://github.com/hashintel/hash/pull/8732))

## 0.2.0

### Minor Changes

- Expose preset-owned `tokens` and `semanticTokens` from `@hashintel/ds-components/tokens` in place of the old `./theme` export, and add generated `@hashintel/ds-helpers/recipes` exports for recipe consumers. ([#8670](https://github.com/hashintel/hash/pull/8670))

## 0.1.2

### Patch Changes

- Fix publishing process ([#8581](https://github.com/hashintel/hash/pull/8581))

## 0.1.1

### Patch Changes

- Fix dependency references ([#8570](https://github.com/hashintel/hash/pull/8570))

## 0.1.0

### Minor Changes

- Revamp design token system: Radix-based color generation with semantic bg/fg/bd token structure, expanded 00–120 color scales with OKLCH interpolation, runtime-scalable spacing/radii/line-height via CSS variable factors, and extended conditions. ([#8360](https://github.com/hashintel/hash/pull/8360))

### Patch Changes

- Restructure semantic color tokens: fix text legibility, add bgSolid opaque surface scale, add .fg contrast sub-tokens to all background categories, and enable palette-aware focus rings. ([#8430](https://github.com/hashintel/hash/pull/8430))

## 0.0.4

## 0.0.3

## 0.0.2
