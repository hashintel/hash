# `@local/brand-fonts`

HASH's brand typefaces, `HASH Sans` and `HASH Mono`, for the apps and Storybooks in this repository.

## Licensing

The font files are proprietary. **HASH Sans** is a derivative of [KH Teka](https://khtype.com/typeface/kh-teka/) and **HASH Mono** is a derivative of [KH Teka Mono](https://khtype.com/typeface/kh-teka-mono/). HASH licenses both from KH Type under a custom agreement. [LICENSE.md](./LICENSE.md) states who may use the files. See our [typography guidelines](https://hash.design/foundations/type) for more information. HASH's _unlimited_ license agreement with the foundry covers all employees and contractors using these fonts on behalf of HASH. No third-party usage rights are granted to any other external party, other than as consumers of our applications and libraries in the context of its use specifically.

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

The files of both families are in `hash-sans/`, beside the EULA.

## Modifications

HASH has changed the font files in these ways since receiving them:

- **Vertical metrics.** The typographic ascender and descender in the `OS/2` table are 950 and -250, the values the `hhea` table already had. The files arrived with 775 and -225 there, and with the flag that tells a browser to use that set. That put the baseline too high: capitals sat 7.5% of the font size above the centre of a line. [`fix-vertical-metrics.mjs`](./fix-vertical-metrics.mjs) makes the change and alters nothing else in a file. Run it on any font file added to this package.
