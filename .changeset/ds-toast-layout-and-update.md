---
"@hashintel/ds-components": minor
---

**Breaking:** `Toast`'s `--toast-width` CSS variable is now `--toast-max-width`, as a toast shrinks to fit shorter content, and `toaster.update` replaces the toast rather than merging into it — pass the complete toast, since omitted props fall back to their defaults. Add a `layout` prop to `Toast` and the `toaster` functions: `"singleLine"` keeps the actions beside the title, widening the toast instead of wrapping them below.
