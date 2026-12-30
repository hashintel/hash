---
"@hashintel/petrinaut": patch
---

A 3D scene's camera can set `maxSpeed` for places of the net, and play eases down through the steps those places hold a token for. The 3D scene plugin's "Automatic slow motion" setting, on by default, turns this off, and the controls show the actual speed while play is slowed. Visualizer plugins can ask for the same with `surface.limitSpeed`.
