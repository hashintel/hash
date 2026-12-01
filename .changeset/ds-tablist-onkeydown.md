---
"@hashintel/ds-components": patch
---

`Tabs.TabList` accepts a `ref` for its container element, plus a `tabsRef`, ARIA attributes and `onKeyDown`, all applied to the tablist element; `onKeyDown` runs before its arrow-key navigation. `Tabs.TabContent` items accept a `ref` and `onScroll`, applied to their tabpanel element, so a panel can be its own scroll container.
