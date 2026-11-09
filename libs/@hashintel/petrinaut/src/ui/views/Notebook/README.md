---
layer: ui.views.notebook
role: Definitions cells — the net's definitions as expandable, editable cells, with the pure models that order and summarise them
---

A cell stands for one definition: a place, a transition, a token type, a
differential equation or a parameter. Expanded, it edits that definition in
place — names, fields, arc weights, type assignments and code — through the
same guarded mutations as the properties panel. The Definitions list in the
left dock renders these cells beside the canvas; the two share the editor's
selection.

A Monaco model is shared by its LSP URI and mounted once, so a cell whose
definition the Properties panel is showing lets its code blocks stand aside and
point to the panel.

The folder splits into a pure core and thin views. `notebook-model`,
`notebook-order` and `net-graph-layout` are plain functions over the net
definition, unit-tested without the DOM; `notebook-cell` renders a cell and
owns only its widgets' transient state. The dependency graph the cells read
lives in `views/shared/definition-dependencies`, which the canvas shares.
