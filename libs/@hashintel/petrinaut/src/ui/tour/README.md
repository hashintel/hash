---
layer: ui.tour
role: Holds the running tour of the net, and which of its steps shows
---

A tour explains a net in steps. Each step has a text and names the objects the
text is about. The canvas opens the net that holds those objects, shows the
text on a card beside them, highlights them and brings them into view.

This folder holds the state only. A plugin starts a tour with
`api.tours.start`, and the [canvas](layer:ui.views.canvas) draws it.

## Interface

| Name                  | File                       | Use it to                                                                              |
| --------------------- | -------------------------- | -------------------------------------------------------------------------------------- |
| `Tour`, `TourStep`    | `tour-player.ts`           | Describe a tour. An object is a `SelectionItem`, the type `editor.reveal` uses.        |
| `TourPlayer`          | `tour-player.ts`           | Start a tour, go to a step, end the tour, and follow it through the store `running`.   |
| `TourPlayerContext`   | `tour-player-context.ts`   | Read the player of the editor.                                                         |
| `TourPlayerProvider`  | `tour-player-provider.tsx` | Create the player of one document. `Petrinaut` mounts it.                              |
| `TourCardHostContext` | `tour-card-host.ts`        | Hold the card over the floating windows. `EditorView` gives the element.               |
| `TourOverlay`         | `views/SDCPN/components`   | Draw the card of the running tour. `SDCPNView` mounts it.                              |
| `useTourNet`          | `views/SDCPN/hooks`        | Open the net of each step: the main net or a component. `TourOverlay` calls it.        |
| `useTourCamera`       | `views/SDCPN/hooks`        | Bring the objects of each step into view. The renderer calls it beside its own camera. |

## Data flow

```ts
tours.start(tour); // a plugin: shows the canvas, then calls player.start
player.running.get(); // { key, startedBy, tour, step, index }: the first step

// Each part follows `running` by itself:
navigate(openPetrinautComponent(netOfStep(net, running, open))); // useTourNet, once per step
objectViews.highlight(step.items); // TourOverlay, on the canvas and in the lists
followObjects({ layer, card, dot, line, shown, objects, clearArea, animated }); // TourOverlay, once: it then draws each frame
controller.setViewport(to, { animate: true }); // useTourCamera, once per step

player.goTo(1); // Next, Back and the arrow keys
player.end(); // Done, Escape, or tours.end(key): also goes back to Simulate, if it began there
```

A plugin reads the same store as `tours.running`, without the way back and the
id of another plugin. `plugins/plugin-tours.ts` builds it.

`step.gesture` says how the step points at its objects. `createGuide` in
`tour-overlay/guide.ts` draws it, and `followObjects` calls it on each frame:

| Gesture    | What the person sees                                         |
| ---------- | ------------------------------------------------------------ |
| `point`    | A dot flies from the card and lands beside the first object. |
| `surround` | One line runs around all the objects.                        |
| `trace`    | The dot passes over the objects in order.                    |

## Rules

- **One tour runs at a time.** Starting one ends the other.
- **A tour belongs to the plugin that started it.** `startedBy` has its id. The
  tour ends with that plugin, by the rule that closes a plugin's windows:
  `StoppedPluginTour` reads the plugin's status and not its host.
- **The camera belongs to the person.** The end of a tour gives the camera back,
  unless the person has moved it since the last step. `use-tour-camera.test.tsx`
  holds this.
- **So does the view.** The end of a tour goes back to the mode, view and open
  visualizer it began in, unless the person has left the canvas, for another
  view or for a visualizer, and to the net
  it found open, unless they have opened another since the last step. A tour
  that replaces another goes back to where the first one began.
- **A step renders no node.** The camera subscribes to `running` outside React,
  and `followObjects` writes the places of the card, the dot and the line to
  their elements.
- **A tour ends with its document.** `TourPlayerProvider` sits below the
  provider that is keyed by the document, and calls `abandon` when it unmounts.
  That ends the tour and navigates nowhere. A new core instance for the same document, as a `readonly` toggle makes, leaves the tour
  running. `plugins/plugin-tours.test.tsx` holds this and the rule before.
- **The card owns its keys.** While the card has the focus, the shortcuts of
  the canvas do not run: Backspace would delete the selection.
  `markFloatingKey` marks them, as it does those pressed in a window.
- **The objects and the card share one area.** `clearAreaOf` gives the part of
  the canvas that no panel, control or window covers. The camera brings the
  objects into it and the card stays in it, so neither ends up behind a window.
  Windows that leave no room for an object are ignored: the card then stands
  over them, and the objects may not show.
- **A window makes the camera move only as it opens or closes.** One that is
  dragged moves the card alone, until the next step.
- **Escape ends the tour from the card, the canvas and a window**, except in a
  field of a window, where it may mean something else.

## Pitfalls

- A step of no net, such as one about the whole net or about a metric, shows the
  net of the step before it, or else of the one after. A tour of such steps alone
  shows the main net.
- A step can name an object the canvas does not draw, such as a parameter. Its
  row in the entity list is highlighted, the camera stays, and the card is
  docked at the bottom.
- The canvas is hidden or unmounted outside the canvas view. The tour keeps its
  step meanwhile, and shows again with the canvas. One that ends meanwhile
  leaves the net and the camera where they are.
