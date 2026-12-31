# Net Visualizers

A net can have visualizers of its own. Each draws the net's whole state in one picture: every place of the net, with its tokens. The root net has a list of them, and so does each [component](composition.md).

## Add and open a visualizer

The **Visualizers** group of the left sidebar lists those of the net that is open. The **+** in its header adds one and opens it. Select a visualizer to open it:

- Its picture takes the place of the canvas. During a simulation it follows the run.
- The properties panel shows its **Name**, **Title**, **Description** and **Code**. A name starts with a capital letter and is unique in its net, as a place's is.

**Back to the net** above the picture closes the visualizer and shows the canvas where you left it. Escape does the same. You can edit and delete a visualizer during a simulation.

While a picture is open, the [keyboard shortcuts](drawing-a-net.md#keyboard-shortcuts) that act on the canvas do nothing. **Cmd+C** (Ctrl+C on Windows/Linux) copies the text selected in the picture.

## Write the code

The code is written as a [place's visualizer](petri-net-extensions.md#visualizer) is, with `places` in scope in place of `tokens`. `places` holds every place of the net by name. Each has a `count`, the number of tokens it holds, and `tokens`, one object per token with the dimensions of the place's type. A place with no type has tokens that carry nothing: read its `count`, or map over its `tokens` to draw one mark each.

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

## In a component

While a component is open, its visualizer shows the state of the component's first instance, or the component with no token when nothing instantiates it yet. `places` holds the places of the component as that instance runs them: a port fused with a place of the net around it reads that place's tokens. `parameters` holds the instance's own parameter values.

## When there is no picture

Code that fails on the state shown, such as one that reads the first token of an empty place, says so in place of the picture. The picture comes back with the next state it can draw.

Two limits keep the editor responsive. Past one of them the picture gives way to a message:

- The places of the net hold more than 1,000,000 tokens together.
- The code takes too many steps, as one `map` inside another over thousands of tokens does.

Errors in a visualizer are underlined in its editor and listed in the Diagnostics tab under its name. Clicking one opens its net and the visualizer. They do not stop a simulation.

## Visualizers drawn by a plugin

A [plugin](visual-settings.md#plugins) can draw a net's visualizers in a picture language of its own. Its row under **User settings → Plugins** carries the tag **Draws: Net visualizers**.

- While such a plugin runs, the **+** of the **Visualizers** group opens a menu: **Drawn by the editor**, then one entry per plugin. A visualizer added from a plugin's entry starts with no code.
- The properties panel shows the plugin under **Drawn by**. The code is written in the plugin's language.
- Renaming a place or a parameter updates the code. Renaming a token attribute does not, since the plugin's language can use the same word for something else: change the code yourself.
- The plugin reads the code. What it finds wrong is underlined in the editor, and the first problem shows over the picture, which keeps the last code that read. These problems are not listed in the Diagnostics tab.
- During playback, the plugin can animate each firing. Some plugins also animate **Next event** while paused. **Previous event**, pausing and scrubbing show the selected state immediately. At the fastest speed, with **Animations** off in [User settings](visual-settings.md) or with reduced motion on, every change appears immediately.
- A plugin that is switched off, stopped on an error or absent from the editor draws nothing: the picture says which plugin is missing. The visualizer and its code stay in the file.

A saved file keeps the plugin's identifier with the visualizer, under `plugin`. Another editor without that plugin opens the file and shows the visualizer's name and code.

## 3D scenes

The **3D scene** plugin draws a net in 3D. On the Petrinaut website, open an editable net or choose **Make a local copy** on a public example. In **Edit**, hover over **Visualizers** in the **Entities** sidebar, click **+** and choose **Drawn by 3D scene**. Other editors offer this choice only if they include the plugin.

Use `<Visualizer.Scene>` for both static and animated scenes. Saved scenes that use `<Animated.Scene>` still work. To try a static scene on any net, paste this into **Code**:

```tsx
return (
  <Visualizer.Scene navigation="orbit">
    <box color="#2563eb" />
  </Visualizer.Scene>
);
```

Drag the blue box to turn the view, drag with the right mouse button to move it, scroll to zoom and double-click to reset it.

To animate a part, use a net with places named `Dock` and `Truck` and a transition named `Load` that moves a part between them. Both places need a token type with a **UUID** dimension named `id`. Have `Load` pass that `id` through unchanged so the scene can follow the same part. Replace the code with:

```jsx
return (
  <Visualizer.Scene navigation="orbit">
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
  </Visualizer.Scene>
);
```

During playback, a new part delivered to `Dock` fades in from the left. When `Load` fires, the box waits 0.2 seconds, then arcs to the other row over 0.8 seconds and turns blue. When a transition consumes the part from `Truck`, the box slides out to the right and fades.

Pause to inspect the scene. **Next event** and **Previous event** show the selected state immediately, without playing the move. Press **Play** to resume animation.

Positions are `[x, y, z]` in units of your choosing, with `y` pointing up. Rotations are `[x, y, z]` in radians. Each solid is centred on its position.

| Element                | Draws                                                    | Its own attributes                                      |
| ---------------------- | -------------------------------------------------------- | ------------------------------------------------------- |
| `<box>`                | A box                                                    | `size`: a number, or `[x, y, z]`. Default 1             |
| `<sphere>`             | A sphere                                                 | `radius`. Default 0.5                                   |
| `<cylinder>`, `<cone>` | An upright cylinder or cone                              | `radius`, default 0.5, and `height`, default 1          |
| `<group>`              | Nothing itself: it moves, turns and scales what it holds |                                                         |
| `<model>`              | A model the scene declares under `models`                | `name`, and `size`                                      |
| `<label>`              | Text at a point, facing the viewer                       | `fontSize` in pixels, default 12. Its children are text |

Solids, groups and models take `position` and `rotation` as three numbers in an array. Use `scale` with one number for uniform scaling or `[x, y, z]` to scale each axis separately. Solids and labels take `color`, any CSS colour. Solids multiply the colour's alpha by `opacity`, from 0 to 1. A label takes `position` and is drawn over the scene, in front of everything. A label with a `fontSize` of zero or less is hidden.

Four attributes say how an element moves:

| Attribute | Purpose                                                                                                                      |
| --------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `key`     | Makes the element the same thing from one state of the net to the next. The `id` of a token is the usual key.                |
| `move`    | How the element gets from where it was to where it is: `duration`, `delay`, `ease` and `arc`.                                |
| `enter`   | Where a new element comes from: attributes of the element, such as `position` or `opacity`, and the timing fields of `move`. |
| `exit`    | Where an element that is gone goes to, written as `enter` is.                                                                |

- **Keep the identity of a token.** Give the type a **UUID** dimension and forward it in each transition kernel, as in `id: input.Dock[0].id`. A token whose kernel leaves the `id` out gets a new one, and is drawn as a new element.
- **A key names one element in the whole scene.** An element keeps its key wherever the code draws it, under any group. A second element with the same key is drawn where the code puts it, without moving, and the picture says which key it is.
- **`duration` and `delay` are seconds of the run.** A move takes as long on the timeline at every playback speed. Without `move`, an element with a key takes 0.6 seconds.
- **`ease`** is `"linear"`, `"in"`, `"out"` or `"inOut"`, the default. **`arc`** raises the middle of the way by that many units, 0 by default.
- **`on` gives other values for one transition.** Put `on` inside `move`, `enter` or `exit`. For example, `move={{ duration: 0.8, on: { Load: { delay: 0.2 } } }}` adds a delay only when `Load` fires. The transition name must exist in the net.
- **An element told to move again before it arrives** heads straight to the new destination from its current position. It can skip intermediate stops during fast playback.
- **Only firings start entry and exit animations.** When a resize or continuous change adds or removes an element, the picture updates immediately. An exit already in progress finishes unless the element returns.
- **Every number, vector and colour of an element changes on the way**: its position, rotation, scale, size, colour and opacity.
- **An element with no key is drawn as written.** `move`, `enter` and `exit` do nothing on it, and the editor underlines them.

To say what an object is on hover, give a solid, a model or a group a `tooltip`. The text shows above the object, or next to it where there is no room above, with an arrow to it, while the pointer is over it, and changes with the state during playback, a step or a scrub:

```jsx
return (
  <Visualizer.Scene navigation="orbit">
    <box
      color="#2563eb"
      tooltip={`Truck\n${places.Truck.count} parts on board`}
    />
  </Visualizer.Scene>
);
```

- A group's `tooltip` is for everything inside it. An element inside with a `tooltip` of its own shows that one instead, and `tooltip=""` shows none. One that is `null` or `false`, as `count > 5 && "Busy"` can be, leaves the group's. Separate objects with the same tooltip text each get an arrow to the hovered object when there is room.
- `\n` starts a new line inside `{…}`, as above, but not in a plain `tooltip="…"`. Numbers go inside a template string.
- What stands in front counts. An object with no `tooltip` hides those behind it, unless it is see-through. A label is never in the way.
- To describe one part of a model, put a solid with `opacity={0}` and a `tooltip` around that part. It draws nothing, and does not change the view or the light. It works from outside: not once you zoom in past its surface. In a group with a `tooltip`, every solid with `opacity={0}` counts as one. Give it `tooltip=""` to keep it in the framing of the view.
- The text hides while you drag to turn the view. It needs a mouse or a pen: keyboard and touch do not show it, so keep what everyone must know in the scene.

The scene's own properties set the view:

| Property          | Default         | Purpose                                                                                                                        |
| ----------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `backgroundColor` | `#e1e5e6`       | Fill the whole picture.                                                                                                        |
| `camera`          | Automatic       | Where the viewer stands, as `[x, y, z]`.                                                                                       |
| `target`          | Automatic       | The point the viewer looks at.                                                                                                 |
| `projection`      | `"perspective"` | Use `"orthographic"` for a view with no vanishing point.                                                                       |
| `navigation`      | `"none"`        | Use `"orbit"` to turn the scene: drag to turn it, right-drag to move it, scroll to zoom, and double-click to restore the view. |
| `models`          | None            | The models the scene draws, each a name and the URL of a file: `{{ Truck: "https://example.com/truck.glb" }}`.                 |
| `cameras`         | None            | Other views of the same scene, each with a name, which you pick from a menu on the picture. One can slow play.                 |

With no `camera`, the view fits the elements that have no key, so it stays still while the others move. If every element has a key, the view fits what is on screen and can move with it. Set `camera` and `target` to keep the view fixed.

To look at one scene from several places, name its cameras. Each takes `camera`, `target` and `projection`, and uses the scene's own for any it leaves out. Add `hide` to leave out the elements of some layers, such as a wall in front of a close-up. Solids, models, labels and groups take `layer`. An element is in the layer its `layer` names, or in the layer of the nearest group around it that has one, so hiding a group's layer keeps an element inside it that names another:

```jsx
return (
  <Visualizer.Scene
    navigation="orbit"
    camera={[12, 8, 14]}
    cameras={{
      Overview: {},
      "Truck close up": {
        camera: [6, 2, 3],
        target: [4, 0, 0],
        hide: { walls: true },
      },
    }}
  >
    <group layer="walls">
      <box position={[0, 1, -2]} size={[10, 2, 0.2]} />
    </group>
    <box color="#2563eb" position={[4, 0, 0]} />
  </Visualizer.Scene>
);
```

- The picture opens on the first camera. Names that are plain whole numbers, such as `"2"` but not `"02"`, come before the others, lowest first. With two or more, a **Camera** menu in its top right corner switches between them. A scene names at most 20 cameras, each with a name of 1 to 40 characters. The picture does not remember the camera you picked: it opens on the first one again.
- Switching keeps the run where it is: moves go on, and no model loads again. It restores the view, as a double-click does.
- A hidden element is left out of the picture and has no tooltip. Its model still loads, so switching back shows it at once.

A close-up can show a step that passes in a few frames at the speed that suits the rest of the run. Add `maxSpeed` to its camera to slow play down while a place holds a token: `maxSpeed: { Labelling: 0.005 }` plays the time `Labelling` holds a token at no more than 0.005x. The names are the net's places, and each speed is simulated seconds per second, or steps per second in a run in steps, above 0:

```jsx
return (
  <Visualizer.Scene
    cameras={{
      Overview: {},
      "Dock close up": { camera: [2, 1, 3], maxSpeed: { Dock: 0.01 } },
    }}
  >
    {places.Dock.tokens.map((crate) => (
      <box key={crate.id} color="#b45309" />
    ))}
  </Visualizer.Scene>
);
```

- While that camera is picked, play eases down before the step and back up after it, so the rest of the run keeps the chosen speed. The chosen speed is the most play goes, and **Max** ignores the limits.
- If several pictures on screen limit speeds, the lowest limit applies.
- A limit computed from the net's state is worked out from the state on screen, not from the step ahead. Play cannot ease into a limit that is low only once the step has begun, and can pass a short step before it applies. To be sure play slows in time, give the place a fixed number, such as `maxSpeed: { Dock: 0.01 }`.
- Turn the limits off with **Automatic slow motion** in **User settings → General → 3D scene**, or run **Toggle automatic slow motion in 3D scenes** from the command palette. It is on by default. Switching it during play takes effect at once and keeps the camera.

A model is a binary glTF file (`.glb`) made in another tool. The net stores its URL and not the file.

- A URL is written out in full, as a string: an `http(s)` address, a path on the site that serves Petrinaut, or a `data:` URL that holds the file. It cannot be computed from a token or a parameter. The `name` of a `<model>` can be, so a token can choose among the models declared.
- `size` scales the model so that its longest side has that length, centres it, and stands it on its position. Without `size` the model keeps the units and the origin of its file.
- Petrinaut loads a model from its own site, or from a `data:` URL, only when the scene displays it. Models fade in as they arrive, and a label in the corner counts them when that takes a moment. Until then, a pale box stands in for a model with a `size`, and nothing for one without. A model that failed, or that waits for your permission, always shows a box. If the name is missing from `models`, the picture tells you which name to check. If the page cannot resolve a model's URL, the other models still load.
- A file on the site that serves Petrinaut, or inside a `data:` URL, needs no permission. A file on another site loads after you press **Load models from** that site on the picture. Loading it tells that site this net was opened, so Petrinaut asks once for each site, and again after the page reloads. It then loads every model the scene declares from that site, displayed or not, so the site cannot tell from the requests what the net holds.
- Petrinaut loads up to two files at a time from its own site, and two from other sites. Scenes share a 64 MiB limit on the estimated size of models being decoded or kept loaded. Actual browser and graphics memory use can be higher. If a model has to wait for space, closing another scene can free enough for Petrinaut to try again automatically. A model from another site is not tried again until you reopen its scene, and stays loaded only while its scene is open. Any other model that goes out of view, or whose scene closes, stays loaded so that it can come back at once, such as when you switch to another visualizer of the same net. Petrinaut frees the model that has been unused longest when a model on screen needs its space, and frees the rest a minute after the last scene closes. A file changed at the same URL shows after that, or after the page reloads.
- Use a direct URL. Petrinaut does not follow redirects and stops a download after 30 seconds. Each model name must point to the same URL in every branch of the scene.
- The file must hold its meshes and textures itself, be no larger than 16 MB, and be on a site that lets other sites read it. Its textures must be PNG or JPEG, each no larger than 2,048 × 2,048 pixels and together no more than six of 1,024 × 1,024. Petrinaut does not support morph targets, skinning, GPU instancing or compression with Draco, Meshopt or Basis Universal. Animations inside a file do not play. A model that cannot be loaded shows the reason on the picture.
- A scene declares at most 50 models, and one file places at most 5,000 meshes. A scene whose copies come to more than 50,000 meshes or 50,000,000 vertices shows a box for each model, and says so over the picture.

The scene uses soft lighting and faint shadows. For warm, low sun and longer shadows, turn on **Sunlight** in **User settings → General → 3D scene**, or run **Toggle sunlight in 3D scenes** from the command palette. In a hall, which is a floor with walls of opaque boxes along its edges, the sun shines in through the windows: pale, thin boxes that lie on a wall. **Realistic materials**, next to it, gives things the surface of what they are made of. Bare metal of models gets fine brushed lines: the opaque parts whose material is at least 70% metallic and has no roughness or normal texture of its own. Other parts look like paint, rubber, timber or concrete, by their colour and roughness. A model can also name the belt of a conveyor: a material with `"extras": { "realisticMaterial": "steel-chain" }` in the glTF file looks like steel chain, and keeps its own colour while the setting is off. The names `modular-belt`, for a belt of plastic links, `strip-curtain`, `rubber`, `rolled-plate`, for the painted wall of a tank, and `windscreen`, for the dark glass of a vehicle, work the same way. All of these are for opaque parts. `guard` is for the pane of a machine guard, on a material with `"alphaMode": "BLEND"`: whatever its colour, the pane looks clear, reflects a little and leaves the machine behind it easy to see. A material with `"extras": { "realisticOnly": true }` is drawn only while the setting is on, for detail such as bolts and seams, and does not count towards the `size` of the model. The setting also gives a scene stronger light from one side and brighter edges. In a hall, the floor, metal, paint and glass also reflect the parts of the scene that stay in place. Its command is **Toggle realistic materials in 3D scenes**. **Loading screen** covers a scene as it opens until its models are ready, for ten seconds at most, instead of showing each one as it arrives. Its command is **Toggle loading screen in 3D scenes**. These choices, like **Automatic slow motion**, are yours, in this browser: they apply to every 3D scene and do not change the net. Other tabs that are already open follow after a reload.

With **Realistic materials** on, orbit the scene to see how the light catches the grain of brushed steel, the ribs of a conveyor belt and the uneven finish of painted panels and sealed concrete. Fine detail fades as you zoom out.

For a clear bottle, set `realisticMaterial` to `pet` on a material with `"alphaMode": "BLEND"` and to `liquid` on the separate opaque, non-metallic fill. The bottle catches light around its edges and the drink looks darker through its centre. In the weekly PET example, the framed amber gauge on the sugar silo shows stock in tonnes. Hover over the silo for the exact reading.

To look around a scene with `navigation="orbit"`:

| To    | Mouse                                              | Touch                 | Keyboard, after Tab to the scene |
| ----- | -------------------------------------------------- | --------------------- | -------------------------------- |
| Turn  | Drag                                               | Drag with one finger  | Arrow keys                       |
| Move  | Drag with the right button, or hold Shift and drag | Drag with two fingers | Shift and arrow keys             |
| Zoom  | Scroll, towards the pointer                        | Pinch                 | `+` and `-`                      |
| Reset | Double-click                                       | **Reset view**        | Home                             |

Buttons show in the bottom right corner while the pointer is over the scene, and always on a touch screen. The hand makes a plain drag move the view, and a drag with Shift turn it. The others zoom and reset the view.

Once you leave the view the code declares, the bottom left corner shows which way the X, Y and Z axes point. The view moves no further than the edge of the scene.

In **Load example → PET Bottling Line**, open **Rotary filler** and start the simulation. Follow a bottle through rinsing, filling and capping. Drag the timeline back to see its fill level at an earlier time.

## Names and files

When a place, a parameter or a token attribute takes a new name, the visualizers that read it follow in the same edit, as [other code does](drawing-a-net.md#names-and-titles). The one exception is a token attribute in [code a plugin reads](#visualizers-drawn-by-a-plugin). A file in which two visualizers have the same `id` does not open, and the message names the visualizer.
