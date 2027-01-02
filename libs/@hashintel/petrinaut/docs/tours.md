# Tours

A tour explains a net in steps, on the canvas. Each step has a short text and can be about some objects of the net, such as a place and the transition that takes its tokens.

A tour starts from a [plugin](visual-settings.md#plugins) that offers one, when you ask for it there. Petrinaut AI [offers tours in its answers](ai-assistant.md#tours-from-chat). A tour changes nothing in the net, so it also works while the net is read-only.

## Follow a tour

The editor shows the canvas with a card on it. The card has the title of the tour, the text of the step and the number of the step, such as "2 of 5". The objects of the step are highlighted on the canvas and in the lists of the editor, and the canvas moves only as far as it needs to show them. A step about objects inside a [component](composition.md) opens that component.

| To             | Press                                   | Or the key      |
| -------------- | --------------------------------------- | --------------- |
| Go on          | **Next**                                | **Right arrow** |
| Go back a step | **Back**                                | **Left arrow**  |
| End the tour   | **Done** on the last step, or the **×** | **Escape**      |

The arrow keys work while the card has the focus, or after you click an empty part of the canvas. If you click something else, such as a node, the tour goes on: click the card to use them again. **Escape** also ends the tour from the canvas and from a floating window, except while you type in one of its fields.

You can pan, zoom and select during a tour. Floating windows, such as the results of an [experiment](experiments.md), stay open, and the canvas shows the objects beside them.

One tour runs at a time. Starting another ends the first.

## What you see when a tour ends

The editor goes back to what it showed before the tour: Simulate, Definitions, an open [visualizer](net-visualizers.md) or a component, and the same part of the canvas.

It stays where you are if you moved on during the tour:

- If you moved the canvas after the last step, it stays there.
- If you opened another component, it stays open.
- If you left the canvas, for Definitions or a visualizer for example, you stay in that view. The tour waits on its step meanwhile, and its card shows again with the canvas.
