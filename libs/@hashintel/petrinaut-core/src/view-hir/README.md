---
layer: core.view-hir
role: Lowers visualizers of places and of nets (JavaScript with JSX) to a view tree over HIR expressions, checks what it draws, and interprets it into element values
---

# Petrinaut view HIR

A place visualizer is a JavaScript function body with JSX and ambient
`tokens`, `parameters`, `width`, and `height`. Legacy `Visualization(...)` modules also work, with TypeScript deprecation hints.
A net has a list of visualizers of its own, the root net's or a component's. Each is the same with `places` in place of `tokens`: see [What a visualizer draws](#what-a-visualizer-draws).
Both forms lower to the view HIR: a tree of elements, and of the conditionals and
comprehensions that choose or repeat them, whose every value is an
expression of the expression HIR (`../hir`) under the `visualizer` surface.
Nothing from a net runs as JavaScript; the editor interprets the tree for
each frame and turns the element values into React elements.

```text
visualizer code (JSX)
  -> lower-view.ts        JSX, ?:, && and .map become view nodes;
                          every other expression -> ../hir/lower-typescript.ts
  -> view-hir.ts
  -> check-view.ts        allowlists, attribute and child types, the root is
                          one Visualizer.Svg or one Visualizer.Scene;
                          expressions -> ../hir/typecheck.ts
  -> interpret-view.ts    element values; expressions -> ../hir/interpret.ts
  -> the editor's renderer, through visualizer-scene.ts for a scene
```

## Why a separate tree

The expression HIR is the one compiler for dynamics, lambdas, kernels,
metrics and scenario code, and its emitters produce buffer programs and
shaders. A picture needs elements, fragments, text children and a root that
draws; none of that can compile to a buffer, and carrying it in the
expression grammar would spread `element` cases through every pass and
emitter. The view HIR keeps those in one place and reuses the expression HIR
for what is genuinely shared: field reads, arithmetic, `Math.*`, `.map`,
`.filter`, `.slice`, template literals and `const` bindings.

The expression HIR still knows the `visualizer` surface, because the rules a
visualizer's expressions follow are expression-level: conditions are judged
by truthiness, `&&` and `||` return an operand, `+` joins text, an index
past the end reads as `null`. Those rules are gated on the surface in the
expression lowering, checker and interpreter, and apply to no other surface.

## What a visualizer draws

`HirVisualizerContext` has a `subject`. It decides one prop of the component and nothing else: the tree, the allowlists and the interpreter are the same for both.

| Subject | Prop     | Its type                                                                               | Built by                    |
| ------- | -------- | -------------------------------------------------------------------------------------- | --------------------------- |
| `place` | `tokens` | One record per token of the place, or of unknown shape with no type                    | `buildVisualizerContext`    |
| `net`   | `places` | Every place of the net by name, each `{ count, tokens }`, as a metric's `state.places` | `buildNetVisualizerContext` |

`visualizerAmbientNames` gives the names a bare body reads for a subject, and `lowerVisualizerToHir` passes them to the lowering, so `places` in a place's visualizer stays a name the code may use for itself.

A net's picture is drawn for one instance of the net. `interpretViewHir` takes the `places` of that instance as a record its caller builds, and `indexCompositionState` in `../composition/instance-state.ts` says which flat place of a run holds each place of an instance, fused ports included.

## Grammar

| Node      | Lowered from                                             |
| --------- | -------------------------------------------------------- |
| `element` | `<tag attr={…}>…</tag>`, `<>…</>` (tag `#fragment`)      |
| `text`    | literal JSX text, whitespace-cleaned as JSX compilers do |
| `expr`    | `{expression}` in child position, written as text        |
| `empty`   | `null`, `true`, `false` in child position                |
| `cond`    | `condition ? a : b`, or a guard `if` in a block body     |
| `and`     | `condition && a` (a falsy condition is the result)       |
| `map`     | `target.map((item, index?) => a)`                        |
| `let`     | `const` bindings of a block body                         |

The root is `ViewHir`: the props parameter (`({ tokens, parameters })`) and
the body. Bare bodies bind the same props without a source wrapper, keeping
diagnostic spans in the original code. `check-view.ts` requires every return
path to produce a single root element, `Visualizer.Svg` or `Visualizer.Scene`. This builtin root is distinct from SVG drawing elements. Native `svg` roots and nested SVGs remain accepted as deprecated compatibility syntax; nested `Visualizer.Svg` roots are rejected. The root tag identifies the renderer; additional visualizer types can define their own lowering and rendering rules without widening the SVG child allowlist.

## What a visualizer may draw

`view-elements.ts` holds the allowlists: SVG drawing, container, text and paint-server elements; their geometry, paint and text attributes, `key`, and a `style` object of common properties. Images, links, scripts, embedded content, event handlers and namespaced attributes are refused by the lowering. A value may call only colour, gradient, shape, math, transform, timing and substitution functions, read with a standard CSS tokenizer so escapes and nesting cannot hide one, and `url(...)` only as an unquoted fragment reference, `url(#marker)`. The renderer applies the same sets and value rule again before anything reaches the DOM, since attribute values may be computed at run time.

`visualizer-svg.ts` defines the SVG root properties and validates both literal and computed values. The editor supplies viewport dimensions when interpreting a frame, owns the actual SVG size, and keeps the optional scene camera outside the compiled view. Resizing does not trigger compilation.

## Main modules

| Module                        | Role                                                                    |
| ----------------------------- | ----------------------------------------------------------------------- |
| `view-hir.ts`                 | The view node grammar, the `ViewHir` root and tree walkers.             |
| `view-hir-schema.ts`          | Zod schema in lockstep with the grammar, for the worker boundary.       |
| `lower-view.ts`               | Lowers the module shape and JSX; delegates expressions to the HIR.      |
| `reject-typescript-syntax.ts` | Refuses annotations, casts and other TypeScript-only syntax.            |
| `check-view.ts`               | Allowlists, attribute and child types, the root element requirement.    |
| `interpret-view.ts`           | Evaluates a view into `ViewElementValue` trees for the renderer.        |
| `view-elements.ts`            | The elements, attributes and style properties a visualizer may draw.    |
| `view-language.ts`            | A picture language given as a table, and the check of a view in it.     |
| `visualizer.ts`               | Lowers and checks one visualizer; the worker's `sdcpn/lowerVisualizer`. |

`net-visualizer.test.ts` holds the tests of the `net` subject.

## Picture languages

A picture can be written in elements other than the editor's own. A `ViewLanguage` is a table: the root element, and each element with its attributes, the kind of value each attribute holds, and whether the element holds elements, text or nothing. `lowerVisualizerToHir(code, context, language)` then accepts those elements and no others, and `checkViewInLanguage` checks each value against its kind. The code is still JavaScript with JSX over the same props, and `interpretViewHir` evaluates the view as any other.

A kind is one of a scene's kinds, `text`, `boolean`, `{ oneOf }` for one word of a list, `{ record }` for an object of fields that each hold a kind, or `{ map }` for an object whose fields the code names itself. An object written out in the code is checked field by field, and one that a `const` holds is checked by its type.

The table is plain data, so it crosses the worker boundary with the code. A plugin that draws a net's visualizers states its language this way: see [the plugin guide](doc:ui.plugins/writing-a-plugin).

`Visualizer.Svg` accepts `backgroundColor`, `origin`, `viewBox`, and `navigation`. An explicit viewBox and an origin are mutually exclusive. The editor fits fixed drawings proportionally and keeps a navigable scene's camera through frame and code updates.

## 3D scenes

`<Visualizer.Scene>` is a second root. The lowering, the tree and the interpreter are the ones a drawing uses; what differs is the vocabulary and what the editor does with the result.

`scene-elements.ts` holds the vocabulary: `group`, `box`, `sphere`, `cylinder`, `cone`, `model` and `label`, each with the attributes it takes and the kind of value each attribute holds. An SVG attribute holds text. A scene's holds a number, a triple of numbers or a colour, so the checker types each by its kind, and the language service declares the same kinds to TypeScript. The checker keeps the two vocabularies apart: a solid outside a scene and an SVG shape inside one are both reported.

`readVisualizerScene` in `visualizer-scene.ts` turns the element values of one frame into a `VisualizerScene`: the root's options and a tree of nodes with every default filled in. It is plain data, and it is the whole interface to whatever draws it. Values computed at run time are validated there, as the SVG renderer validates its own.

### Models

A model is the one resource a visualizer loads, which the SVG vocabulary forbids outright: a URL built from a token's values would carry them to another host. A scene keeps that guarantee by another route.

- The root declares its models as an object literal of names and URLs, `models={{ Truck: "/models/truck.glb" }}`. The lowering refuses any other form, and any URL that is not a string literal.
- An element picks a model by name. The name is an ordinary value, so a token can choose among the models declared, and nothing more.
- `sceneModelsOfView` reads the table from the lowered code, not from a frame. What a document loads is known without running it, and is the same for every frame.

`isSceneModelUrl` says which URLs a table may hold: `http(s)`, a path, or a `data:` URL of a binary glTF. Whether to fetch one is the editor's decision.

### A scene under another root

A [picture language](#picture-languages) can draw the elements of a scene under a root of its own, with more attributes on them. Three readers take such a view apart with the checks a scene gets:

- `readSceneNodes(children, options)` reads element values as nodes. `extraAttributes` names the attributes the language adds, which the reader accepts and leaves alone, and `onNode` gives the element each node came from, where the language finds its own attributes and the `key`.
- `parseVisualizerSceneOptions` reads the root's attributes as a scene's options.
- `readSceneModelsOfView(view, root)` reads the models a root of that name declares, with what is wrong with each declaration it refuses.
