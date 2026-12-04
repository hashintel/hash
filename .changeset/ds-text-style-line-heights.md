---
"@hashintel/ds-components": minor
---

**Breaking:** Text styles have tighter line heights on a 2px grid (`xs` is 12/14, `sm` is 14/18, `base` is 16/22), and sized controls have new heights: `xxs` is 20px, `xs` 24px, `sm` 26px, `md` 30px and `lg` 34px. `xxs` controls now set their text in the `xs` style and `lg` controls in `lg`, so update any layout that hard-codes the old sizes.
