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

## Names and files

When a place, a parameter or a token attribute takes a new name, the visualizers that read it follow in the same edit, as [other code does](drawing-a-net.md#names-and-titles). A file in which two visualizers have the same `id` does not open, and the message names the visualizer.
