---
layer: ui.views.notebook
role: The definitions list of the left sidebar, which shows the net as expandable cells with editable code and dependency analysis
---

The notebook is the Definitions mode of the left sidebar: `DefinitionsList`
in `definitions-list.tsx` renders the net as a flat list of cells. A cell is a
place, a transition, a type, a differential equation or a parameter. Arcs and
component instances have no cell.

The list has two orders. `document`, the default, follows the order of the net
definition: places, transitions, types, differential equations, parameters.
`topological` follows the token flow and puts each declaration before the
first cell that uses it.

The list shows beside the canvas, in the section of the left sidebar that
otherwise holds the entities tree. It owns no header, no scroll container and
no search: the section gives it those, and passes the matches of the
sidebar's search and the order the user chose. Its Monaco editors use the
same document URIs as the Properties panel, and an editor on either side
attaches to the one model of its URI.

An expanded cell edits in place: names, fields, arc weights, type
assignments and code, through `usePetrinautMutations`, as the Properties
panel does. Adding and removing nodes, arcs and fields is done on the canvas
and in the Properties panel.

The folder splits into plain functions and views. `notebook-model`,
`notebook-order` and `net-flow-order` are functions over the net definition,
unit-tested without the DOM. `buildConnectionIndex` and
`buildDependentCounts` in `notebook-model` do the dependency analysis, and
`netFlowOrder` ranks the nodes along the arcs. The `.tsx` files render their
output and own only view state: which cells are open lives here, and the
selection comes from the editor. Selecting a cell selects its entity, so the
canvas highlights it and brings it into view, and the gutters beside the
list draw the lines to the cells it depends on and the cells that use it.
