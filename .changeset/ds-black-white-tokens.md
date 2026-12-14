---
"@hashintel/ds-components": minor
"@hashintel/ds-helpers": minor
---

**Breaking:** `black` and `white` are now single tokens: their `a00`–`a125` alpha scales are removed, and `black` is the darkest `neutral` step instead of `#000`. For translucency mix the token with `transparent` (`color-mix(in srgb, {colors.white}, transparent 25%)`), and use the new `pureBlack` where true black is needed.
