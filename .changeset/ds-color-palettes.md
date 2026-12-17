---
"@hashintel/ds-components": minor
"@hashintel/ds-helpers": minor
---

**Breaking:** The color palettes have new colors on shorter scales: `blue`, `green`, `yellow`, `orange`, `red`, `pink` and `purple` have steps `s10`–`s70` and `a10`–`a70`, and `neutral` has `s05`–`s90` and `a05`–`a90`, in place of `s00`–`s125` and `a00`–`a125`. Re-pick every palette step you use from the new scales, checking it in both light and dark mode; the semantic `bg`, `fg` and `bd` tokens keep their names but resolve to the new colors, so every component looks different.
