---
"@hashintel/ds-components": minor
---

**Breaking:** `Slider` has a new look, two new types (`dot` and `range`) and is now a controlled input — `value` is required, and `onChange` fires once per interaction with the settled value (use `onDrag` for every value on the way). `onChangeEnd`, `label`, `showValueText`, `variant`, `defaultValue` and `style` are removed - name the slider with a `Form.Field` label or `aria-label` instead. `SliderProps` and `SliderVariant` type exports are removed as well - use `ComponentProps<typeof Slider>` instead.
