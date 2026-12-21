# Petri Net Extensions

Petrinaut extends basic Petri nets with typed tokens, continuous dynamics, stochastic firing, and more. This page covers each extension.

Some embedded Petrinaut documents can disable one or more extensions. When an extension is unavailable for the current document, its sidebar sections and property editors are hidden or disabled, diagnostics for its code surfaces are skipped, and saved extension data is ignored by simulation.

## Typed vs untyped places

By default, places hold **untyped tokens** -- they only track a count. Tokens are indistinguishable from each other. This is sufficient for simple flow models.

To give tokens structure, assign a **type** to a place. Each token then carries named dimensions (e.g. `x`, `y`, `velocity`), enabling dynamics, data-dependent transition logic, and [visualizers](#visualizer) that draw each token from its values.

Each dimension has one of five value types, chosen in the **Type** column of the **Dimensions** table:

- **Real** -- a continuous number. This is the only kind of dimension that differential equations (dynamics) can update.
- **Integer** -- a whole number. Values are rounded when stored, and are exact up to ±2^53 (about 9 quadrillion); beyond that they lose precision.
- **Boolean** -- `true` or `false`.
- **UUID** -- a 128-bit identifier, useful for tracking individual entities across places. In code a UUID dimension is a `bigint`. In transition kernel outputs a UUID dimension is optional: leave it out and the engine generates a fresh UUID automatically (deterministically per simulation seed), or set it explicitly with `Uuid.generate()`, a UUID string, or an input token's UUID (to carry an identity through the transition). To derive an identifier from a number or free text such as `order-1`, wrap the value in `Uuid.from(value)`; supplying the non-UUID value directly is a type error.
- **String** -- free-form text, such as a status label or a category name. In code a String dimension is a plain JavaScript string, and strings are compared by value (`token.status === "shipped"` works as expected). Strings are stored efficiently: each distinct value is kept once per simulation run, no matter how many tokens carry it. Kernels and initial markings write String values; dynamics can read them but never change them.

Integer, Boolean, UUID, and String dimensions are **discrete**: their values only change when a transition fires (via a transition kernel), never through dynamics.

**To create a type:**

1. Open the **Token Types** group in the left sidebar.
2. Click **+** to add a new type.
3. Give it a **name**, an optional **title** and a **display colour**.
4. Add dimensions in the **Dimensions** table: click **Add a dimension…** on its last line, type the name (what you type becomes a name such as `position_x`: lower-case words joined by underscores), press Enter, then pick the type. Drag a row by its number, or focus one of its cells and press **Alt** with the up or down arrow, to reorder. The `⋯` menu on a row's number removes it; a type keeps at least one dimension.

<img width="1707" height="1058" alt="token-type" src="https://github.com/user-attachments/assets/eb88fbc9-828e-4f12-842a-968fa86b2038" />

**To assign a type to a place:** select the place, then choose the type from the **Accepted token type** dropdown in the properties panel.

Once a place has a type, its tokens are accessible in code as structured objects, with each dimension typed accordingly. For example, a type with Real dimensions `x` and `y` and a Boolean dimension `active` means each token is `{ x: number, y: number, active: boolean }`.

## Global parameters

Parameters are named values available in all user-authored code: dynamics, firing rate, kernels, metrics, scenarios, and visualizers. Read them as `parameters.<name>`: the `parameters` object is in scope without declaring it (see [Code surfaces and their variables](#code-surfaces-and-their-variables) below). Note that metrics can read these **net parameters** but not scenario parameters.

**To create a parameter:**

1. Open the **Parameters** group in the left sidebar.
2. Click **+** to add a new parameter.
3. Set a **name** (used in code), an optional **title** (shown in lists in place of the name), and a **default value** (can be overridden in the simulation settings). A parameter's name is lower_snake_case (e.g. `infection_rate`) and cannot be a word code reads as something else, such as `constructor`; see [Names and titles](drawing-a-net.md#names-and-titles).

<img width="1697" height="847" alt="parameters-SIR" src="https://github.com/user-attachments/assets/1b1df756-1fac-4201-8262-187473f2aeb6" />

Override parameter values before running a simulation in the **Simulation Settings** panel (see [Simulation](simulation.md#simulation-settings)). This lets you experiment with different values without editing code.

**Example:** the [SIR Epidemic Model](examples.md#sir-epidemic-model) defines `infection_rate` and `recovery_rate` as parameters, used in its transition lambdas.

## Code surfaces and their variables

Kernel, firing rate/predicate, differential equation, visualizer, metric, and scenario code is a plain function body ending in `return`. The variables each surface needs are in scope without declaring them:

| Code surface                                              | Variables in scope                        | Must return                                             |
| --------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------- |
| [Transition kernel](#transition-kernel)                   | `input`, `parameters`                     | tokens for each typed output place, keyed by place name |
| [Firing rate / predicate](#firing-rate--predicate)        | `input`, `parameters`                     | `true`/`false` (predicate) or a rate (stochastic)       |
| [Differential equation](#differential-equations-dynamics) | `token` or `tokens`, `parameters`         | one derivative object per coupled token                 |
| [Visualizer](#visualizer)                                 | `tokens`, `parameters`, `width`, `height` | one `<Visualizer.Svg>` element                          |
| [Net visualizer](#net-visualizers)                        | `places`, `parameters`, `width`, `height` | one `<Visualizer.Svg>` element                          |
| Metric (see [Experiments](experiments.md#metric-charts))  | `state`, `parameters`                     | a finite number                                         |
| Scenario initial state (see [Scenarios](scenarios.md))    | `parameters`, `scenario`, `range`         | tokens or counts, keyed by place name                   |

`input` holds one entry per input place of the transition, keyed by place name: the tokens it delivers and the place's token count (see [Reading input places](#reading-input-places)); `token` is the token a differential equation integrates, and an equation that couples several tokens sees them as the `tokens` tuple instead; `state` exposes every place's tokens and counts to a metric.

Legacy `TransitionKernel(...)`, `Lambda(...)`, `Dynamics(...)` (one parameter per coupled token, then `parameters`), and `Visualization(...)` exports still run. Deprecation hints explain how to migrate them to function bodies.

### Migrating older code

Remove the export, wrapper call, and callback declaration, keeping the callback's body. For an expression callback, add `return`:

```ts
// Before
export default Lambda(
  (input, parameters) => input.Queue[0].priority > parameters.threshold,
);

// After
return input.Queue[0].priority > parameters.threshold;
```

If the callback renamed or destructured its arguments, keep equivalent local bindings using the ambient variables before the body. For example, replace a kernel parameter `{ Queue: queue }` with `const { Queue: queue } = input;`.

Equations written before equations composed are converted when the net loads, whether from a file, from the browser's saved nets, or from HASH. The place's single equation becomes the first entry of its **Dynamics** list, the equation couples one token, and a body that ended in `return tokens.map(...)` over every token becomes the callback's own body reading `token`, comments included. A body the conversion cannot keep exact, because the callback reads the index or the code reads `tokens` elsewhere, is kept as written, and a diagnostic asks for the one-token form.

For visualizers, replace the root `<svg>` and its closing tag with `<Visualizer.Svg>`. Move `style.backgroundColor` to the `backgroundColor` property, retain an explicit `viewBox` when the drawing needs fixed coordinates, and remove root `width`, `height`, `style`, `borderRadius`, and `preserveAspectRatio`. Move inherited paint or text styles such as `fill` and `fontSize` to a child `<g>`. Nested legacy SVG viewports retain their sizing and clipping; do not nest `Visualizer.Svg`.

Use function bodies and `Visualizer.Svg` for new code, including AI-generated code. Preserve the drawing’s behavior when migrating older code.

## Differential equations (dynamics)

Differential equations define how token data evolves continuously over time. They are integrated at each simulation step using the Euler method.

**Setup:**

1. Create a differential equation in the **Differential Equations** group (left sidebar).
2. Give it a name, associate it with a **type** (the equation applies to tokens of that type) and choose how many **Tokens** it couples (one, usually).
3. Select a place of that type and add the equation from the **Add an equation…** line of its **Dynamics** section. The switch in the section header runs or pauses the place's dynamics. Click a listed equation to open its properties and code.

**Function body:**

```ts
const { x, y } = token;
return { x: /* dx/dt */, y: /* dy/dt */ };
```

The code is a plain function body ending in `return`, with `token` (the token being integrated) and `parameters` (the global parameters) in scope. It runs once per token in the place and returns one derivative object with entries for the type's **Real** dimensions only. Integer, Boolean, UUID, and String dimensions are discrete: dynamics leave them unchanged (they can be read from the token, but returning a derivative for them is a type error). A type with no Real dimensions has no dynamics to run. The module style declares the token as a parameter: `export default Dynamics((token, parameters) => ({ ... }))`.

<img width="1707" height="1055" alt="diff-equations" src="https://github.com/user-attachments/assets/bb18dc15-e43c-4233-974a-70ff9a0c1978" />

**Example:** in [Probabilistic Satellite Launcher](examples.md#probabilistic-satellite-launcher), the orbital dynamics equation computes gravitational acceleration to update a satellite's position and velocity each step.

### Equations over several tokens

The **Tokens** select in the equation's properties sets how many tokens the equation couples. With **2 tokens** and above, the body sees `tokens`, a tuple of that many distinct tokens, in place of `token`. It runs once per combination, taken in the place's order, and returns an array with one derivative object per token in the same order. The simulator adds every combination's contribution to each token's derivative, so a pairwise force written once pulls on both tokens of every pair. A place holding fewer tokens than the equation couples gets no contribution from it. The select offers one to four tokens. A file can set up to eight; a larger number is refused on import, and an equation that carries one shows a diagnostic and does not run.

```ts
// A mutual attraction over every pair of tokens
const k = parameters.attraction_constant;
const [a, b] = tokens;
const dx = b.x - a.x;
return [{ vx: k * dx }, { vx: -k * dx }];
```

Switching the number of tokens replaces the starting template; code you have edited is kept for you to adapt. In the module style the equation declares one parameter per token: `export default Dynamics((a, b, parameters) => [ ... ])`.

### Composing equations

A place can run several equations at once: its **Dynamics** section lists them in a table, in order. **Add an equation…** on the last line offers the type's equations not listed yet. Drag a row by its number, or focus one of its cells and press **Alt** with the up or down arrow, to reorder; the `⋯` menu on a row's number opens or removes the equation, and **Delete** on the number removes it too. Each step, every listed equation's derivatives are summed before the integration step, so an orbit equation over one token and an attraction over every pair combine into one motion. Removing an equation from the net removes it from every place that composed it, and changing a place's type clears its list.

The [GPU backend](experiments.md#compute-backend) integrates one equation over one token per place; a net that composes several, or couples several tokens, runs on the CPU, and the backend names the place.

**Example:** [Satellites with Attraction](examples.md#satellites-with-attraction) composes the one-token orbit equation with a two-token mutual attraction.

Files saved by earlier versions, where a place named one equation and every equation covered the whole place at once, open with that equation as the place's only term, coupling one token, and with their `tokens.map(...)` bodies converted as described under [Differential equations](#differential-equations-dynamics).

## Visualizer

Visualizers draw a place’s tokens before or during simulation. Enable **Visualizer** in the place’s properties, then open its code editor. Use **Load default template** to start.

### Preview and edit

- Hover or focus the place’s eye button for a temporary preview; click to keep it open. Close it with **×** or Escape.
- Drag the picture to move it; resize from an edge or corner. Hold Alt to resize from the center. Keyboard users can focus the move or resize handle and use arrow keys, with Shift for larger steps.
- Windows follow their place and keep a constant screen size when the Canvas zooms. Use **Fix position on screen** to stop following, or **Follow place** to resume. Windows stay within the viewport; a small attachment identifies their place.
- **Edit visualizer code** opens the expanded editor. Editor focus shows a highlighted preview. You can edit during simulation without restarting it; the previous drawing remains visible while code compiles.

### Drawing

Return one `<Visualizer.Svg>` from a JavaScript function body. `tokens`, `parameters`, `width`, and `height` are already in scope; dimensions are the drawable window size in pixels.

```jsx
return (
  <Visualizer.Svg backgroundColor="#eff6ff">
    {tokens.map(({ x, y }, index) => (
      <circle key={index} cx={x * width} cy={y * height} r={5} fill="red" />
    ))}
  </Visualizer.Svg>
);
```

This example expects token coordinates between 0 and 1.

A place with no type draws too. Its tokens carry no values, so `tokens.length` is the place's token count and `tokens.map((_, index) => ...)` draws one mark per token:

```jsx
return (
  <Visualizer.Svg backgroundColor="#f8fafc">
    <text x={12} y={20} fontSize="12">
      {tokens.length} in stock
    </text>
    {tokens.map((_, index) => (
      <rect
        key={index}
        x={12 + index * 18}
        y={32}
        width={14}
        height={14}
        rx={3}
        fill="#2563eb"
      />
    ))}
  </Visualizer.Svg>
);
```

Reading a value off such a token is an error. A place of this kind that holds more than 1,000,000 tokens shows a message in place of its drawing.

| Property          | Default      | Purpose                                                                     |
| ----------------- | ------------ | --------------------------------------------------------------------------- |
| `backgroundColor` | Transparent  | Fill the whole window.                                                      |
| `origin`          | `"top-left"` | Use `"center"` to put `(0, 0)` at the center; positive Y points down.       |
| `viewBox`         | Automatic    | Fit fixed `"x y width height"` bounds proportionally. Use this or `origin`. |
| `navigation`      | `"none"`     | Use `"pan-zoom"` to navigate inside the drawing.                            |

Without `viewBox`, one drawing unit is one screen pixel. Use `width` and `height` for layouts that adapt to resizing, or `viewBox` for fixed drawings. Petrinaut controls the root SVG’s size and window styling; use drawing attributes and styles on child elements.

With `navigation="pan-zoom"`, activate the hand button to drag the scene and scroll or pinch to zoom. Drag the top strip to move the window instead. Arrow keys pan, +/− zoom, and **Reset view** or 0 restores the initial framing. Escape exits navigation. Before navigation, the drawing fits the window as it resizes. After navigation, the camera stays where you left it through simulation updates, edits, and resizing.

### Supported code

Visualizers support the [expression subset](#supported-code-subset), token collection methods (`map`, `filter`, `slice`, `reduce`), template literals, and `toFixed`. Use SVG shapes, groups, text, gradients, and definitions; use `<text>` or `<tspan>` for labels.

Types are inferred. The [code editor](code-editor.md) reports errors as you type. Imports, hooks, arbitrary function calls, scripts, HTML, event handlers, and external URLs are rejected, except the model files a [3D scene](#3d-scenes) declares. Visualizer errors do not stop simulation.

Attribute and style values support CSS colors, gradients, shapes, math, transforms, and local references such as `url(#marker)`. Image-loading functions, escaped external URLs, and unsupported CSS functions are rejected, including values computed from tokens or parameters. Text children are unaffected.

Older `Visualization(...)` wrappers and native `<svg>` remain supported with deprecation hints. See [Migrating older code](#migrating-older-code).

### 3D scenes

A visualizer can draw in 3D: return one `<Visualizer.Scene>` in place of `<Visualizer.Svg>`. The code reads the same values and follows the same rules, and the scene is drawn wherever the visualizer is: a place's window, the **Visualizer** and **Timeline** tabs of a net, and the card of a component instance.

```jsx
return (
  <Visualizer.Scene navigation="orbit">
    <box position={[0, -0.05, 0]} size={[6, 0.1, 2]} color="#e2e8f0" />
    {tokens.map((token, index) => (
      <sphere
        key={index}
        position={[index * 0.5 - 2.5, 0.2, 0]}
        radius={0.2}
        color="#2563eb"
      />
    ))}
    <label position={[0, 1, 0]}>{tokens.length} parts</label>
  </Visualizer.Scene>
);
```

A scene has no pixels. Positions are `[x, y, z]` in units of your choosing, with `y` pointing up. Rotations are `[x, y, z]` in radians. Each element is centred on its position.

| Element                | Draws                                                    | Its own attributes                                      |
| ---------------------- | -------------------------------------------------------- | ------------------------------------------------------- |
| `<box>`                | A box                                                    | `size`: a number, or `[x, y, z]`. Default 1             |
| `<sphere>`             | A sphere                                                 | `radius`. Default 0.5                                   |
| `<cylinder>`, `<cone>` | An upright cylinder or cone                              | `radius`, default 0.5, and `height`, default 1          |
| `<group>`              | Nothing itself: it moves, turns and scales what it holds |                                                         |
| `<model>`              | A model the scene declares, see [Models](#models)        | `name`, and `size`                                      |
| `<label>`              | Text at a point, facing the viewer                       | `fontSize` in pixels, default 12. Its children are text |

Solids, groups and models take `position`, `rotation` and `scale`, a number or `[x, y, z]`. Solids and labels take `color`, any CSS colour. Solids take `opacity`, from 0 to 1. A label takes `position` and is drawn over the scene, in front of everything.

| Property          | Default         | Purpose                                                        |
| ----------------- | --------------- | -------------------------------------------------------------- |
| `backgroundColor` | Transparent     | Fill the whole picture.                                        |
| `camera`          | Automatic       | Where the viewer stands, as `[x, y, z]`.                       |
| `target`          | Automatic       | The point the viewer looks at.                                 |
| `projection`      | `"perspective"` | Use `"orthographic"` for a view with no vanishing point.       |
| `navigation`      | `"none"`        | Use `"orbit"` to turn the scene.                               |
| `models`          | None            | The models the scene draws, each a name and the URL of a file. |

With no `camera`, the viewer stands above and to the front right, far enough back to see everything drawn, and steps back as the scene grows. Set `camera` and `target` for a view that stays still.

With `navigation="orbit"`, activate the **Orbit** button, then drag to turn the scene and scroll to zoom. Arrow keys turn, +/− zoom, and **Reset view** or 0 restores the view the code declares. Escape exits.

#### Models

A scene can draw models made in other tools, such as a machine or a vehicle. Declare each one on the root, as a name and the URL of a binary glTF file (`.glb`), then draw it by name as many times as you need:

```jsx
return (
  <Visualizer.Scene models={{ Truck: "https://example.com/models/truck.glb" }}>
    {places.Yard.tokens.map((truck, index) => (
      <model key={index} name="Truck" position={[index * 3, 0, 0]} size={2} />
    ))}
  </Visualizer.Scene>
);
```

The net stores the URL and not the model, so a model adds one line to the file whatever its size.

On the Petrinaut website, **Load example** in the menu has **Satellite Launcher in 3D** and **Machine Showroom**, nets whose scenes draw models the site serves.

- A URL is written out in full, as a string: an `http(s)` address, a path on the site that serves Petrinaut, or a `data:` URL that holds the file. It cannot be computed from a token or a parameter. The `name` of a `<model>` can be, so a token can choose among the models declared: `name={truck.loaded ? "FullTruck" : "EmptyTruck"}`.
- `size` scales the model so that its longest side has that length, centres it, and stands it on its position. Without `size` the model keeps the units and the origin of its file.
- A file on the site that serves Petrinaut, or inside a `data:` URL, loads at once. A file on another site loads after you press **Load models from** that site on the scene, in a place's window or in the net's open visualizer. Loading it tells that site this net was opened, so Petrinaut asks once for each site, and again after the page reloads. Until a model has loaded, a pale box stands in for it.
- The file must hold its meshes and textures itself, be no larger than 16 MB, and be on a site that lets other sites read it. Files compressed with Draco, Meshopt or Basis Universal are not supported yet, and animations do not play. A model that cannot be loaded shows the reason on the scene.

### Net visualizers

A net can have visualizers of its own. Each draws the net's whole state in one picture: every place of the net, with its tokens. The root net has a list of them, and so does each [component](composition.md). A list can hold several, or none.

The **Visualizers** section of the left sidebar lists them, above **Nets**. It belongs to the net that is open: the root net, or the component you opened from the Nets list. The **+** in its header adds a visualizer, which starts from one bar per place, and opens it. A row shows the visualizer's title when it has one, then its name.

Click a row to open that visualizer:

- Its picture takes the place of the canvas, over the room the panels leave. During a simulation it follows the run.
- The properties panel shows its **Name**, **Title**, **Description** and **Code**. A name starts with a capital letter and is unique in its net, as a place's is.
- The panel's menu has **Load default template** and **Move to first**. For a component, **Move to first** reads **Draw on instance cards**.
- The bin in the panel's header deletes the visualizer. So does the bin on its row, or Delete with the row in focus.

**Back to the net** above the picture closes the visualizer and shows the canvas where you left it. Escape does the same.

You can add, edit and remove visualizers during a simulation. With no visualizer open, the [Timeline](simulation.md#timeline) tab of a run draws the one you pick there beside its chart.

The code is written as a place's visualizer is, with `places` in scope in place of `tokens`. `places` holds every place of the net by name. Each has a `count`, the number of tokens it holds, and `tokens`, one object per token with the dimensions of the place's type. A place with no type has tokens that carry nothing: read its `count`, or map over its `tokens` to draw one mark each.

```jsx
const queue = places.Queue.tokens;
return (
  <Visualizer.Svg viewBox="0 0 200 124">
    <text x="12" y="18" fontSize="10">
      {places.Done.count} done
    </text>
    {queue.slice(0, 9).map((job, index) => (
      <circle
        key={index}
        cx={20 + index * 20}
        cy={40}
        r={job.size / 2}
        fill="#2563eb"
      />
    ))}
  </Visualizer.Svg>
);
```

A component's first visualizer is also drawn on the card of each of its instances, under the instance's ports. Each card draws the same code over the state of its own instance, so two instances of one component show different pictures. `places` holds the places of the component as that instance runs them: a port fused with a place of the net around it reads that place's tokens. `parameters` holds the instance's own parameter values. The card's picture is 200 wide and 124 high: give the drawing a `viewBox` of that shape and it fits the card and the open visualizer alike. A [3D scene](#3d-scenes) fits a picture of any shape.

While a component is open, the picture of its visualizer shows the state of its first instance, or the component with no token when nothing instantiates it yet. An instance of an interface draws the first visualizer of the implementation that runs for it.

Errors in a net's visualizer are underlined in its editor and listed in the Diagnostics tab under **Net**, with the name of the component or **Root**, each under the name of its visualizer. Clicking one opens the net and that visualizer. They do not stop a simulation.

See [Satellites](examples.md#probabilistic-satellite-launcher) for a centered scene and [Supply Chain](examples.md#supply-chain-with-disruption) for responsive charts.

#### Visualizers drawn by a plugin

A [plugin](visual-settings.md#plugins) can draw a net's visualizers in a picture language of its own. Its row under **User settings → Plugins** carries the tag **Draws: Net visualizers**.

- While such a plugin runs, the **+** of the Visualizers section opens a menu: **Drawn by the editor**, then one entry per plugin. A visualizer added from a plugin's entry starts from that plugin's template.
- The properties panel shows the plugin under **Drawn by**. The code is written in the plugin's language, and **Load default template** loads the plugin's template.
- The plugin reads the code. What it finds wrong is underlined in the editor, and the first problem shows over the picture, which keeps the last code that read. These problems are not listed in the Diagnostics tab.
- During a simulation the plugin is given each firing as play passes it, so it can animate from one state to the next. A scrub, a pause, a move back and the fastest speed show the state at once. Turning off **Show animations** in [User settings](visual-settings.md) or turning on reduced motion on your device ends any animation in progress and shows each new state immediately. Playback continues.
- A plugin that is switched off, stopped on an error or absent from the editor draws nothing: the picture says which plugin is missing. The visualizer and its code stay in the file.

A saved file keeps the plugin's identifier with the visualizer, under `plugin`. Another editor without that plugin opens the file and shows the visualizer's name and code.

#### Animated 3D scenes

The **Animated 3D scene** plugin draws a net's visualizer as a [3D scene](#3d-scenes) whose elements move when a transition fires. An editor has it when its host passes it, as the Petrinaut website does: the **+** of the Visualizers section then offers **Animated 3D scene**.

Animated scenes use studio lighting with faint shadows, and a pale grey background unless you set `backgroundColor`. The finish follows `color`: dark colours look matte, mid-tone greys look like brushed metal and stronger colours look painted. Translucent solids let light through. The lights change a colour a little: most colours come out lighter than written, and a near-white `color` or a bright `backgroundColor` a shade darker.

The code returns one `<Animated.Scene>`. It takes the elements and the properties of `<Visualizer.Scene>`, and every element takes four more attributes:

| Attribute | Purpose                                                                                                                      |
| --------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `key`     | Makes the element the same thing from one state of the net to the next. The `id` of a token is the usual key.                |
| `move`    | How the element gets from where it was to where it is: `duration`, `delay`, `ease` and `arc`.                                |
| `enter`   | Where a new element comes from: attributes of the element, such as `position` or `opacity`, and the timing fields of `move`. |
| `exit`    | Where an element that is gone goes to, written as `enter` is.                                                                |

```jsx
return (
  <Animated.Scene navigation="orbit">
    <box position={[0, -0.05, 0]} size={[8, 0.1, 4]} color="#e2e8f0" />
    {places.Dock.tokens.map((part, index) => (
      <box
        key={part.id}
        position={[index - 3, 0.3, -1]}
        size={0.6}
        color="#94a3b8"
        enter={{ position: [-6, 0.3, -1], opacity: 0 }}
      />
    ))}
    {places.Truck.tokens.map((part, index) => (
      <box
        key={part.id}
        position={[index - 3, 0.3, 1]}
        size={0.6}
        color="#2563eb"
        move={{ duration: 0.8, arc: 1, on: { Load: { delay: 0.2 } } }}
        exit={{ position: [6, 0.3, 1], opacity: 0, duration: 0.4 }}
      />
    ))}
  </Animated.Scene>
);
```

Here a part delivered to `Dock` fades in from the left. When a transition moves its token to `Truck`, the same box travels to the other row over 0.8 seconds, lifted on the way, and turns blue. When a transition consumes the token, the box slides out to the right and fades.

- **Keep the identity of a token.** Give the type a **UUID** dimension and forward it in each transition kernel, as in `id: input.Dock[0].id`. A token whose kernel leaves the `id` out gets a new one, and is drawn as a new element.
- **A key names one element in the whole scene.** An element keeps its key wherever the code draws it, under any group. A second element with the same key is drawn where the code puts it, without moving, and the picture says which key it is.
- **`duration` and `delay` are seconds of the run.** A move takes as long on the timeline at every playback speed. Without `move`, an element with a key takes 0.6 seconds.
- **`ease`** is `"linear"`, `"in"`, `"out"` or `"inOut"`, the default. **`arc`** raises the middle of the way by that many units, 0 by default.
- **`on` gives other values for one transition.** Under `move`, `enter` or `exit`, the fields under a transition's name replace the ones outside when that transition fired: `on={{ Load: { delay: 0.2 } }}`. A name that is no transition of the net is an error.
- **An element told to move again before it arrived** goes on from where it is to its new place, in the time of a move. It does not reach the place it was on its way to. It is moving already, so the new move does not ease in: `"inOut"` runs as `"out"`, and `"in"` as `"linear"`, and it does not wait for its `delay` again. An element still waiting for its `delay` keeps the time it has waited.
- **A value that changes between two firings is drawn as it is.** In a net with dynamics, an element follows such a value with no delay, and one that is on its way is carried along with it.
- **Every number, vector and colour of an element changes on the way**: its position, rotation, scale, size, colour and opacity.
- **An element with no key is drawn as written.** `move`, `enter` and `exit` do nothing on it, and the editor underlines them.

With no `camera`, the view fits the elements that have no key, so it stays still while the others move. With `navigation="orbit"`, drag the picture to turn the scene, scroll to zoom, and double-click to restore the view.

During playback, the scene animates each firing. Stepping forward also animates the move unless the net has dynamics, in which case the scene shows the new state immediately. Scrubbing, pausing, stepping back and resetting show the state at once, as for [every plugin's picture](#visualizers-drawn-by-a-plugin).

On the Petrinaut website, **Load example** in the menu has **Animated Factory Line**: a factory whose parts carry an `id` from delivery to shipping. Open **Factory floor** in its Visualizers section, then start a simulation.

## Transition kernel

The transition kernel defines how input tokens are transformed into output tokens when a transition fires.

The **Transition Results** editor is shown only when the transition has at least one coloured output place. If every output place is uncoloured, leave the kernel empty; the engine creates the right number of plain tokens from the output arc weights.

When a coloured output arc first makes a kernel available, Petrinaut inserts a starter template based on the transition's typed output places. You can replace or edit that code directly.

```ts
return {
  OutputPlace: [{ x: input.InputPlace[0].x + 1 }],
};
```

The code is a plain function body ending in `return`, with `input` and `parameters` in scope. Older documents may wrap the same code as `export default TransitionKernel((input, parameters) => { ... })`; that form still works.

`input` is keyed by **place name** (see [Reading input places](#reading-input-places)). For a typed place, the value is a tuple of token objects -- one entry per token consumed from that arc, sized to the arc weight. The return value is keyed by **output place name**, each containing an array of token objects to produce sized to the output arc weight. Output values must match each dimension's type: numbers for Real and Integer dimensions (Integer values are rounded), `true`/`false` for Boolean dimensions, plain text for String dimensions (the editor requires the field; a value that is missing at runtime falls back to the empty string), and for UUID dimensions either nothing at all (omit the field to auto-generate a fresh identifier from the simulation seed), `Uuid.generate()`, `Uuid.from(value)`, a UUID string, or a forwarded input token's UUID. Transition kernels are the only place discrete (Integer/Boolean/UUID/String) dimensions get new values.

**Uncoloured output places do not need to appear in the return value** -- the engine generates the correct number of plain tokens automatically based on the output arc weight. Coloured output places must appear with one token object per token produced.

### Reading input places

Every place joined to the transition by an input arc -- standard, read or inhibitor, typed or not -- appears in `input` under its name. Output-only places do not appear.

| Input place                        | `input.Place[0]`, `input.Place[1]`, ...                     | `input.Place.count`     |
| ---------------------------------- | ----------------------------------------------------------- | ----------------------- |
| Typed, on a standard or read arc   | the tokens the transition takes, one per unit of arc weight | the place's token count |
| Uncoloured, or on an inhibitor arc | not available                                               | the place's token count |

`input.Place.count` is how many tokens the place holds when the transition is evaluated, including the ones this firing would consume. It is the same whichever tokens the transition picks, so a rate can follow the marking. A mass-action rate, for example, multiplies a rate constant by the counts of the input places:

```ts
return parameters.beta * input.Susceptible.count * input.Infected.count;
```

Tokens from **read arcs** are delivered like standard input arcs, but are not consumed when the transition fires. Inhibitor arcs deliver no tokens, but their place's count is readable.

`input.Place.length` still works but is deprecated: it is the arc weight, a constant. The editor strikes it through; write the number instead, or read `.count` for the place's token count.

Use the menu in the code editor header to **Load default template** for a starting point.

### Distributions

Kernel output values are plain numbers, booleans, or strings. When stochasticity is enabled for the document, values for **Real** dimensions can also be `Distribution` objects for stochastic output (discrete dimensions -- Integer, Boolean, UUID, and String -- always take plain values):

- `Distribution.Gaussian(mean, standardDeviation)`
- `Distribution.Uniform(min, max)`
- `Distribution.Lognormal(mu, sigma)`

Use `.map(fn)` to transform a sampled value:

```ts
const angle = Distribution.Uniform(0, 2 * Math.PI);
return {
  Space: [
    {
      x: angle.map((a) => Math.cos(a) * 80),
      y: angle.map((a) => Math.sin(a) * 80),
    },
  ],
};
```

The underlying random sample is drawn once and shared across chained `.map()` calls, so `x` and `y` above are derived from the same angle.

If stochasticity is disabled, `Distribution` is not available in transition kernels. Use fixed output values instead.

## Firing rate / predicate

A transition can have a **firing rate** or **predicate** that controls when it fires, once structurally enabled (sufficient tokens in input places). When both modes are meaningful, choose between them in the transition properties:

The **Firing Time** editor is shown when at least one lambda mode is meaningful:

- **Stochastic rate** is available when stochasticity is enabled for the document.
- **Predicate** is available when stochasticity is enabled for the document, or when colours are enabled and the transition has at least one standard or read input arc from a coloured place.

If neither condition applies, the transition has no lambda editor. It fires whenever its structural arc conditions are satisfied.

### Predicate

The function returns a **boolean**. The transition fires immediately when it returns `true`.

```ts
return input.MyPlace[0].progress >= 1.0;
```

Like kernels, lambda code is a plain function body with `input` and `parameters` in scope (the older `export default Lambda((input, parameters) => { ... })` form still works).

Use predicates for deterministic guards based on token state.

A predicate takes no time. A net of predicates alone, with no dynamics, is [untimed](simulation.md#timed-and-untimed-nets) and runs step by step. In a timed net a predicate needs at least one input place: see [Predicates in a timed net](simulation.md#predicates-in-a-timed-net).

### Stochastic rate

The function returns a **number** representing the average firing rate per second:

- `0` -- disabled (will not fire).
- Any positive number -- average rate (e.g. `2.0` means roughly twice per second).
- `Infinity` -- fires immediately when enabled.

```ts
return parameters.rate;
```

The same `input` rules from the [Transition kernel](#transition-kernel) section apply (see [Reading input places](#reading-input-places)). A rate can read the token counts of its input places, which is how to write mass-action and other population-dependent rates: `parameters.gamma * input.Infected.count` fires more often the more tokens Infected holds. The rate is the transition's total rate, not a rate per token. A transition with **no input arcs** therefore sees an empty `input` and is always structurally enabled -- this is how you model exogenous arrivals (see [Source transitions](useful-patterns.md#source-transitions-exogenous-arrivals)).

## Inhibitor arcs

An inhibitor arc is a special input arc that **prevents** a transition from firing when the source place has tokens equal to or greater than the arc weight -- the opposite of a normal arc.

**To set:** select an input arc (place to transition) and switch its **Type** to **Inhibitor** in the properties panel. Only input arcs can be inhibitor.

**Semantics:** the transition is enabled (on this arc) when the source place has **fewer tokens than the arc weight**. With the default weight of 1, this means the place must be empty.

Inhibitor arcs **do not consume tokens** when the transition fires.

<img width="757" height="577" alt="Visual appearance of inhibitor arcs: a solid line crossed by evenly spaced perpendicular tick marks" src="https://github.com/user-attachments/assets/84bcc51a-5dbb-476f-9c01-081c77ecf06f" />

**Example:** in [Deployment Pipeline](examples.md#deployment-pipeline), inhibitor arcs from "IncidentBeingInvestigated" and "DeploymentInProgress" block new deployments while an incident is open or a deployment is already running.

## Read arcs

A read arc is a special input arc that **requires** tokens to be present and exposes those tokens to the transition lambda and kernel, but **does not consume** them when the transition fires.

**To set:** select an input arc (place to transition) and switch its **Type** to **Read** in the properties panel. Only input arcs can be read arcs.

**Semantics:** the transition is enabled (on this arc) when the source place has **at least the arc weight** in tokens. For coloured places, the lambda and transition kernel receive a tuple of tokens under `input.SourcePlaceName`, sized to the arc weight. If the transition fires, those read tokens remain in the source place.

Use read arcs when a transition needs to inspect shared state, permission tokens, sensor readings, or another entity's attributes without moving that token through the transition.

## Diagnostics

The **Diagnostics** tab in the bottom panel shows problems in your code (dynamics, firing rate, kernels, visualizers), grouped by entity. Click a diagnostic to open the code it is in: the entity is selected, its [code section fills the Properties Panel](code-editor.md#fill-the-panel), and the cursor is where the problem starts, with that line in view.

Above the problems, the tab reads [the class of the net](simulation.md#the-class-of-a-net): whether it is timed, how it is coloured and whether it is stochastic.

A **Names** group lists every object whose name cannot stand: a name that is not written as its kind requires, or one that another object already has. Names are unique within a net, whatever the kind: a place, a transition, a token type, a differential equation, a parameter and a component instance cannot share one, and in the root net neither can a metric or a scenario. The attributes of a token type are unique within that type, the parameters of a scenario within that scenario, and components among the components. Each entry is an error and stops a run, like an error in code. Click one to open the net of its object and select it. The editor refuses a rename that would make two objects share a name, so these entries come from a net that was loaded or merged with them.

Petrinaut only reports diagnostics for code surfaces that are active for the current document and graph shape. For example, a hidden firing-time editor or a transition with no coloured outputs will not produce lambda or kernel diagnostics.

Diagnostics come in three severities:

- **Errors** (red) -- TypeScript type/syntax errors, code that falls outside Petrinaut's supported code subset (see below), and a [predicate with no input place in a timed net](simulation.md#predicates-in-a-timed-net), listed under the transition's firing rate. These must be resolved before running a simulation: pressing Play with unresolved errors opens the Diagnostics tab instead of starting the simulation. The status indicator in the bottom toolbar shows a red cross while errors remain. Errors in a [visualizer](#visualizer) are the exception: they are listed under the place, but they never stop a run, and the indicator stays amber for them.
- **Warnings** (amber) -- code that runs, but most likely not as you meant. They do not block simulation. Examples: `Math.random()` makes runs non-reproducible (prefer `Distribution.Uniform`), or a firing rate that is always 0 so the transition can never fire.
- **Notes** (grey) -- remarks that need no action. Examples: a `const` binding that is never used, or one distribution feeding several output attributes (they all receive the same sampled value).

The status indicator in the bottom toolbar counts errors and warnings. Notes are listed in the tab and left out of that count: a net whose only diagnostics are notes shows the green check.

Each entity's heading counts its errors, warnings and notes apart, as in `1 error, 2 notes`. An error is listed in red, a warning in amber and a note in grey; a hint is listed as a note.

### Supported code subset

Dynamics, firing-rate, transition-kernel, metric and visualizer code is compiled by Petrinaut's own compiler, which accepts a focused expression subset rather than arbitrary programs:

- `const` bindings (including destructuring like `const { a, b } = parameters` or `const [first] = input.Place`), a final `return`, and guard clauses (`if (condition) return value;`).
- Arithmetic, comparisons, boolean logic, ternaries, and `Math.*` functions.
- Token access (`input.Place[0].attr`), input place counts (`input.Place.count`), and `Distribution.*` constructors (with `.map` transforms). `input.Place.length` is deprecated (see [Reading input places](#reading-input-places)).
- Collection operators depend on the code surface: dynamics and statically sized transition token arrays support `.map(...)`; metric place-token arrays support `.reduce(...)` and `.concat(...)`, but not `.map(...)`. On the GPU, `.reduce(...)` over one place's tokens compiles to a loop; `.concat(...)` keeps a metric on the CPU.
- In metric code, place state access via `state.places.<Name>.count` and `state.places.<Name>.tokens` (a metric must `return` a number). `state.places.<Name>.tokens.length` is deprecated: read `state.places.<Name>.count`. Net parameters are available ambiently as `parameters.<name>` (scenario parameters are not).

Loops, `let`/`var`, object spread and arbitrary function calls are rejected with an error pointing at the offending code and suggesting the idiomatic alternative. Visualizers add JSX elements from a fixed SVG set, template literals, `.filter`, `.slice` and `.toFixed`; see [Visualizer](#visualizer). This is what lets Petrinaut analyze your model (e.g. which parameters a rate depends on) and compile it to fast code that reads token values directly from the simulation's internal buffers — metrics included, so they stay cheap even across thousands of Monte Carlo runs. Scenario code is not affected by this subset.
