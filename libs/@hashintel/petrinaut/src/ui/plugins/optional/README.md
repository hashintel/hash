---
layer: ui.plugins.optional
role: The plugins the package offers and a host passes, the Menu
---

A host imports these plugins from `@hashintel/petrinaut/ui` and passes them in
`<Petrinaut plugins>`. The editor runs none of them by itself, unlike the
[built-in plugins](layer:ui.plugins.built-in), so a host that leaves one out
gets an editor without it.
[Writing a plugin](doc:ui.plugins/writing-a-plugin) is the manual.

## Interface

| File              | Plugin                       | What it adds                                                                                                                        |
| ----------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `menu-plugin.tsx` | `menuPlugin`, id `hash.menu` | The menu button at the start of the top bar. Its menu lists the items plugins declare, then Export, Layout, User settings and Docs. |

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

## Rules

- **The id of a plugin does not change.** A plugin a user switched off is
  stored by its id, and so are a plugin's settings. Held by the test "keeps
  the id `hash.menu`, and has no off switch" in `menu-plugin.test.tsx`.
- **The Menu plugin is `required`.** Its menu is the way to User settings,
  where a plugin is switched back on, so its row in the Plugins section has no
  switch. Held by the same test.
- **The menu names no item that depends on where a host keeps its nets.** New,
  Open, Import and the examples differ per host, so a host's plugin declares
  them. Held by the test "lists its own items when no plugin declares one" in
  `menu-plugin.test.tsx`.
