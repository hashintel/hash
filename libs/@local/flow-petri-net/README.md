# @local/flow-petri-net

Compiles a `FlowDefinition` into the Petri net (SDCPN) that Petrinaut renders, and interprets a compiled net to work out a run's tokens: from a run's recorded events now, and for a net executor eventually.

## Where this fits

A flow has one definition, its `FlowDefinition`. Everything else is derived from it.

```mermaid
flowchart LR
  actions["Action definitions"]
  builder["defineFlow builder<br/>(in-repo flows)"]
  flowMode["Petrinaut flow mode<br/>(TODO FE-1912)"]
  stored["Flow Definition entity"]
  definition["FlowDefinition"]
  validate["validateFlowDefinition"]
  net["SDCPN flow net"]
  engine["Temporal flow engine,<br/>startFlow API"]
  petrinaut["Petrinaut view<br/>on the flow page"]
  interpreter["startFlowNetRun<br/>(interpreter)"]
  events["A run's FlowRunEvents"]
  executor["Petri net executor<br/>(TODO FE-1904)"]

  actions --> builder
  actions --> validate
  builder --> definition
  flowMode -->|edit intents| definition
  stored --> definition
  definition --- validate
  definition --> engine
  definition -->|compileFlowDefinition| net
  net --> petrinaut
  net --> interpreter
  events -->|replayFlowRunEvents| interpreter
  interpreter -->|a run's marking| petrinaut
  executor -->|fires held transitions| interpreter
```

- **`FlowDefinition`** (`@local/hash-isomorphic-utils/flows/types`) is the source of truth for what a flow does: its inputs, steps, connections and outputs. It's plain JSON, validated by `validateFlowDefinition`. Every connection is checked by `canConnect`, the one compatibility rule, which the builder's types mirror at compile time. Definitions say nothing about how a flow is started: triggers are separate.
- **The current Temporal engine** runs definitions directly, until the net executor replaces it (TODO FE-1904).
- **The flow net** is compiled from a definition, deterministically and in one direction. Definitions stay the source: the net's design will keep changing, which only means recompiling.

## Entry points

- `@local/flow-petri-net/compile-flow-definition` exports `compileFlowDefinition(flowDefinition, { layout }): Promise<SDCPN>`. It's async because it lays the net out with Petrinaut's ELK layout. With `layout: false` it leaves every node at the origin, for a net that runs rather than one that's shown, such as in a Temporal workflow, where ELK can't run.
- `@local/flow-petri-net/flow-net-keys` exports the functions every key in a compiled net is made with, and `getFlowNetElementId(net, key)`, which looks up the id a net gives the element built under a key (see **Ids** below), so that anything reading a net, such as an executor or a run's view, can find an element.
- `@local/flow-petri-net/flow-net-metadata` exports the types of what a compiled net records in its metadata (see **Metadata** below): `TransitionRole`, each role's `TransitionMetadata`, `InputSource`, and the root's, instances' and subnets' metadata.
- `@local/flow-petri-net/interpret-flow-net` exports `startFlowNetRun(net, { flowInputNames, waitForStepStarts }): FlowNetRun`. It runs a compiled net by its transitions' roles, working out the tokens itself. Each transition is either internal or held:
  - an internal transition fires as soon as it's enabled: `startAttempt`, `copyOutput`, `startItem`, `startCollecting`, `collectItem` and `finishCollecting`;
  - a held transition (`heldRoles`) can be enabled and still wait, because what happens outside the net decides whether it fires, and the driver fires it: an attempt's `succeedAttempt`, `failAttempt`, `retryAttempt` and `giveUp` always; `startForEach` unless its array is a constant, as it needs the array's length; and `startStep` only with `waitForStepStarts`. A failure that's retried is two firings, `failAttempt` then `retryAttempt`.

  `held()` lists the held transitions that are enabled, each for a step run, and `fire(heldFiring)` fires one, with an item count or the outputs an attempt produced, then every internal transition that enables, and returns those firings. `isHeld(role, stepRun)` and `attemptInProgress(stepRun)` answer for one step run without listing every other one, so a replay of a large `forEach` doesn't redo the whole list on each event. `attemptInputs(firing)` gives the inputs a `startAttempt` firing started its action with, for an executor to call the action with. A token's place and a firing's transition are given by a `FlowNetPath`, their ids from the root net down: `[placeId]` in the root net, and `[componentInstanceId, placeId]` inside a step's instance, since every instance of a subnet shares its places' and transitions' ids. A port fused with a place of the root net is that place, at `[placeId]`, as Petrinaut's flattener keeps the root place's id. `flowNetPathKey(path)` joins a path's ids with `::`, which is the id Petrinaut's flattener gives the same item. Read arcs from one place can read the same token, as when two inputs of a step read the same value.

- `@local/flow-petri-net/replay-flow-run-events` exports `replayFlowRunEvents(net, events)`, which fires the held transitions a run's `FlowRunEvent`s record. It returns the run's initial marking, each firing with the event that caused it, the marking and the held transitions enabled after the last event, and the events the net couldn't follow. It holds each action step's `startStep` until its `stepStarted` event: the executor only starts the steps that are ready once every step of the batch before has finished, so a step can have its inputs well before it starts. `toRootNetActualModeExecution(replay)` turns a replay into an execution for Petrinaut's Actual Mode, of the root net alone: the tokens whose paths have a single id, and the firings that move them, including a subnet's transition that puts a token into a fused port, under its instance's id. Every transition of an instance shares that id, and Actual Mode only resolves the net's `transitions`, so it can't yet name, chart or animate those firings.

Its implementation is in `src/compile-flow-definition/`:

- `compile-action-step.ts` and `compile-for-each-step.ts` add each kind of step to the root net.
- `generate-action-subnet.ts` makes the subnet an action's steps are instances of.
- `shared/` holds what those share: the step index (`flow-steps.ts`), the net being built (`net-builder.ts`), where each value is held (`value-places.ts`), colours, kernels, layout, and helpers for making places, transitions and arcs.

## What a compiled net looks like

Places are circles and transitions are boxes. Dashed arrows are read arcs, which don't consume the token. Thick lines are fusions: a port and a place of the root net that are one place. Places, transitions and instances are labelled by the keys they're built under (see **Ids** below).

```mermaid
flowchart LR
  runStart["a run starts"] -.-> inputPlace(("input.‹id›"))
  runStart -.-> pending(("Pending: ‹step›"))

  pending --> startStep["t.startStep.‹step›"]
  inputPlace -. read .-> startStep
  upstreamCopy(("value copy<br/>for this step")) -- consume --> startStep

  subgraph subnet ["subnet.‹action› (one per action, shared by its steps)"]
    direction LR
    inPorts(("in.‹input›<br/>ports")) --> startAttempt["startAttempt"]
    startAttempt --> inProgress(("InProgress"))
    inProgress --> succeedAttempt["succeedAttempt"]
    succeedAttempt --> outPorts(("out.‹output›<br/>ports"))
    succeedAttempt --> done(("Done<br/>port"))
    inProgress --> failAttempt["failAttempt"]
    failAttempt --> failed(("Failed"))
    failed --> retryAttempt["retryAttempt"]
    retryAttempt --> inProgress
    failed --> giveUp["giveUp"]
    giveUp --> gaveUp(("GaveUp<br/>port"))
  end

  startStep -- every input port --> inPorts
  outPorts === fusedOutput(("output.‹step›~‹output›"))
  fusedOutput -. read .-> reader["a reader's t.startStep"]
  fusedOutput -- "one consumer, no readers" --> consumer["its t.startStep"]
  outPorts -- "otherwise" --> copy["t.copyOutput.‹step›~‹output›"]
  copy --> shared(("output.‹step›~‹output›<br/>shared by readers"))
  copy --> copies(("copy.output…~‹consumer›<br/>a copy per consumer"))
  done === donePlace(("Done: ‹step›"))
  donePlace -. read .-> follower["t.startStep of a step<br/>that runs after it"]
  gaveUp === failedStepRuns(("FailedStepRuns"))
```

A for-each step adds an iterator and an accumulator around its nested steps:

```mermaid
flowchart LR
  arrayPlace(("array value")) -. read .-> startForEach["t.startForEach.‹forEach›"]
  forEachPending(("Pending: ‹forEach›")) --> startForEach
  startForEach --> iterator(("Iterator‹kind›<br/>ref, item_count, next"))
  iterator --> startItem["t.startItem<br/>while next #lt; item_count"]
  startItem --> iterator
  startItem --> item(("item.‹forEach›<br/>shared by readers"))
  startItem --> itemCopies(("copy.item.‹forEach›~‹consumer›<br/>a copy per consumer"))
  startItem --> nestedPending(("Pending: ‹nested step›…"))
  iterator --> startCollecting["t.startCollecting<br/>when next = item_count"]
  startCollecting --> accumulator(("Accumulator<br/>expected, done"))
  item -. read .-> nested["nested steps<br/>(as above)"]
  itemCopies -- consume --> nested
  nestedPending --> nested
  nested --> collected(("collected output<br/>the place its port is fused with,<br/>or a copy for collecting"))
  collected --> collectItem["t.collectItem"]
  accumulator --> collectItem
  collectItem --> accumulator
  accumulator --> finishCollecting["t.finishCollecting<br/>when done = expected"]
  finishCollecting --> forEachOutput(("output.‹forEach›~‹as›"))
```

- **Runs.** The net has no transition that starts a run. The executor starts one by putting a token in each flow input's places, and a `Pending` token in each top-level step's place, which the root's `metadata.flowInputs` and `metadata.pendingAtStart` list. Steps inside a for-each step get theirs when each item starts.
- **Ids.** The compiler builds the net from keys, such as `p.input.prompt`, `t.startStep.<step>` and `i.<step>` for a step's instance, all made by the functions in `src/flow-net-keys.ts`. Step ids can be any string without `~`, so instances have keys of their own, and `~` is what separates a step id from an output name (`p.output.<step>~<output>`), and a value from the consumer of its copy. Copies have a namespace of their own (`p.copy.output.<step>~<output>~<consumer>`), as a flow input's name can contain `~`. A key is a function of the definition alone, but it isn't an id: Petrinaut's ids are readable, PascalCase for places, transitions, instances, colours and subnets, 32 characters at most, and unique within a net. So each element is given a label, and takes its label as its id in PascalCase:
  - `Pending<Step>`, `Done<Step>`, `Iterator<Step>`, `Accumulator<Step>` and `FailedStepRuns` for the places of steps;
  - `Input<Name>`, `Output<Step><Output>` and `Item<Step>` for a value's shared place, and `CopyFor<Step><Input>` for a consumer's copy;
  - `Start<Step>`, `Copy<Step><Output>`, `StartAnItemOf<Step>`, `CollectTheItemsOf<Step>`, `CollectAnItemOf<Step>` and `FinishCollecting<Step>` for the root net's transitions;
  - `<Step><Action>` for a step's instance, with `Instance` in front when the step id starts with a digit;
  - a colour's kind, as in `Text`, `TextArray` and `TextOrWebPage`.

  A label that is too long is cut, and an id another element of the net already has takes a number (`PendingAB`, `PendingAB2`): places and instances keep theirs first, then colours, then transitions. So an id depends on the rest of the net, and can't be worked out from its key. The root net records the id of each of its elements, and of each subnet, by key in `metadata.ids`, and each subnet does the same for what's inside it: `getFlowNetElementId(net, key)` reads them. Kernels address places by id, and the endpoints in metadata are given by id too. Nothing follows an id that is changed afterwards, as by renaming a place in Petrinaut: `metadata.ids` and the endpoints in metadata would still give the old one.

- **Steps.** Each action step is a component instance of its action's subnet, keyed `i.<step>`. Its `t.startStep.<step>` fires once per run (or per item), because it consumes the step's `Pending` token. It reads or consumes each connected value according to the connection's `access`, which defaults to read, matching today's semantics. It feeds every input port of the action:
  - a connected value;
  - a constant, recorded in the instance's `metadata.constants`;
  - a value built from several, as an entity's properties are when each has a source of its own (`BuiltSource`): the step reads or consumes each connected value it's built from, and it's built when the step starts;
  - or, for an optional input with nothing connected and no default, a token marked absent (`present: false`).
- **`runAfter`.** Each step a step runs after adds a read arc to its `t.startStep` or `t.startForEach`, unless the step already reads it. `position` doesn't change the net.
  - A plain entry reads the place an action's `Done` port is fused with (`p.done.<step>`), or a for-each step's collected output.
  - An entry with `outputName` (a path) reads that output. `metadata.paths` lists them for a step only on paths: when every one is marked absent, no path to it was taken, so it doesn't start and the executor skips it.
  - A collected output or path output a step reads this way always gets a place no consumer takes it from. A path's output can be marked absent while the step still starts, so a for-each step only counts its own array (`metadata.array`) as missing.
  - The net can't skip a step, so a step where paths rejoin never starts in the net, though the executor runs it.
- **Ports.** Actions have an `in` port per input (or a `Start` port, with no inputs), and `out` ports: one per output, a `Done` port that `succeedAttempt` signals alongside the outputs, and a `GaveUp` port. A port's id is its input's or output's name in PascalCase (`ProposedEntities`), so the `Done` port is `Done2` when an output is already called that, and a subnet's transitions have their roles as ids (`StartAttempt`). Keys inside a subnet are prefixed with the subnet's name (`p.<action>.in.<input>`, `t.<action>.startAttempt`), which the subnet's `metadata.subnetName` gives. Its one parameter has the id `max_retries`.
- **Fusions.** A port of a step's instance and a place of the root net, the fusion's anchor, can be one place (`fusions`). A fusion is its members alone, the ports first and the anchor last, and has no id. The fused place is the anchor, so kernels and metadata address it by the anchor's id. Steps are fused into the root net where nothing has to happen between them:
  - an output port with its value's place, when the value needs no copy (below);
  - a `Done` port with `p.done.<step>`, when a step runs after the action with a plain line;
  - every instance's `GaveUp` port with `FailedStepRuns`, so a step that gives up fails its run with no transition of its own. `GaveUp` has `FailedStepRuns`' colour, as fused places must agree on their tokens.

  A step's start stays a transition: `t.startStep` gates a step on its `Pending` token, what it runs after and its guards, and puts constants and absent tokens in its input ports, so no output port is fused with an input port.

- **Outputs.** A transition is only added where one token has to become several. A step's output:
  - when only steps that read it, or a flow output, need it, is fused with the place `p.output.<step>~<output>` they read;
  - when a single step consumes it, with no readers, is fused with that place, which the step takes it from;
  - otherwise stays in the port, from which a `t.copyOutput.<step>~<output>` transition puts it in a place shared by the readers (and by a flow output), and in a copy for each step that consumes it, so consumers never race for a token. Fusing the port with the shared place would have `copyOutput` take from and put into one place.

  So every value a step reads or takes is in a place of the root net, but which one depends on its consumers, and anything that needs to find a value looks it up. An output nothing takes, and a `Done` port nothing runs after, stays in its port.

- **Flow inputs and collected outputs.** The executor, when a run starts, and a for-each step's `t.finishCollecting` put a value straight into a place shared by its readers and a copy for each step that consumes it.
- **For-each steps.** A for-each step iterates over its array:
  - `t.startForEach.<id>` turns the array into an iterator token, `{ref, item_count, next}`.
  - `t.startItem.<id>` starts one item per firing: it puts the item where each nested step takes it from, as for any other value (a place shared by the steps that read it, and a copy for each step that consumes it), and a `Pending` token for each nested step.
  - `t.startCollecting.<id>` hands over to an accumulator, `{expected, done}`.
  - `t.collectItem.<id>` consumes each item's collected output and counts it.
  - `t.finishCollecting.<id>` emits the collected output once `done` equals `expected`.

- **Tokens.** Tokens carry references to payloads, not the payloads themselves. Every colour has `run_id`, and `item_path`: empty outside any `for-each`, the item's index inside one (`"2"`), and the indices of the enclosing items, outermost first, inside nested ones (`"2.0"`).
- **Colours.** Each payload kind, and an array of it, is a colour with `ref` and `present`, and `item_count` for an array. (Not `length`, which Petrinaut's kernel language reserves.) Each kind has its own display colour. A colour of a subnet that shares its id with a port takes a number, as `Date2` does beside an input called `date`.
  - An input or output whose kind another input decides (`kindFrom`) is typed by the kind a step connects, so an action gets a subnet per combination of kinds its steps use.
  - Any other input accepting several kinds has a `oneOf` colour, such as `TextOrWebPage`, with a `kind` element saying which kind the token carries.
  - A `for-each` step's iterator is typed by the kind of array it walks (`IteratorText`).
- **Metadata.** The root carries `metadata.ids`: the id of each element by key (see **Ids** above); `metadata.flowInputs`: for each flow input, the places a run puts it in; `metadata.pendingAtStart`: the `Pending` places of the top-level steps; and `metadata.flowOutputs`: for each flow output, the place it's found at. Every endpoint the metadata records is a place of the root net. Each subnet carries its `actionDefinitionId`, its `subnetName` and its own `ids`. Every transition added for a step names it in `metadata.stepId`, so a run's view can map steps to the net and back; a for-each step's `t.collectItem` also carries its `collect`. A step's `t.startStep` carries `inputSources`: for each of the action's inputs, the place its value comes from with the connection's `access`, `wrap` and `whenMissing`, or that it's a constant, built from several values (with a place for each connected value), takes its default, or is absent. The arcs alone don't say which value feeds which input. A for-each step's `t.startForEach` carries its array's place in `array`, or the array itself in `constant`. Each transition carries `metadata.role` (see `TransitionRole` in `src/flow-net-metadata.ts`), which tells the executor how to treat it:
  - `succeedAttempt` and `failAttempt` fire when an action's activity completes, and `retryAttempt` or `giveUp` as the retry policy decides; `startForEach` fires once its array's length is known, unless it's a constant (see `interpret-flow-net` above);
  - every other transition fires as soon as it's enabled.

## Limitations

- **No guards.** Kernels only carry `run_id` and `item_path` forward and give every other attribute a default (`compile-flow-definition/shared/kernels.ts`). There are no guards yet: no correlation across inputs, and no iterator or accumulator conditions. So a compiled net builds in Petrinaut but doesn't simulate meaningfully. `interpret-flow-net` interprets roles instead.
- **A `for-each` step's shared item tokens stay after their item finishes.** The steps inside the `for-each` that read the item read it from one place, and nothing consumes it there. Consuming it needs a transition that knows every step of that item has finished, which needs the item correlation that FE-1914 adds. A step that consumes the item takes its own copy. For the same reason, a step that runs after a `for-each` step waits for its collected output, not for every step in its items, as the engine does.
- **Skip-if-missing** (`whenMissing: "skip"`) has no transition yet. The interpreter holds a step while a value it skips on is missing; skipping it is left to the executor (TODO FE-1904). So in the net, a step waits forever for a skipped step it runs after, while the engine counts it as finished.
