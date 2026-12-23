# `@local/brand-fonts`

HASH's brand typefaces, `HASH Sans` and `HASH Mono`, for the apps and Storybooks in this repository.

## Licensing

The font files are proprietary. **HASH Sans** is a derivative of [KH Teka](https://khtype.com/typeface/kh-teka/) and **HASH Mono** is a derivative of [KH Teka Mono](https://khtype.com/typeface/kh-teka-mono/). HASH licenses both from KH Type under a custom agreement. [LICENSE.md](./LICENSE.md) states who may use the files. See our [typography guidelines](https://hash.design/foundations/type) for more information. HASH's _unlimited_ license agreement with the foundry covers all employees and contractors using these fonts on behalf of HASH. No third-party usage rights are granted to any other external party, other than as consumers of our applications and libraries in the context of its use specifically.

## Usage

```ts
import "@local/brand-fonts/hash-sans.css";
```

The one stylesheet loads both typefaces, which are always used together. It sets a variable on `:root` for each typeface:

| Family      | Variable           |
| ----------- | ------------------ |
| `HASH Sans` | `--salt-font-body` |
| `HASH Mono` | `--salt-font-mono` |

Those are the variables through which `@hashintel/ds-components`, and so `@hashintel/petrinaut`, take a host's own fonts. With a variable unset the published packages use the system font, which is what an npm consumer gets.

Both are variable fonts with a weight axis, upright and italic: HASH Sans from 300 to 900, and HASH Mono from 200 to 900. They cover Latin text, arrows and the common mathematical symbols. The system fonts follow them in the stack for everything else.

The stylesheet uses three points on that axis, and no others. Each `@font-face` rule names one of them as its `font-weight`, which pins the axis there. They are the values of the design system's three font weight tokens:

| Design-system token | Weight |
| ------------------- | ------ |
| `normal`            | 410    |
| `medium`            | 450    |
| `semibold`          | 600    |

The browser sends any other CSS weight to one of the three: up to 410 renders at 410, from 411 to 500 at 450, and above 500 at 600. So `normal` and 400 render at 410, 500 at 450, and `bold` and 700 at 600.

HASH Mono also has a width axis, from 90% to 100%, which the `HASH Mono` family leaves free. At 100%, the default, a character is 620 units wide; at 90%, the coding width, it is 558.

The stylesheet declares a third family, `HASH Mono Code`: the same files with the width pinned at 90% and three optional features on, in its `@font-face` rules. Text set in it needs no `font-stretch` or `font-feature-settings` of its own. To set all monospaced text this way, import the second stylesheet in place of the first. It loads the same fonts and points `--salt-font-mono` at `HASH Mono Code`:

```ts
import "@local/brand-fonts/hash-sans-code.css";
```

The same setting on `HASH Mono` itself, for one style:

```css
.code {
  font-family: "HASH Mono", monospace;
  font-stretch: 90%;
  font-feature-settings:
    "dlig" 1,
    "ss20" 1,
    "ss15" 1;
}
```

| Feature | Effect                                                                                                            |
| ------- | ----------------------------------------------------------------------------------------------------------------- |
| `dlig`  | Draws `->`, `<-`, `=>`, `==`, `===`, `!=`, `!==`, `<=` and `>=` as one sign. Each typed character keeps its cell. |
| `ss20`  | A centred asterisk and a true minus.                                                                              |
| `ss15`  | A dotted zero. `zero` or `ss12` gives a slashed zero.                                                             |

The files of both families are in `hash-sans/`, beside the EULA.
