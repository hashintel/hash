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
- During a simulation the plugin is given each firing as play passes it or as you step to it, so it can animate from one state to the next. A scrub, a pause, a move back and the fastest speed show the state at once. So does every move while **Animations** is off in [User settings](visual-settings.md), or while your system asks for reduced motion.
- A plugin that is switched off, stopped on an error or absent from the editor draws nothing: the picture says which plugin is missing. The visualizer and its code stay in the file.

A saved file keeps the plugin's identifier with the visualizer, under `plugin`. Another editor without that plugin opens the file and shows the visualizer's name and code.

## Names and files

When a place, a parameter or a token attribute takes a new name, the visualizers that read it follow in the same edit, as [other code does](drawing-a-net.md#names-and-titles). The one exception is a token attribute in [code a plugin reads](#visualizers-drawn-by-a-plugin). A file in which two visualizers have the same `id` does not open, and the message names the visualizer.
