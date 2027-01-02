# Drawing a Net

## Editor layout

The editor is organized around a central canvas where you build your net:

- **Top bar** -- net management menu, optional title field, **Edit / Simulate / Actual** mode switcher, active-experiments indicator, recent-changes history. See [Top bar](#top-bar).
- **Canvas** (center) -- the main workspace where places and transitions are displayed and connected. An open [visualizer of the net](net-visualizers.md) takes its place.
- **Viewport controls** (bottom right of the canvas) -- zoom, fit, follow selection, automatic layout and viewport settings buttons. Plugins may add buttons below them; see [Plugins](visual-settings.md#plugins).
- **Left sidebar** -- everything in the net, as the **Entities** tree or as **Definitions** you open and edit in place. See [Left sidebar](#left-sidebar).
- **Properties panel** (right) -- opens when you select an entity, showing its configurable properties.
- **Bottom panel** -- tabs for Diagnostics (code errors), Simulation Settings, and Timeline (during simulation).
- **Bottom toolbar** -- editing mode buttons, simulation controls, the AI assistant toggle, and a show/hide button for the bottom panel.

Drag the inner edge of the left sidebar, the properties panel, the bottom panel or the docked AI assistant to resize it. Where two of these edges meet, drag the corner to resize both panels at once.

The bottom toolbar sits centered on the canvas and steps aside rather than
slide under anything: open a panel wide enough to reach it and it shifts to the
free side, keeping clear of the left sidebar, the properties panel and the
viewport controls. Where even that leaves too little room it shrinks to the
cursor, the panel toggle, the diagnostics status and Play; point at it, or tab
into it, and the rest comes back for as long as you stay on it.
When resizing makes room again, the hidden controls return automatically.
While hovered, the toolbar appears above the surrounding panels so its expanded controls stay accessible.
Opening or closing the bottom panel keeps the toolbar's horizontal position stable, including while its controls are revealed on hover.
The toolbar blurs the canvas behind it. Chromium browsers also show a refractive glass effect; Firefox and Safari use the blur alone.

<img width="1793" height="1175" alt="full-editor" src="https://github.com/user-attachments/assets/ea41efe8-9056-479b-a936-e0d5e4196b11" />

## Properties panel

Select an entity to inspect its properties. Subtle lines separate section headers from their content. Every kind of object has the same **Name**, **Title** and **Description** fields at the top of its panel; see [Names and titles](#names-and-titles).

Place settings include an **Options** section for **Component port**, **Token capacity**, and **Default starting place**. Click a checkbox or its label to toggle the setting. Enabling Token capacity expands a compact **Maximum tokens** row beneath it. Point at the info icons for an explanation of each option.

Click **View type** or **View equation** to open the assigned definition. These navigation actions are available when the net is read-only.

The **State** and **Visualizer** section headers have visible expand arrows. Click a header to expand its content and drag the divider to give it more room. The Visualizer switch remains available while its section is collapsed.

Code sections always show their **Fill panel** action, including while collapsed. Use it to open the editor directly in the full panel; returning restores the section's previous collapsed or open state.

In the full panel, code editors meet the left, right, and bottom edges with square corners and no visible border. Their frame and spacing transition smoothly when entering or leaving this view.

The lighter parent name in the header returns to the property's sections and highlights when hovered.

Differential equations already occupy the full properties panel. Their code editor uses the same edge-to-edge layout and stays visible, read-only, during simulation.

Select a metric in the **Metrics** group to edit its **Name**, **Title**, **Description** and **Expression** in the same panel. Its name follows the rules under [Names and titles](#names-and-titles). Add one with the **+** of the group. Delete a metric from its **⋯** menu in the tree, or select it and press Delete.

A metric is written as an expression. An expression comes to one number. A parameter's name stands for its value and another metric's name for that metric's value. A place's name stands for the list of its tokens, and where a number is needed it is how many tokens the place holds: `Infected + Recovered`, `RATIO(Infected, Population)`. `Infected.count` says the same and is never needed. No single token is reached by its position: a list is filtered or aggregated.

An expression is written like a spreadsheet formula. A function on a list takes the list first, then what to compute for each token, where `.wait` is the `wait` attribute of the token at hand: `FILTER(Queue, .wait > 10)` keeps the tokens the condition holds for and is a list again, so `FILTER(Queue, .urgent) / Queue` is the share of urgent tokens. `SUM(Queue, .wait)`, `AVERAGE`, `MIN` and `MAX` make one number of a list; for an empty list `SUM` gives 0, and the others 0 or the value you add as a last argument. `SUM`, `AVERAGE`, `MIN` and `MAX` also take plain numbers, and that is how they read a list whose next argument reads no token: `MAX(Queue, .wait)` is the longest wait in the queue, and `MAX(Queue, Served)` is the larger of two counts. `RATIO(part, whole)` divides and gives 0 where the whole is 0, or the value you add as a third argument. Arithmetic is `+ - * / ^` with parentheses, and the other functions are `ABS`, `SQRT`, `EXP`, `LN`, `LOG10`, `ROUND`, `FLOOR`, `CEILING` and `IF(condition, then, otherwise)`. A condition compares two numbers with `< <= > >= = <>` and joins with `AND`, `OR` and `NOT`. An attribute whose type is String is a text. A text is written between single quotes and compared with `=` or `<>`, as in `FILTER(Orders, .kind = 'contract')`, and nothing else is done with it; a quote inside a text is written twice, `'driver''s seat'`. Double quotes are for a name that is more than one word, such as `"Served today"`. A parameter whose type is boolean is a condition by itself, as in `IF(night_shift, 2, 4)`, and is no number. Function names can be typed in any case. An expression holds 250 names, numbers and symbols at most, and nests 32 levels deep at most: a longer or a deeper one is not checked.

A name the model has is drawn as a chip, with a blue dot for a place, a purple diamond for a parameter and a green dash for a metric, and `.count` written after a place joins its chip as the second half of one pill. An attribute of a token is a chip that starts with its dot. A function is drawn as a lightly coloured frame around its arguments, in the colour of its kind, a list completes names, attributes and functions as you type, a one-line hint above the text shows the arguments of the function you are in, with what the function does until you type, and the row under the field shows the value on the initial marking, with each parameter at the value set for the run, or the first error, with a button to apply a suggestion where the text can be edited. The row shows no value for a text that asks for more work than the editor gives one, such as sums written many deep inside one another over long lists. A run still computes it. Leaving the field tidies a text that checks. Where the [AI assistant](ai-assistant.md) of the host can write expressions, a sparkles button at the end of the field turns it into a request: type what the metric should give, or what to change, and press **Enter**. The assistant writes the expression and it replaces the text; **Cmd/Ctrl+Z** brings the old one back. The request goes to the assistant with the expression, the names of the net's places, parameters and metrics, and the field's check, so an assistant can check what it writes before it answers and write again where the check fails, and the row says which attempt failed and why. An expression that still has an error is marked in the field as one you typed would be. An expression that comes back after the text changed is not applied: the row says so, and **Enter** asks again. **Enter** with nothing typed asks for a fix of an expression that has an error, and **Esc** goes back to the text. A metric cannot read itself, straight or through other metrics.

A model saved before metrics were expressions can hold a metric written in **TypeScript**. It runs as before, and other metrics and constraints read it by its name, but its name, title, description and code are shown and cannot be edited. Delete it and write a metric as an expression to change it.

Select a constraint in the **Constraints** group to edit its **Name**, **Title**, **Description** and **Condition**. Its name follows the rules under [Names and titles](#names-and-titles). A constraint is a condition the model is meant to keep, written in the same language and the same field as a metric: `Queue <= 10` holds at one instant, and a constraint can compare metrics, as in `ServiceLevel >= 0.9`. `ALWAYS(condition)` and `EVENTUALLY(condition)` read the rest of a run. A time window in square brackets after the name, as in `EVENTUALLY[0, 10](Sold >= 5)`, makes them read between two times counted from the instant judged. The row under the field says whether a condition on one instant holds on the initial marking. A constraint is checked as you type and kept in the model file. A Quick simulation judges it while it runs: a mark on its row in the tree and the row under the field say whether it holds on the run. See [Constraints on a run](simulation.md#constraints-on-a-run). Add one with the **+** of the group, and delete it from its **⋯** menu or with Delete.

A metric or a constraint that does not check is listed in the **Diagnostics** tab under its name, with the others of the net, and so is a metric with no expression. None of them stops a simulation.

## Top bar

Spans the full editor width and has three sections.

**Left**

- **Sidebar toggle** -- collapses or expands the left sidebar.
- **Menu** (hamburger icon) -- **Export** (YAML or JSON, each with or without visual info, or with imports inlined when the net imports a library, or TikZ), **Layout** (apply auto-layout), **User settings**, and **Docs**. **Layout** is not offered on a read-only net, because it moves nodes. The application Petrinaut runs in can add items above these: the Petrinaut website adds **New**, **Open**, **Import**, and **Load example**. An application that does not include the menu shows no menu button.
- The host application, or its plugins, may add buttons or items before the title.
- **Net title** -- inline title for the current net. The host application decides whether the title is editable or read-only, and may hide it entirely.

**Center**

- **Edit / Simulate / Actual** mode switcher. See [Global modes](#global-modes) below.

**Right**

- **Active experiments** -- a flask icon with a count (e.g. "2 active") that appears only when [Monte Carlo experiments](experiments.md) are initializing or running. Clicking it opens a popover; clicking a row jumps to that experiment in Simulate mode.
- **Recent changes** (clock icon) -- a dropdown listing your recent undo/redo checkpoints with timestamps. Click any entry to jump to that state. This is the same history you walk via Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z.
- The host application, or its plugins, may add buttons or items here (login, share, ...).

## Global modes

Petrinaut global modes are switched via the centre control in the top bar.

| Mode         | Workspace                                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Edit**     | The canvas and its panels. Draw and connect nodes on the canvas, and edit them in the Properties panel or as expandable definitions in the left sidebar. Also provides single-run simulation controls. |
| **Simulate** | Replaces the workspace with the [Scenarios](scenarios.md) and [Experiments](experiments.md) management views.                                                                                          |
| **Actual**   | Shows a host-provided live execution source. It is disabled unless the host provides Actual-mode data. See [Actual Mode](actual-mode.md).                                                              |

In Simulate mode the net structure becomes read-only -- you can still manage scenarios and experiments. You cannot change places, transitions, arcs, types, or parameters. Switch back to Edit mode to modify the net.

In Actual mode the net is also read-only. It shows the Petri net supplied by the live source, with an Actual timeline and Events tab in the bottom panel when execution data is available.

Dragging a node in Select mode or using an editing shortcut on a read-only net shows a brief notice saying why: Simulate and Actual mode point you back to Edit, and a running, paused or finished simulation asks you to reset it first. Selecting, panning and zooming stay available, and in Pan mode a drag that starts on a node pans the canvas. Undo and redo stay available in Simulate mode. On a document the host application opened read-only, the notice says so, and the host application's plugins may add an action to it, such as saving an editable copy.

Switching modes does not stop background experiments. The active-experiments indicator remains visible in the top bar from any mode.

## Entities and Definitions

In **Edit**, the left sidebar lists the net in one of two ways. Switch with
**Entities / Definitions** at the top of the sidebar. The canvas stays where it
is either way, and both lists share the selection and the [search](#search).

**Entities** is the tree described under [Left sidebar](#left-sidebar). Selecting
a row opens the Properties panel on the right.

**Definitions** lists places, transitions, types, differential equations, and
parameters as expandable cells. Click a cell to select it: the canvas highlights
it and brings it into view, and lines in the margins of the list join it to the
cells it depends on and the cells that use it. The numbers at the end of a row
count both. Open a cell with the arrow at its left to edit its name, fields, arc
weights, type assignments, or code in place. The Properties panel stays closed
for these, since the cell holds the same fields. It still opens for what has no
cell: an arc, a component instance, a metric, a constraint, a visualizer, or
several items selected together. **Order by token flow**, beside the search button, lists the
cells along the arcs, each declaration before the first cell that uses it.

Code needs more room than a tree, so the sidebar is wider in Definitions. Each
of the two keeps the width you drag it to. Add or remove nodes and arcs on the
canvas, in either.

On the website, the URL records which of the two the sidebar shows; Back and
Forward switch between them, and reloading a Definitions link opens Definitions
again. In Simulate and Actual the sidebar lists the tree.

## Adding places and transitions

Use the bottom toolbar to add nodes:

- **Add Place** (shortcut: **N**) -- click the canvas to drop a place, or click and drag the button onto the canvas.
- **Add Transition** (shortcut: **T**) -- click the canvas to drop a transition, or drag the button onto the canvas.

New nodes are named automatically (Place1, Place2, Transition1, etc.). Rename them by selecting the node and editing the name in the properties panel. Places, transitions, component instances, and types can also carry an optional **Description**, edited in the same panel below the name and the title.

<img width="160" height="58" alt="add-place-transition-toolbar" src="https://github.com/user-attachments/assets/9bb72c0b-6faa-4d17-a74d-ae6962087dab" />

## Names and titles

Every object of a net has a **name**: a place, a transition, a token type, a differential equation, a parameter, a component, a component instance, a metric, a constraint and a scenario. Code, expressions and exported files refer to an object by its name, so each kind writes its name in one form:

| Kind                                                                                                              | Form                                                                        | Example                 |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------- |
| Place, transition, token type, differential equation, component, component instance, metric, constraint, scenario | PascalCase: a capital letter, then letters and digits                       | `WaitingLine`, `Stage1` |
| Parameter, token attribute, scenario parameter                                                                    | lower_snake_case: a lower-case letter, then lower-case letters, digits, `_` | `arrival_rate`          |

A name is 32 characters at most, and it cannot be a word code reads as something else, such as `constructor`. A name is unique in its net, whatever the kind: a place cannot share its name with a transition or a parameter of the same net, and in the root net neither can a metric, a constraint or a scenario. The attributes of a token type are unique within that type, the parameters of a scenario within that scenario, and the components within the document.

A **Name** field refuses a text that breaks the rule and says why, and the object keeps the name it had. The **Dimensions** table of a token type turns what you type into a name instead, so `Position X` becomes `position_x`.

Code follows a rename: when a place, a parameter, a token attribute, a component instance, a scenario parameter or a metric takes a new name, the code that reads it by the former name is rewritten in the same edit, and one undo restores both. So is the expression of a metric or a constraint that reads it. Code that reaches a name another way, such as through a variable that holds `input`, stays as written, and **Diagnostics** reports it. Renaming a token attribute leaves what code reads off a place itself alone: with an attribute called `count`, `input.Queue[0].count` follows the rename and `input.Queue.count`, the number of tokens in the place, does not. Neither does `queue.count` after `const queue = input.Queue`.

While you type a name the object can take, a note under the **Name** field of a place, a parameter, a component instance or a metric says what the rename will do to code: **Also updates 3 pieces of code.**, or **Updates no code.** The count includes the expressions of the [ad-hoc scenario](ad-hoc-scenarios.md) entered in **Simulation Settings**, which follow the rename as well. Where code reads the name in a way a rename cannot follow, the note counts that code too. The note counts the code the rename finds: code that reaches the name through a variable, as `const tokens = input; return tokens.Queue.length;` does, is in neither count, so check **Diagnostics** after the rename. The note goes when you leave the field.

What you set up for a run follows a rename as well. A value typed for a parameter in Simulate mode, or for a parameter of the selected scenario, stays with its parameter under the new name, and an ad-hoc scenario reads the renamed parameter, place or token attribute by its new name.

A **title** is optional free text for readers, such as `Waiting line, ward B`. The canvas, the left sidebar, the search, the **Nets** and **Components** panels, and the lists and charts of Simulate mode show an object's title where it has one. On the canvas that covers a node's label, the ports of a component instance and the component named on its card. Code and the references of an exported file always use the name, which the **Name** field of the selected object shows. Type in the **Title** field below the name to give an object a title, and empty the field to remove it. A component's title is in the options on its row in the **Nets** panel. Token attributes and scenario parameters have no title.

## Connecting with arcs

Hover over a place or transition to reveal its outgoing handle, then drag the handle onto the node you want to connect:

- **Place to Transition** creates an **input arc** (standard input arcs consume tokens from the place).
- **Transition to Place** creates an **output arc** (the transition produces tokens in the place).

A blue outline marks a valid target. Release on empty space or press **Escape** to cancel. You can also focus the outgoing handle with **Tab**, press **Enter** or **Space**, then focus a target and press **Enter** or **Space** again. On touch devices, the outgoing handle stays visible.

Arcs attach to the node outlines and follow them when you move either node. Two arcs in opposite directions between the same nodes use separate curves.

Petri nets are bipartite: you cannot connect a place to another place or a transition to another transition. New arcs default to weight 1. Input arcs default to **Standard**, and can be changed to **Read** or **Inhibitor** in the arc properties panel.

![drawing-arc](https://github.com/user-attachments/assets/ac688560-bba8-44fe-a6f8-c7ff320474a4)

## Component ports

Components can expose selected places as ports. If you don't see the component controls, enable **User settings → Labs → Net Components** first.

Open the component, select a boundary place, and enable **Component port** in the place properties panel.

When you place an instance of that component, each port appears as a handle on the component instance:

- Drag a transition's outgoing handle onto a component port to create an output arc into that port.
- Drag from a component port onto a transition to create an input arc from that port.

A port arc meets the component at its port rather than at its outline. Port arcs behave like ordinary transition arcs: they have weights, input arcs can be Standard, Read, or Inhibitor, and simulation treats the port as the corresponding place inside that component instance.

Ports can also be **fused** with a place of the net, or with each other, so the fused places are one place: see [Composition](composition.md#fusing-places).

## Arc weight

Select an arc to open its properties. Set the **weight** to control how many tokens are required and consumed (standard input), required without being consumed (read input), blocked by (inhibitor input), or produced (output) per firing.

You can also edit an arc's weight via the properties panel for the transition it is connected to.

See also: [arc weight for multi-token operations](useful-patterns.md#arc-weight-for-multi-token-operations).

## Token capacity

Select a place to open its properties, then tick **Token capacity** to cap how many tokens the place can hold. Leave it off (the default) and the place is unbounded. The capacity setting is saved with the net and kept when you reopen it.

A capacity works like an arc weight on the receiving side. A transition needs enough tokens in its input places to fire; with a capacity set, it also needs enough _room_ in its output places. If firing would take a place above its capacity, that transition simply is not enabled -- so a full place blocks the transitions feeding it, and the limit is never exceeded.

Details worth knowing:

- The check uses the **net** change per firing. A transition that consumes one token from a place and returns one to it leaves the count unchanged, so a place sitting exactly at capacity does not block it.
- Read and inhibitor arcs do not consume tokens, so they never free up room.
- A capacity of `0` means the place can never receive tokens.
- If every remaining transition is blocked by a full output place, the run ends as a [deadlock](simulation.md#deadlock) -- the same as running out of input tokens.
- A scenario or initial marking that already exceeds a place's capacity is an error: capacity blocks transitions, so it cannot fix a starting state that is already over the limit.

Capacity is also how you bound a model's worst-case size. With every place capped, the largest possible marking is fixed, which makes the state space finite and the memory a run can consume predictable.

## Pan and Select modes

The editor has two cursor modes, toggled from the bottom toolbar dropdown:

| Mode       | Shortcut | Behavior                                               |
| ---------- | -------- | ------------------------------------------------------ |
| **Pan**    | H        | Click and drag to pan the canvas. This is the default. |
| **Select** | V        | Click and drag to draw a selection box around nodes.   |

The canvas remembers where you left each net. Switching to another net and back, or reloading the app, brings back the same position and zoom; a net you open for the first time is fitted to the screen. Camera movement is view state: panning, zooming, and fitting the net do not create a document change or an undo/redo entry.

The canvas follows the selection. Selecting a single item, on the canvas, in the left sidebar or in Diagnostics, centres the canvas on it. The canvas zooms out to show the nodes one arc away, but never so far that names cannot be read: a node further away than that may be out of view. When a panel opens or resizes, a selection that was in view is centred again in what is left of the canvas. Panning or zooming yourself stops the move.

Turn **Follow selection** off in the viewport controls to keep the canvas where you put it. The canvas then glides just far enough to bring a selection into view, and to keep it in view when a panel opens or resizes. The button stays pressed while the canvas follows the selection, and the choice is remembered. It is a setting of the canvas: it works the same whether the left sidebar lists Entities or Definitions.

Hold **Shift** and drag to draw a selection box in either mode. Hold **Cmd** (Ctrl on Windows/Linux) and click a node to add it to the selection, or click a selected node to remove it. A selection box drawn with Cmd held adds the nodes inside it to the selection instead of replacing it. Both work with Shift held as well, whichever key you press first.

With a selection, you can:

- **Move** -- drag selected nodes to reposition them.
- **Delete** -- press **Backspace** or **Delete**.
- **Copy** -- **Cmd+C** (Mac) / **Ctrl+C** (Windows/Linux).
- **Paste** -- **Cmd+V** / **Ctrl+V**. A pasted object whose name the net already has takes the name with a number, as `Queue2`. The code pasted with it follows, so a copied transition reads the copy of its place. A notice names what the paste renamed, such as **Pasted `Queue` as `Queue2`**.

Whether a node must be fully inside or only partially inside the selection box is configurable in [visual settings](visual-settings.md).

<img width="941" height="296" alt="selection" src="https://github.com/user-attachments/assets/174dd165-1be9-45a4-bccf-ffdd2e419d44" />

### Neighbourhood highlight

Selecting a node, or resting the pointer on one, rings it and colours everything one arc away from it:

| Colour     | Meaning                                                                         |
| ---------- | ------------------------------------------------------------------------------- |
| **Blue**   | Feeds the node -- the places it consumes from, or the transitions filling it.   |
| **Orange** | Fed by the node -- the places it produces into, or the transitions draining it. |
| **Purple** | Both at once, so tokens cycle through the node.                                 |

The arcs joining them are cased in the same colours, keeping their own colour inside the casing, so you can read which way tokens flow without tracing arrowheads. Hovering an arc rings the node at each of its ends the same way.

Each highlighted node and arc also carries a white band between its own edge and the colour, lifting it off the canvas. A place keeps its own outline visible throughout the fade, including places without a token type. The [minimap](visual-settings.md) rings and fades its shapes to match, so you can see where the neighbourhood sits in a net larger than the screen.

Nodes further away dim and arcs further away fade back, keeping their shape and position so the net still reads as a whole. The highlight follows the pointer once it comes to rest, not on the way past, so moving across a crowded net does not make it flicker. The rings and the arcs fade in and out. The nodes outside the highlight dim and return in one step, and so do read and inhibitor arcs. Dragging a node starts its highlight immediately and keeps it highlighted until you drop it, even while the pointer is moving. Panning highlights nothing that passes under the pointer: what is under it when you let go is highlighted once the pointer rests. The same holds while the view slides to bring a selection into sight: what is under the pointer when the view stops is highlighted. These fades respect the **Animations** setting and your system's reduced-motion preference.

A selected node stays ringed while you point at something else. If you would rather the pointer left the net alone, turn off **Highlight on hover** in [visual settings](visual-settings.md); selecting a node still highlights it.

## Left sidebar

The left sidebar holds **Entities**, one tree of everything in the net, in the groups below. In Edit mode it can list the net as [definitions](#entities-and-definitions) instead.

| Group                      | Contents                                                             |
| -------------------------- | -------------------------------------------------------------------- |
| **Nodes**                  | All places and transitions. Click to select and open properties.     |
| **Token Types**            | Token types (colours). Click **+** to create a new type.             |
| **Differential Equations** | ODE definitions for continuous dynamics. Click **+** to create.      |
| **Parameters**             | Global parameters available in all user code. Click **+** to create. |
| **Metrics**                | The model's metrics, saved with the net. Click **+** to create.      |
| **Constraints**            | The conditions the model is meant to keep. Click **+** to create.    |
| **Visualizers**            | Pictures of the whole net. Click **+** to create.                    |

The **⋯** menu of a token type, a differential equation or a parameter offers **Duplicate**, which adds an editable copy of it; see [token types](petri-net-extensions.md#typed-vs-untyped-places), [differential equations](petri-net-extensions.md#differential-equations-dynamics) and [global parameters](petri-net-extensions.md#global-parameters).

A group appears only when the net's [extensions](petri-net-extensions.md) allow it: Token Types needs colours, Differential Equations needs colours and dynamics, Parameters needs parameters, Visualizers needs colours. Metrics and constraints are always listed for the root net; they belong to the whole model, so the two groups are not shown while you edit a component. A metric or a constraint that is selected stays selected when you open a component or go back to the root net, and its panel stays open. [Visualizers](net-visualizers.md) belong to the net that is open: the root net and each component have their own. A net with components gets a **Components** panel below the tree, once **Net Components** is switched on in [visual settings](visual-settings.md); that setting is off by default.

A row shows the object's name. An object with a [title](#names-and-titles) shows the title, with its name below it.

Toggle the sidebar with the button in the top-left corner.

The tree is a single Tab stop. Arrow keys move through the rows and select as they move, Shift+Arrow extends the selection, and Enter or Space selects the focused row. ArrowRight on a row reaches its **⋯** menu (or a group's **+** button), and ArrowLeft returns to the row. Group headers collapse with ArrowLeft and expand with ArrowRight.

## Search

Press **Cmd+F** / **Ctrl+F**, or click the magnifying glass at the top of the left sidebar, to search. The search field takes the place of the sidebar's header and filters the list below it as you type, by name or by title: the Entities tree keeps its groups and shows the matching rows, and the Definitions list shows the matching cells. The matched letters are marked. Press **Escape**, or click the cross, to close the search and see the whole list again; the text is still there when you search again.

ArrowDown moves from the search field into the list; arrows then walk the rows and select as they move, and ArrowUp from the first row returns to the field.

## Browser Back and Forward

On hosts with app navigation enabled, Browser **Back** and **Forward** move
through the app locations you visited. This includes switching global
modes or Simulate sections, opening an existing scenario, metric or
experiment, opening or closing their creation drawers, switching nets,
committing a selection, and opening or closing Viewport Settings. Creation
drawers opened from Simulation Settings or the timeline are included too. A
drag-selection gesture creates one location after you finish drawing the
selection box, rather than one for every pointer move.

Browser history restores what you were looking at; it does not undo changes to
the Petri net. Use Petrinaut's Undo / Redo commands for document changes.

## Undo / Redo

Use the **Cmd+Z** / **Ctrl+Z** shortcut to undo the last action. Use the **Cmd+Shift+Z** / **Ctrl+Shift+Z** shortcut to redo the last action.

The recent history is displayed in the top-right corner. Click on a history entry to go back to that state.

## Keyboard shortcuts

Menus, toolbar tooltips, and the command palette show shortcuts as compact outlined keys beside the action label. Modifier keys match your operating system: ⌘ on macOS and Ctrl on Windows/Linux.

| Shortcut           | Action                                 |
| ------------------ | -------------------------------------- |
| N                  | Add Place mode                         |
| T                  | Add Transition mode                    |
| H                  | Pan mode                               |
| V                  | Select mode                            |
| Escape             | Clear selection, return to cursor mode |
| Cmd+A              | Select all places and transitions      |
| Cmd+C              | Copy selection                         |
| Cmd+V              | Paste                                  |
| Cmd+Z              | Undo                                   |
| Cmd+Shift+Z        | Redo                                   |
| Cmd+F              | Search                                 |
| Cmd+Shift+K        | Toggle the AI assistant                |
| Cmd+,              | Open user settings                     |
| Cmd+Shift+L        | Auto-layout and fit the net            |
| Delete / Backspace | Delete selection                       |

On Windows/Linux, use Ctrl instead of Cmd.

## Snap to grid

When enabled, node positions snap to a grid when placing or dragging. Toggle this in [visual settings](visual-settings.md).

## Import and export

From the top-bar menu (hamburger icon), under **Export**:

- **YAML** -- the full SDCPN: places, transitions, arcs, types, dynamics, parameters, scenarios, metrics, **and** canvas positions / display colours. This is the default format, and the one other Petrinaut instances re-import faithfully. It is easier to read and hand-edit than JSON: multi-line code fields (transition kernels, dynamics) appear as indented blocks rather than escaped one-line strings.
- **YAML without visual info** -- the same payload minus node positions and type display colours. Useful when only the logical structure matters (sharing for review, embedding in another tool, comparing two nets without layout noise). On import, the receiving editor applies auto-layout to fill in positions.
- **JSON** / **JSON without visual info** -- the same two payloads encoded as JSON, for tools that expect it.
- **YAML with imports inlined** / **JSON with imports inlined** -- offered when the net imports a library. Each component the net takes from a library is written into the file as a component of its own, so the file reads without the libraries. See [Composition](composition.md).
- **TikZ** -- a `.tex` file with a structural diagram. This is a simplified view: only the place / transition / arc structure is included. Token types, dynamics, read/inhibitor arcs, scenarios, and metrics are **not** encoded. Intended for papers and presentations.

An exported file names its objects. No object carries an id, and an arc or any other link holds the name of what it points to:

```yaml
places:
  - name: Queue
    type: Ticket
  - name: Served
transitions:
  - name: Serve
    inputArcs:
      - place: Queue
    outputArcs:
      - place: Served
```

To add a place by hand, give it a name, and write that name where an arc uses it. A link uses these keys: `place` on an arc, `type` on a place or a differential equation, `equation` in a place's `dynamics`, `component` and `implementation` on a component instance, `instance` and `port` on an arc or a fusion that reaches into a component, and `parameter` in a scenario. What a scenario sets for a place or a parameter is keyed by its name.

A net in which a name breaks its rule, or two objects share a name, is exported with ids instead: there a name would not say which object is meant. What comes from a library keeps the id the library gives it.

**Import**, on the Petrinaut website: loads a net from a `.yaml`, `.yml`, or `.json` file -- the format is detected from the content, so files exported by any Petrinaut version load the same way. A file may name its objects, give them ids, or mix the two. A link that names nothing in the file stops the import, and the message says which one. If node positions are missing, an automatic layout is applied on load.

A net written before names had a rule is brought to it when it is opened or imported. A name written as free text takes the case of its kind, so `Waiting line` becomes `WaitingLine` and a parameter `arrivalRate` becomes `arrival_rate`. A name another object of the same net already has takes a number, as `Served2`. The name the object came with becomes its title, and the code that read the former name is rewritten. Where two places shared a name, the code of a transition follows the place its arcs reach; code that could mean either place stays as written. Arcs and every other link between objects stay as they were. After an import, a notice counts the names that were changed. Where code that reads a former name could not be rewritten, a warning names the objects that hold it, with the component of an object inside one. It stays until you dismiss it or open another net. The warning points to **Diagnostics** where the tab lists the errors. It does not for code inside a component, which **Diagnostics** does not check. Code that reads a name two objects shared may still run, reading the object that kept the name, so the warning asks you to check which of the two it means.

## Auto-layout

From the hamburger menu, select **Layout**, or press **Cmd+Shift+L** (Ctrl+Shift+L on Windows/Linux) on the canvas, to apply an automatic graph layout (ELK) that rearranges all nodes, then fit the result inside the visible canvas around open side and bottom panels. The command-palette action and assistant layout action use the same sequence. The shortcut leaves text fields and code editors alone. Importing a net without positions also lays it out and fits it after the new canvas appears.

**Automatic layout** in the viewport controls draws that layout without changing the net. While it is on, the canvas places each node where **Layout** would put it, left to right in the order tokens flow. The positions you gave the nodes stay in the net: turn it off and they are back. To keep the layout, run **Layout**, which writes the same positions to the net.

- The layout follows the net as you edit it: adding or removing a node or an arc arranges the net again.
- Nodes cannot be dragged while it is on.
- Turning it on or off fits the whole net in the canvas, or centres the selection when the canvas follows it. So does each new arrangement after an edit: a place you add ends in view, where the layout puts it.
- The nodes glide to their new places, and the arcs follow them. On a net of more than 80 nodes they go there in one step, as they do when **Animations** is off in Settings or your system asks for reduced motion.
- The button stays pressed while it is on, and the choice is remembered.
- It is a setting of the canvas: it works the same in every mode, and whether the left sidebar lists Entities or Definitions.

Layout changes node positions and therefore creates an ordinary document change when positions move. The following fit changes only the saved viewport, not the document, mutation history, or provenance. This is useful after importing a net without positions or when a net has become cluttered, but it will not always be an improvement. The item is hidden on a read-only net, which cannot accept the move.
