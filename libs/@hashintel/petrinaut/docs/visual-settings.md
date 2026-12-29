# User Settings

Open **User settings** from the menu in the top-left corner, press **Cmd+,** on macOS or **Ctrl+,** on Windows/Linux, or run **Open user settings** in the Command Palette.

Settings are available in **Edit** (Canvas or Definitions), **Simulate**, and **Actual** when that mode is available. The **gear icon** in the bottom-right viewport controls opens the **Viewport** section directly.

Use the vertical tabs to browse the sections. With a tab focused, use **Up/Down** to switch sections and **Home/End** to jump to the first or last section. **Right** moves into the section's settings, **Up/Down** moves between controls, and **Left** returns to the selected tab. Moving back into the same section restores the last focused control. **Tab** and **Shift+Tab** also reach every control. Use **Space** to toggle a switch and **Enter** to open a dropdown; an open dropdown uses its own arrow keys. Press **Escape**, click the close button, or click outside the dialog to close it.

Scroll within a section to reach its remaining settings. The heading, section tabs, and close button stay in place. A soft blur and gradient at the top or bottom indicate more settings in that direction. Experimental settings have an inline **Experimental** badge beside their name.

Drag the heading or empty space across the top of the settings window to move it, including while its content is scrolled. Drag any edge or corner to resize it. The opposite edge stays fixed, and the window remains inside the viewport. Switching sections preserves its size and position; reopening returns it to its initial size and position. The canvas keeps its normal brightness while the dialog is open. Text selection is disabled throughout the dialog.

Changes apply immediately and are saved as your preferences across nets. On hosts with app navigation enabled, opening or closing the dialog is part of Browser Back / Forward history. Switching settings sections updates the current history entry. Browser navigation leaves saved preferences in place.

| Section      | Settings                                                               |
| ------------ | ---------------------------------------------------------------------- |
| **General**  | Animations, the AI assistant, browser FPS, and the document view.      |
| **Viewport** | Minimap, compact nodes, hover highlight, grid snapping, and selection. |
| **Plugins**  | The host's plugins: switch each on or off and see what it adds.        |
| **Labs**     | Experimental modeling views, code layouts, and developer tools.        |

Plugins can add their own settings to **General**, **Viewport** and **Labs**,
in a group under the plugin's name after the built-in groups.

## General

### Animations

Toggle panel transition and UI interaction animations. Disable for a snappier feel or if animations cause performance issues. The results drawers follow it too: the header's condensing, the cards' folds and bar fills, and the purple pulse of a sweep's **Parameters** card while the optimizer drives it all hold still when animations are off, or when your system asks for reduced motion.

Settings titles fade into focus with a small vertical movement as you change sections. Titles and the Experimental badge rise slightly from below while subtitles stay still. The animation is disabled when Animations is off or your system requests reduced motion.

Canvas hover rings and the fading of nodes, arcs, and minimap shapes also follow this setting and your system's reduced-motion preference.

### AI assistant

Shown when several of the host's plugins provide an AI assistant. **Assistant** chooses which one answers in the assistant panel. Whether a switch keeps the other assistant's conversation depends on that assistant. The choice is saved. The arrow beside the assistant icon in the panel's title bar and **Use … as the AI assistant** in the Command Palette change it too. While the chosen assistant's plugin is switched off or stopped, the panel shows the first running assistant in the **Plugins** list.

### Browser FPS

Turn on **Show FPS counter** under **General → Browser FPS**, run **Toggle browser
FPS** from the Command Palette, or press **⌘⇧F** on Mac or **Ctrl⇧F** on Windows
and Linux. The small dark counter starts hidden; its visibility is saved across
nets. Drag its header to move it, or focus the header and use arrow keys. Hold
**Shift** for larger steps. Closing it stops sampling and resets its position.

The number counts browser animation callbacks per second. The square chart keeps
24 samples, with the newest on the right. Each sample covers at least 250 ms,
so the history usually spans about six seconds. Each square represents about
10 FPS, up to six squares; the number can exceed 60 on faster displays. Columns
are green from 50 FPS, amber from 30, and red below 30.

A browser stall appears in the next sample. Hidden tabs pause sampling and start
fresh when shown again. FPS does not measure painted frames or identify which
part of the page caused a delay. **Plugins → Browser FPS** disables the counter
and its command and shortcut.

### Document view

Turn on **Show document view** under **General → Document view**. A
**Document data** tab appears in the bottom panel, after the other tabs. It
has two sides, and each follows your edits:

- **Document** shows the net as the document holds it, as an outline: each
  key with its value, and the entries of a map or the items of a list indented
  under it. An item of a list goes under its place in the list, from 0.
- **Changes** lists what each edit did to the document, latest first. The list
  starts empty when the tab appears and keeps the last fifty changes. The
  switch at its top right picks how the changes show:
  - **Formatted**, the default, gives each patch two lines that never wrap.
    The first says what the patch did (`add`, `replace` or `remove`) and
    where. The second, smaller, is the value it put there. A line across the
    list separates one change from the next. An undo, a redo or a jump to an
    entry of **Recent changes** is no patch, and shows as one tinted
    `restore` row: the entry of the history the document went to, then the
    document that entry holds.
  - **Raw** shows each change as the document reported it, as an outline like
    the document's: its patches, each with its `op`, its `path` as a list and
    its `value`, and where the change came from. A move through the history
    also says which entry it restored.

The document, and the changes shown as **Raw**, read the same way:

- Click a line with an arrow to open or close it. A closed list shows its
  items where they are a few plain values, and else how many it holds. A
  closed map shows the entries that fit on its line, its name first, a list
  among them as it would show closed.
- Text of several lines, such as a transition's code, is closed at first and
  opens as a block.
- **Expand all** and **Collapse all**, at the right of the tab bar, open or
  close every line at once.
- An item of the document stays open while others are added, removed or moved
  around it, and a change stays open while newer ones arrive above it.
- Each side draws at most 2,000 rows, and says so under them when it leaves
  rows out. Close rows above to reach the ones below.

Each side is one stop of the Tab order. **Up** and **Down** move from line to
line, or from patch to patch. **Right** opens a closed line and **Left** closes
an open one, and **Enter** or **Space** does either. Where there is nothing to
open or close, **Right** and **Left** cross to the other side.

The document shows everything it holds, including the data of extensions that
are switched off. **Plugins → Document view** removes the tab and the setting.

## Viewport

### Minimap

Show or hide the **overview minimap** in the top-right corner of the canvas. The minimap provides a zoomed-out view of the entire net for orientation in large models.

### Icons

The editor draws one set of icons: the sidebar toggle, main menu, pan hand and
compact selection arrow, add-place and add-transition buttons, settings gears,
editing actions, diagnostics, simulation and data views, and assistant and voice
controls, including icons inside shared menus and forms. Checkbox marks and
loading indicators keep the design system's appearance. The icons have no
setting of their own; their motion follows **Animations**.

**Add Place** and **Add Transition** show a plain circle and square. Hover over
either button to reveal a plus at the bottom-right of its shape; the plus disappears
when you move away. Selecting either tool fills its icon and plays a short bounce. Turning off **Animations** keeps the selection feedback and removes
the motion. Icons also respect your device's reduced-motion preference.
The sidebar toggle keeps a thin line near the left edge of its frame when the
sidebar is collapsed. Hovering makes it thicker and moves it slightly right.
When open, the full-height divider sits left of center and nudges a little
left on hover to suggest closing. The outer frame stays still.
Settings gears have sharp teeth and turn slightly while their menu is open,
returning to their resting angle when it closes. Turning off **Animations**
changes the angle immediately.

Other interactive icons give small action hints on hover: the trash lid lifts,
the copy sheets separate, and arrows move slightly in their direction. The main
menu icon changes when its menu opens, the playback icon changes between play
and pause, and the microphone draws a slash when muted. These transitions follow
the control's state. Decorative icons stay still, and disabled controls do not
animate. The **Animations** setting and your device's reduced-motion preference
apply throughout the pack.

Clicking an action icon gives a brief response that follows its purpose: arrows
move in their direction, sheets separate for copying, and parameter knobs scrub
along their tracks. These movements settle back without changing the control's
meaning. Controls with a persistent state keep their existing state animation.

**Recent changes** uses a clock with a return arrow. Hovering or opening its menu
briefly rewinds the hands. The component cube turns in depth on hover and makes a
quarter-turn when clicked. The click turn finishes even if you move the pointer
or keyboard focus away; rear edges stay hidden throughout the turn.

The running-person icon runs in place while you hover over its control or focus
it with the keyboard. Clicking makes it jump, then land and continue running
until you move away or move keyboard focus elsewhere.

The AI assistant button uses a robot head. Hovering makes its eyes blink and
its antenna move briefly before settling.

Hovering over **Edit** turns the triangle toward the right, tilts the square and
diamond separately, and nudges the circle. Selecting **Edit** moves the shapes
into a different resting arrangement, which stays until you leave Edit mode.
Both resting states keep the shapes aligned and the square upright.
Hovering while Edit is selected adds smaller movements to that arrangement.

Hovering over a parameter icon briefly scrubs its slider knobs along their tracks,
then returns them to their starting positions. The tracks stay horizontal. This
is a visual preview; your parameter values stay the same.

In **Simulate**, the **Experiments** flask has a flat liquid surface at rest.
Hovering sends a wave across the liquid, which then settles back to flat even if
you move away. The glass stays still, and the shaded fill makes the fluid visible
at small sizes. Selecting
it raises the liquid slightly. The **Scenarios** icon gently separates its layers
on hover and selection. Both respond quickly to pressing and settle when released;
moving away returns them to the selected or unselected appearance.

The diagnostics indicator transitions between a green check when valid, an
amber exclamation mark for warnings, and a red cross for errors. The same two
strokes move and change length between these shapes. The issue count slides
out from behind the icon with a soft fade, and the badge smoothly resizes around
it. Resolving every issue slides the count back away. These animations follow
validation results; clicking the indicator opens Diagnostics.

The pack is off by default. Your choice is saved in this browser and restored
when you reopen Petrinaut.

### Compact nodes

Switch between two node rendering styles:

- **Classic** (disabled, the default) -- circular places show their names and token counts. Rectangular transitions show an icon on the left, a name wrapping over up to two lines, and the transition type below it. Easier to read at a glance for small models or when teaching / demoing.
- **Compact** (enabled) -- shorter card-style nodes show an icon, a single-line name, and the place or transition type. Fits more of the net on screen at once; best for large or dense models where you mostly select-and-inspect via the Properties panel.

Both styles use thin outlines and soft shadows. Places follow their token type's colour; classic nodes use softer, more muted outlines. Transitions have a white surface.

Classic places and transitions use the same text size and weight for their names.

Toggle freely -- this setting only affects rendering, not the underlying net.

### Highlight on hover

When enabled (the default), resting the pointer on a node highlights its [neighbourhood](drawing-a-net.md#neighbourhood-highlight): what feeds it, what it feeds, and the arcs between.

Dragging a node starts the highlight immediately, without waiting for the pointer to stop, and keeps it active until you drop the node.

Disable it and the pointer changes nothing. Selecting a node still highlights its neighbourhood, so the colours remain available on demand.

### Snap to grid

When enabled, node positions snap to a grid when placing new nodes or dragging existing ones. Helps keep nets tidy and aligned.

### Partial selection

Controls selection box behavior in [Select mode](drawing-a-net.md#pan-and-select-modes):

- **Enabled** -- nodes that are only partially inside the selection box are selected.
- **Disabled** -- nodes must be fully enclosed to be selected.

## Plugins

Hosts extend Petrinaut with plugins: extra buttons, top-bar items, tabs in
the bottom panel, settings and panels. The **Plugins** section lists every plugin the host gave this
editor, one line each with its name, its author and a switch. Click a line to
read the plugin's description and what it adds. The header counts the plugins
and how many of them run.

- The **switch** runs the plugin, or not. Off, it adds nothing: its buttons,
  items, tabs and settings disappear until you switch it back on. Your selection,
  panels and open dialogs stay as they are. A plugin the host needs, such as
  its Save button, has no switch.
- With a plugin's line focused, **Right** opens its description and tags and
  **Left** closes them.
- **Not running** marks a plugin that stopped on an error. Reload the page to
  start it again.
- The tags under the description list what the plugin declares: the parts of
  the net it can read or change, its buttons and where they sit, its top-bar
  items, its tabs in the bottom panel and its settings, a service it offers
  other plugins, and whether it shows something inside the editor.
- **Assistant** marks a plugin that provides the AI assistant. The assistant
  panel shows that plugin's content, such as its chat. When several plugins
  carry the tag, **General › AI assistant** chooses one, and the first running
  one in this list fills the panel until you do.
- **Draws** marks a plugin that draws
  [net visualizers](net-visualizers.md#visualizers-drawn-by-a-plugin) in
  a picture language of its own. Off, the visualizers that name it show a
  line saying so in place of their picture.

Without plugins the section says so.

## Labs

Hosts can place application-specific controls after Petrinaut's built-in Labs
groups. For example, a host may put assistant provider and Voice availability
choices there. The host owns those controls, their availability, and how their
preferences are saved.

### Net Components (experimental)

Shows the tools that build a net from [components](composition.md): the Nets panel, the component tool in the bottom toolbar and, where the application offers libraries, the Components panel. A net that already holds components draws and runs with the setting off. This option appears when the net supports components. Off by default.

### Arc routing (experimental)

Six sliders shape how the arcs of a node share its outline. The canvas follows each slider as you drag it, and the values are saved with your other settings.

| Slider              | What it changes                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Spacing**         | How far apart the arcs on one side of a node sit. A side too short for that shares its length evenly.                                                  |
| **Side preference** | How strongly arcs arrive on the left of a node and leave on its right. At 0% an arc takes the side that faces the node at its other end.               |
| **Lean**            | How far an arc turns towards the node at its other end as it leaves.                                                                                   |
| **Fan**             | How far the arcs on one side spread out from its middle.                                                                                               |
| **Maximum turn**    | The most an arc turns away from straight out of its node, whatever Lean and Fan ask for.                                                               |
| **Stagger**         | How far apart arcs that head the same way bend, so they do not touch between their nodes. It also sets how far the two arcs of a two-way pair bow out. |

**Restore** under **Defaults** puts all six back to the values Petrinaut starts with.

### Compilation output (experimental)

Off by default. Adds a [Compilation](compilation-output.md) tab to the bottom panel.
