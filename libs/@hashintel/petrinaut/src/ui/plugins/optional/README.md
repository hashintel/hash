---
layer: ui.plugins.optional
role: The plugins the package offers and a host passes, the Menu and the Animated 3D scene
---

A host imports these plugins from `@hashintel/petrinaut/ui` and passes them in
`<Petrinaut plugins>`. The editor runs none of them by itself, unlike the
[built-in plugins](layer:ui.plugins.built-in), so a host that leaves one out
gets an editor without it.
[Writing a plugin](doc:ui.plugins/writing-a-plugin) is the manual.

## Interface

| File                       | Plugin                                          | What it adds                                                                                                                        |
| -------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `menu-plugin.tsx`          | `menuPlugin`, id `hash.menu`                    | The menu button at the start of the top bar. Its menu lists the items plugins declare, then Export, Layout, User settings and Docs. |
| `animated-scene-plugin.ts` | `animatedScenePlugin`, id `hash.animated-scene` | A way to draw a net's visualizers: a 3D scene whose elements move from one state of the net to the next.                            |

The parts of a plugin are in the folder of its name.

## The menu

A plugin adds an item by declaring it under `menuItems` in its manifest and
returning what it does from its hook. The menu reads every running plugin's
items with `usePluginMenuItems` from `ui/plugin.ts`, in the host's order of
plugins, and lists them before its own. A host that draws another menu reads
the same hook.

The menu's own items export the net, lay it out and open User settings. They
call the editor's file export and layout code, which `ui/plugin.ts` does not
offer, so a host's plugin cannot build the same menu from the plugin API alone.

## The animated scene

A net's visualizer that names `hash.animated-scene` is drawn by this plugin,
through the [contract of a visualizer plugin](doc:ui.plugins/writing-a-plugin).
Its code is a 3D scene under the root `<Animated.Scene>`, with the elements and
attributes of the editor's own 3D scenes and three more attributes on every
element. `animated-scene-plugin/language.ts` is the whole table.

| Attribute | What it says                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------ |
| `key`     | The element is the same thing in the next state of the net. Without one it is drawn as written.        |
| `move`    | How it gets from where it was to where it is: `duration`, `delay`, `ease` and `arc`.                   |
| `enter`   | Where a new one comes from: attributes of the element in place of its own, and the same timing fields. |
| `exit`    | Where one that is gone goes to, written as `enter` is.                                                 |

Each of the three takes `on`, an object keyed by the net's transitions: the
fields under a transition replace the ones outside when that transition fired.

One state of the net goes through the files in this order:

```ts
const program = compileAnimatedScene(code, context); // compile.ts: the code, checked against language.ts
const { state } = readSceneState(program.view, props, fired, colorOf); // read-scene-state.ts: keyed nodes, and the others
motion.follow(state, fired); // scene-motion.ts: each keyed node that changed sets out from where it is drawn
motion.advance(seconds); // scene-motion.ts: seconds of the run pass
drawScene(canvas, { scene: motion.scene(), fitTo: motion.fixed }); // renderer.ts: update this canvas's meshes
```

- **A key is counted over the whole scene.** An element keeps its key when the
  code draws it under another group, so a token drawn by its `id` travels
  between two places the code draws apart.
- **Durations are seconds of the run.** A frame lets pass the time since the
  last one, multiplied by the playback speed, so a move takes as long on the
  timeline at every speed.
- **A node told to move again before it arrived is cut where it is drawn**, and
  goes on from there to its new place in the time of a move. It does not reach
  the place it was on its way to. A node that is moving when it is cut does
  not ease into the new move or wait its delay again. One still waiting
  keeps the time it has waited.
- **A state with no firing cuts nothing.** Between two firings of a net with
  dynamics the picture calls `motion.drift(state)`: a node at rest is drawn
  where it is now, and one on its way is carried along by as much as its place
  changed.
- **A view the code does not place is fitted to the elements with no key.**
  The viewer then stands still while the keyed ones move, and a part that
  enters from far away does not push the view back.

The plugin keeps a group of instanced meshes per picture. It draws each group
through one WebGL context and copies the result to the picture's canvas before
adding labels. It still uses [the visualizer](layer:ui.visualizer) for the draw
list, camera, colour reader and model store. These helpers are internal.

## Rules

- **The id of a plugin does not change.** A plugin a user switched off is
  stored by its id, and so are a plugin's settings. A saved net also names
  the plugin that draws a visualizer by its id. Held by the tests "keeps the
  id `hash.menu`, and has no off switch" in `menu-plugin.test.tsx` and "keeps
  the id `hash.animated-scene`" in `animated-scene-plugin.test.tsx`.
- **The Animated 3D scene loads the 3D library with its first canvas.** A
  host passes the plugin as its page starts, and the library is larger than
  the rest of the plugin, so `animated-scene-plugin.ts` imports the picture
  with `import()`. Held by the test "leaves the 3D library to the picture it
  loads with a canvas" in `animated-scene-plugin.test.tsx`.
- **The Menu plugin is `required`.** Its menu is the way to User settings,
  where a plugin is switched back on, so its row in the Plugins section has no
  switch. Held by the same test.
- **The menu names no item that depends on where a host keeps its nets.** New,
  Open, Import and the examples differ per host, so a host's plugin declares
  them. Held by the test "lists its own items when no plugin declares one" in
  `menu-plugin.test.tsx`.
