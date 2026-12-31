---
"@hashintel/petrinaut": patch
---

Models in a 3D scene fade in as they load, with a label that counts them. A **Loading screen** setting, off by default, covers the scene until they are ready instead. Visualizer plugins can say how far they are with `showProgress`. Models stay loaded when a scene closes, so switching to another visualizer of the same net loads nothing twice.
