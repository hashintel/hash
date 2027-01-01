---
layer: ui.object-views
role: Records which elements of the editor show which object of the net, and highlights them
---

The registry maps an object of the net to the elements that show it. A place
has up to three: its node on the canvas, its row in the entity list and its
cell in Definitions. A metric has its row, its cell, and the chart of each
experiment that measures it, in the results and in a window.

A view registers its element, and everything else names the object. Code that
draws attention to a place holds `{ type: "place", id }` and no selector, ref
or position, so a view can change its markup without breaking it. Plugins get
`highlight` as `api.editor.highlight` and receive no element.

## Interface

| Name                        | File                        | Use it to                                                   |
| --------------------------- | --------------------------- | ----------------------------------------------------------- |
| `useObjectView(item)`       | `use-object-view.ts`        | Get the `ref` of the element that shows `item`.             |
| `ObjectViewsContext`        | `use-object-view.ts`        | Read the registry of the editor.                            |
| `ObjectViewsProvider`       | `object-views-provider.tsx` | Create the registry of one document. `Petrinaut` mounts it. |
| `registry.elementsOf(item)` | `object-view-registry.ts`   | List the elements that show `item`.                         |
| `registry.highlight(items)` | `object-view-registry.ts`   | Highlight `items`. Call the function it returns to end it.  |
| `highlightStyle`            | `highlight-style.ts`        | Draw the highlight. The root of the editor carries it.      |

`item` is a `SelectionItem`, the type the selection and `editor.reveal` use.

## Declaring a view

```tsx
const PlaceBadge = ({ id }: { id: string }) => (
  <span ref={useObjectView({ type: "place", id })}>…</span>
);
```

The hook returns a ref and adds no element. A view that shows an object only
sometimes, such as the chart of a metric written for one experiment, passes
`null` when it shows none.

## Data flow

1. React attaches the element. The ref registers it under the item's type and
   id.
2. A reader calls `elementsOf(item)` when it needs the elements, for example
   to measure them.
3. React detaches the element, or an `Activity` hides the view, and the ref's
   cleanup removes it. `elementsOf` lists visible views only.

A highlight writes `data-object-highlighted` on the registered elements, and
`highlightStyle` draws from that attribute. No component renders for it.

## Rules

- **Declare the outermost element of the view.** A reader measures and outlines
  what is registered. On a node it is the parent of `.node-surface`.
  `object-views.test.tsx` holds this for every kind of node, compact and
  classic.
- **A hidden view shows nothing.** An `Activity` detaches the refs below it. A
  view hidden with CSS alone stays mounted, so what hides it gives it
  `noObjectViews`, as the sidebar does for the rows behind the search.
  `LeftSideBar/panel.test.tsx` holds this.
- **Read the elements in a handler or an effect.** The registry is no store:
  a render that called `elementsOf` would not run again when a view mounts.
- **A view outside an editor registers nowhere.** The default value of the
  context keeps nothing, so the preview draws the same views without a registry.
