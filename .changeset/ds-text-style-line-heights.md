---
"@hashintel/ds-components": minor
---

**Breaking:** Text styles have new font sizes and tighter line heights on a 2px grid (`xs` is 12.05/16, `sm` is 14/18, `base` is 15.5/20), and sized controls have new heights: `xxs` is 20px, `xs` 24px, `sm` 26px, `md` 30px and `lg` 34px. `xxs` controls now set their text in the `xs` style and `lg` controls in `lg`, so update any layout that hard-codes the old sizes.
