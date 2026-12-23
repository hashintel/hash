---
layer: ui.tour
role: Holds the running tour of the net, and which of its steps shows
---

A tour explains a net in steps. Each step has a text and names the objects the
text is about. The canvas shows the text on a card beside those objects,
highlights them and brings them into view.

This folder holds the state only. A plugin starts a tour with
`api.editor.startTour`, and the [canvas](layer:ui.views.canvas) draws it.

## Interface

| Name                | File                     | Use it to                                                                              |
| ------------------- | ------------------------ | -------------------------------------------------------------------------------------- |
| `Tour`, `TourStep`  | `tour-player.ts`         | Describe a tour. An object is a `SelectionItem`, the type `editor.reveal` uses.        |
| `TourPlayer`        | `tour-player.ts`         | Start a tour, go to a step, end the tour, and follow it through the store `running`.   |
| `TourPlayerContext` | `tour-player-context.ts` | Read the player of the editor. `Petrinaut` creates one per editor.                     |
| `TourOverlay`       | `views/SDCPN/components` | Draw the card of the running tour. `SDCPNView` mounts it.                              |
| `useTourCamera`     | `views/SDCPN/hooks`      | Bring the objects of each step into view. The renderer calls it beside its own camera. |

## Data flow

```ts
const stop = editor.startTour(tour); // shows the canvas, then calls player.start
player.running.get(); // { tour, step, index }: the first step

// Each part follows `running` by itself:
objectViews.highlight(step.items); // TourOverlay, on the canvas and in the lists
followObjects({ card, dot, line, step, objects }); // TourOverlay, once per frame
controller.setViewport(to, { animate: true }); // useTourCamera, once per step

player.goTo(1); // Next, Back and the arrow keys
player.end(); // Done, Escape, or `stop`
```

`tour.onStepChange` hears the index of each step, and `null` at the end.

`step.gesture` says how the step points at its objects. `createGuide` in
`tour-overlay/guide.ts` draws it, and `followObjects` calls it on each frame:

| Gesture    | What the person sees                                         |
| ---------- | ------------------------------------------------------------ |
| `point`    | A dot flies from the card and lands beside the first object. |
| `surround` | One line runs around all the objects.                        |
| `trace`    | The dot passes over the objects in order.                    |

## Rules

- **One tour runs at a time.** Starting one ends the other. The function that
  `start` returns ends its own tour only.
- **The camera belongs to the person.** The end of a tour gives the camera back,
  unless the person has moved it since the last step. `use-tour-camera.test.tsx`
  holds this.
- **A step renders no node.** The camera subscribes to `running` outside React,
  and `followObjects` writes the places of the card, the dot and the line to
  their elements.
- **A tour ends with its document.** `Petrinaut` ends it when it disposes the
  core instance.

## Pitfalls

- A step can name an object the canvas does not draw, such as a parameter. Its
  row in the entity list is highlighted, the camera stays, and the card is
  docked at the bottom.
- The canvas is hidden or unmounted outside the canvas view. The tour keeps its
  step meanwhile, and shows again with the canvas.
