---
"@hashintel/petrinaut": patch
---

pr: 10988

The code editor uses a font named `HASH Mono Code` when the page loads one, with its code ligatures, and JetBrains Mono otherwise.

The expression editor no longer turns ligatures off, so a monospaced font that has them by default draws them there.
