---
"@hashintel/ds-components": patch
---

Fix `NumberInput` rewriting the text as it is typed, which turned a 22-digit number into `1e+21`, reset the field on the next digit, and made a value such as `1.05` impossible to type. Typing now stops at `Number.MAX_SAFE_INTEGER` in either direction.
