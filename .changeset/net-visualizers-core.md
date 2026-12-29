---
"@hashintel/petrinaut-core": patch
---

Nets and components take a list of visualizers that read every place of the net. A place's visualizer that takes too many steps now shows an error in place of its picture, and initial state code that gives a place `NaN` tokens is now an error.
