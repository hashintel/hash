---
layer: ui.plugins.optional
role: The plugins the package offers and a host passes, the Menu and the 3D scene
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

## The 3D scene

A net's visualizer that names `hash.animated-scene` is drawn by this plugin,
through the [contract of a visualizer plugin](doc:ui.plugins/writing-a-plugin).
Its code returns solids, models and labels under the root `<Visualizer.Scene>`,
and four optional attributes say how each one moves. `animated-scene-plugin/language.ts`
is the whole table.

| Attribute | What it says                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------ |
| `key`     | The element is the same thing in the next state of the net. Without one it is drawn as written.        |
| `move`    | How it gets from where it was to where it is: `duration`, `delay`, `ease` and `arc`.                   |
| `enter`   | Where a new one comes from: attributes of the element in place of its own, and the same timing fields. |
| `exit`    | Where one that is gone goes to, written as `enter` is.                                                 |

The last three take `on`, an object keyed by the net's transitions: the
fields under a transition replace the ones outside when that transition fired.

One draw goes through the files in this order:

```ts
const { compiled } = await compileAnimatedScene(code, context); // compile.ts, once per version of the code
motion.advance(passed * speed); // scene-motion.ts: the moves under way go on
for (const { state, transitions } of firings) {
  const scene = readSceneState(compiled.view, state, transitions); // read-scene-state.ts: keyed nodes, and the others
  motion.follow(scene, transitions); // scene-motion.ts: one leg per keyed node that changed
}
drawScene(canvas, { scene: motion.scene(), fitTo: motion.fixed }); // renderer.ts
if (motion.moving) redraw(); // picture.ts asks the editor for the next draw
```

When the editor says not to animate, `motion.settle` takes the place of the
loop. A state that no firing led to, as in a net with dynamics, goes through
`motion.drift`, which shifts active moves without restarting them.

- **A key is counted over the whole scene.** An element keeps its key when the
  code draws it under another group, so a token drawn by its `id` travels
  between two places the code draws apart.
- **Durations are seconds of the run.** A draw lets pass the time since the
  last one, multiplied by the playback speed, so a move takes as long on the
  timeline at every speed.
- **A moving node changes course from its current position.** It skips the
  old destination and does not wait out a second delay.
- **A view the code does not place is fitted to the elements with no key.**
  The viewer then stands still while the keyed ones move, and a part that
  enters from far away does not push the view back.

The person viewing a scene chooses between studio light and sunlight, with the
plugin's `sunlight` setting, and whether surfaces have detail and, in a hall,
reflect the room, with `realisticMaterials`. Neither needs anything from the
scene: `renderer/hall.ts` tells its floor, walls and windows by their size and
place, and the sun of a scene without windows shines on all of it. With
`loadingScreen`, a scene that opens stays covered until its models are ready, and
with `slowMotion` a camera's `maxSpeed` slows play down. The settings are not
part of the net, and changing one redraws the pictures on screen without
mounting them again: a picture keeps its camera and asks for its limits again.

A browser allows a handful of WebGL contexts, so every scene on the page is
rendered through one and copied to its own canvas. The files of models are
loaded once per URL and shared too. A file on another host loads after the
person allows that host.

## Rules

- **The id of a plugin does not change.** A plugin a user switched off is
  stored by its id, and so are a plugin's settings. A saved net also names
  the plugin that draws a visualizer by its id. Held by the tests "keeps the
  id `hash.menu`, and has no off switch" in `menu-plugin.test.tsx` and "keeps
  the id `hash.animated-scene`" in `animated-scene-plugin.test.tsx`.
- **The 3D scene loads the 3D library with its first canvas.** A
  host passes the plugin as its page starts, and the library is larger than
  the rest of the plugin, so `mount` imports the picture with `import()`. Held by the test "leaves the 3D library to the picture it
  loads with a canvas" in `animated-scene-plugin.test.tsx`.
- **The Menu plugin is `required`.** Its menu is the way to User settings,
  where a plugin is switched back on, so its row in the Plugins section has no
  switch. Held by the same test.
- **The menu names no item that depends on where a host keeps its nets.** New,
  Open, Import and the examples differ per host, so a host's plugin declares
  them. Held by the test "lists its own items when no plugin declares one" in
  `menu-plugin.test.tsx`.
