# `@local/brand-fonts`

HASH's brand typefaces, HASH Sans and HASH Mono, for the apps and Storybooks in this repository.

## Licensing

The font files are proprietary. HASH Sans is a derivative of [KH Teka](https://khtype.com) and HASH Mono is a derivative of KH Teka Mono. HASH licenses both from KH Type under the [KH Type EULA](./hash-sans/KH-Type-EULA.pdf). [LICENSE.md](./LICENSE.md) states who may use the files. Read the EULA before changing how the fonts are used. It sets four rules for this repository:

- **Never publish the fonts.** The EULA forbids distributing them, and forbids embedding them in a software product whose users would then use them. Import this package from an app that is never published, or from the Storybook configuration of a published package. Never import it from the source of a published package such as `@hashintel/ds-components` or `@hashintel/petrinaut`: a library build embeds the fonts its source imports in the stylesheet it ships.
- **Leave the font files as is.** The EULA forbids modifying, converting and renaming the fonts, and allows only subsetting the character set. HASH has a custom license with Eidra that allows it to make its own modifications, and HASH Sans and HASH Mono are the result. To request any changes to the font files propose them internally.
- **Check the domain before a new deployment.** The standard KH Type web license covers one domain and its subdomains. Before a site on another domain loads this stylesheet, confirm that HASH's license covers that domain.
- **Keep the EULA with the fonts.** It must accompany the font files when they are passed to anyone working on HASH's behalf. That person deletes the files when the work ends.

Two checks enforce the first rule. The published packages' lint rules reject an `@local/*` import from their source. [`check-package-fonts.mjs`](./check-package-fonts.mjs) runs when one of them is packed, and fails if a font from this package is among the files about to be published.

### Outside HASH

HASH's license does not extend to you. Before you build or deploy an app or Storybook from this repository, remove its `@local/brand-fonts/hash-sans.css` import. The interface then uses the system fonts.

## Usage

```ts
import "@local/brand-fonts/hash-sans.css";
```

The one stylesheet loads both typefaces, which are always used together. It declares two families and sets a variable for each on `:root`:

| Family      | Variable           |
| ----------- | ------------------ |
| `HASH Sans` | `--salt-font-body` |
| `HASH Mono` | `--salt-font-mono` |

Those are the variables through which `@hashintel/ds-components`, and so `@hashintel/petrinaut`, take a host's own fonts. With a variable unset the published packages use the system font, which is what an npm consumer gets.

Both are variable fonts with a weight axis, upright and italic: HASH Sans from 300 to 900, and HASH Mono from 200 to 900. They cover Latin text, arrows and the common mathematical symbols. The system fonts follow them in the stack for everything else.

The stylesheet uses three points on that axis, and no others. Each `@font-face` rule names one of them as its `font-weight`, which pins the axis there, and the browser sends a CSS weight to the nearest rule:

| CSS weight    | Design-system token | Rendered at |
| ------------- | ------------------- | ----------- |
| 400, `normal` | `normal`            | 410         |
| 500           | `medium`            | 450         |
| 700, `bold`   | `semibold`          | 700         |

Any other weight falls on one of the three: up to 410 renders at 410, from 411 to 500 at 450, and above 500 at 700.

Both also have an optical size axis, which a browser sets to the font size in CSS pixels. Up to 15.5px a font is the same at every size. From 15.5px to 30px its strokes get thinner, and above 30px they keep the 30px thickness. At 30px the stem of `n` in HASH Sans is 4% thinner at 410, 3% thinner at 450 and 2% thinner at 700. In HASH Mono it is 3%, 3% and 1% thinner. Each HASH Sans glyph takes the advance width of its lighter weight, which makes a line of text up to 0.25% narrower. HASH Mono keeps its one advance width. `font-optical-sizing: none` on an element turns the axis off for it.

The files of both families are in `hash-sans/`, beside the EULA.
