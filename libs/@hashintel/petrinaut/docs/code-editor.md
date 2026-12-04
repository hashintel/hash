# Code Editor

Edit model functions in the Properties Panel. Expand a code section to fill the panel while keeping its controls available.

## Open code

Select a place, transition, or differential equation in the canvas or left sidebar. Open its code section in the Properties Panel:

- **Firing Time** contains a transition’s predicate or stochastic rate.
- **Transition Results** contains a transition’s output function.
- **Differential Equation** contains the equation’s properties and code.
- **Visualizer** contains a place’s visualization code. Focusing the editor opens a temporary preview on the Canvas.

The item’s menu in the left sidebar opens its code directly. A Canvas visualizer’s **Edit visualizer code** button opens and focuses its expanded code section. For a place with dynamics, the arrow on each row of its **Dynamics** section opens that equation’s properties and code.

Every code section, the Visualizer included, is checked as you type: type errors are underlined and listed in the Diagnostics tab, completion suggests the names in scope, and pointing at a name shows its type. Click a problem in the Diagnostics tab to open its code: the section fills the panel, the editor takes focus, and the cursor is where the problem starts, with that line in view.

## Format code

Press **Shift+Alt+F** (**Shift+Option+F** on a Mac) in a code section to format its code. Leaving a code section after you change its code formats it too.

Formatting breaks long lines to fit the width the editor shows, up to 80 characters, so code in a narrow panel needs no horizontal scrolling. Every object your code returns puts each field on its own line: in a transition's results, each output place and each field of each token sits on a line of its own, so you can read the value given to every field.

Code that does not parse yet stays as you typed it. Undo reverses a format in one step, and a format you undo is not reapplied when you leave the section. One-line fields, such as a scenario's values or a parameter constraint, are not formatted.

## Fill the panel

Use the **Fill panel** button in the section header to expand that section to the full width and height of the Properties Panel’s section area. Its controls stay beside the code. The canvas and the panel’s width stay unchanged.

The expanded header shows a breadcrumb, such as **Transition Collision › Transition Results**, using the parent’s usual icon and title. Long parent names fade so the code section’s name stays visible. Click the parent name to return to the item’s other properties. Code, undo history, cursor position, and the other sections’ sizes and contents remain in place.

Expanding and returning animate within the section container. These transitions respect the animation setting and your system’s reduced-motion preference.

Collapsing one of these sections keeps its editor ready while the same item stays selected. Reopening it preserves the text, undo history, and cursor position.

On hosts with app navigation enabled, expanding a section updates the URL and browser history. **Back** closes the expanded view and **Forward** reopens it. Reloading or opening that URL restores the selected item and expanded section.

Returning restores keyboard focus to **Fill panel**, or to the section header if the section was collapsed before opening the link. The section keeps its saved collapsed state.

Drag the panel’s left edge to change its width. After returning to the other properties, drag the dividers between sections to change their heights.

Changes apply automatically to the model. Simulation modes keep model functions read-only, but visualizer code remains editable during a run because it only changes the picture. Read-only files keep all code read-only. Selecting another item or changing the file or active component restores the usual section layout.

Visualizer edits are saved immediately. The preview and diagnostics update after a brief pause while typing, with periodic updates during longer bursts. Clicking elsewhere or leaving the editor applies the latest preview update.

The Properties Panel and Definitions show the same saved code. Switching between them keeps your latest edits.
