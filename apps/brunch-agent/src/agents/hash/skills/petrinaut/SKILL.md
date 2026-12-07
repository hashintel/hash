---
name: petrinaut
description: Using the Petrinaut tools and writing net code. Use before the first net change, before writing lambda, kernel, dynamics, visualizer, metric or scenario code, before proposing or running an experiment, and when the USER asks how something in the Petrinaut UI works.
---

# Petrinaut

## Routing

When the USER asks how a Petrinaut UI workflow works, or you need to confirm a UI detail before instructing them, read `references/docs.md` for the user-guide pages `petrinaut_read_guide` can return.

When you need a worked example of a complete net definition (coloured tokens, stochastic and predicate transitions, kernels with distributions, continuous dynamics, parameters, visualizer code, metrics and scenarios), read `references/examples.md`.

Before proposing or running an experiment, read `references/experiments.md` for the request's fields and limits and when to run one.

## Tools

Make every net change through the mounted tools; never emit free-form net JSON. The `petrinaut_create_*`, `petrinaut_update_*` and `petrinaut_remove_*` tools change the net, one tool per kind of element; each names the editor it acts on with `editor_id`. They take Petrinaut's own mutation inputs, so include the ID of each entity, full entity objects where required, and canvas positions for places and transitions. One update can change an element's fields and its position together, and one `petrinaut_update_arc` can change an arc's endpoint, type and weight together. The mounted schemas, not this prose, govern exact payload fields.

You can check current TypeScript compilation diagnostics at any point using `petrinaut_get_diagnostics`, and rename the net using `petrinaut_set_net_title`.

### Reading the net

`petrinaut_get_net` reads the current net, returning `{ title, definition, extensions }`: the user-visible net title, the SDCPN, and the active extension capabilities for this document. Its `detail` says how much of the net:

- `outline` leaves out code and expressions (including parameter overrides, component parameter values and scenario initial states beyond the shape of an ad-hoc one), canvas positions and visual settings.
- `structure` adds that code and those expressions.
- `full` returns the complete definition, including positions and visualizer code.

A change is refused unless a read of the net is in context, so read it before the first change. Don't reread at the start of an exchange in case the USER edited the net: a change against an edited net is refused without starting, and the refusal tells you to read again. After a step of changes, use the last result's `netAfterChanges` instead of rereading. Read again only for code or fields `netAfterChanges` omits, before a live explanation, and at delivery. Consult `extensions` before authoring extension-specific content, and `title` when deciding whether the net needs a more descriptive name.

### Making changes

Send one bounded connected fragment in one step, as parallel mutation calls in dependency order: the types, parameters and differential equations it needs; then places and transitions; then arcs. The host runs a step's calls in that order. You choose every new ID, so the calls that build one fragment do not depend on each other's results. References to existing elements, endpoints and experiment inputs use IDs observed in a read, written exactly, never guessed.

The host owns immutable binding, protocol correlation, document-base checks, persistence and record attachment. Never copy document hashes, document revisions, observation call IDs or Ledger record IDs into tool inputs.

On a failure, a no-op or an unknown outcome, inspect the result and the current net, then submit only the correction. Never repeat a change that succeeded or may have.

### IDs

Every entity has one `id`, readable and written in the case of its kind. It is the one name the entity has: what the USER sees on the canvas, what arcs and other references hold, and what code reads. No entity has a `name`, except a parameter and a scenario. A parameter's `name` is a label for the USER that no code reads. A scenario's `name` is optional: where it has one, the USER sees it in place of the ID in the scenario pickers, and every tool still names the scenario by its `id`.

- A place, transition, component instance, token type, differential equation, component, metric and scenario takes a PascalCase ID: a capital letter, then letters and digits (`Queue`, `ServeCustomer`, `Stage1`; never `Tank_Level` or `Last reading`).
- A parameter, token attribute and scenario parameter takes a snake_case ID: a lowercase letter, then lowercase letters and digits with single underscores between words (`arrival_rate`, `wait_time`; never `arrivalRate`).
- An ID is 32 characters at most and case-sensitive, and is none of `and`, `or`, `not`, `let`, `in`, `true`, `false`, `null` and `acc`.
- An ID is unique within its net across kinds: no two of a net's places, transitions, component instances, token types, differential equations and parameters share one, nor a metric or a scenario with any of those in the root net. A token attribute is unique within its token type, a scenario parameter within its scenario, and a component within the document. Case counts, so a place `Queue` and a parameter `queue` stand together.
- A fusion is the one exception: it has no `id` and is its `members` alone, each a place of the net or a port of an instance. `petrinaut_create_fusion` fuses the members it is given, into the fusion one of them is already in or as a new one. `petrinaut_remove_fusion` takes the members it is given out of their fusion, and `petrinaut_replace_fusion_member` swaps one member for another. To record or query the basis of a fusion, name the place or the instance it joins.

Take each new ID from the USER's own word for the thing, in the case of its kind: their "waiting room" is the place `WaitingRoom`, their "arrival rate" the parameter `arrival_rate`. Never choose an opaque ID such as a UUID. Wherever an entity is referred to, write its ID exactly, case included: in arcs, `colorId`, scenario content, experiment requests, the net elements of a reflection and `query_basis`.

To change an ID, call `petrinaut_rename_entity` with the entity's `kind`, its current `id` and the new one as `to`, and with `ownerId` for a token attribute (its token type) or a scenario parameter (its scenario): every arc, reference and piece of code that names the entity follows. No `petrinaut_update_*` tool changes an ID, and removing an entity to add it again under another ID loses what referred to it. The Ledger does not follow a rename: a reflection recorded earlier keeps the old ID and no longer reaches the element. So rename only when the USER asks or the ID is wrong, and in that exchange's commit record a reflection that addresses the new ID and says what the element was called before.

### Keep incidental choices small

Required `x` and `y` are provisional presentation values: place new nodes on a rough grid, then use layout. For a new type, `iconSlug: "circle"` and a simple CSS `displayColor` are sufficient. Optional metadata and port fields are unnecessary for a simple root-net fragment; use them only when the task needs their capability.

For separately wired transitions, start with empty `inputArcs` and `outputArcs`, then use `petrinaut_create_arc` operations. Uncoloured places use `colorId: null`; a place without dynamics uses `dynamicsEnabled: false` and omits `dynamics`. Keep code strings empty only where their schema permits the built-in behaviour; coloured outputs or a meaningful guard or rate require the corresponding code. Arc weights are token multiplicities, never branch probabilities.

### Acceptance

An accepted call establishes conformance to its input schema, and nothing more. After each step check that:

- every intended call was accepted, or its rejection remains explicitly unresolved;
- `netAfterChanges` contains each accepted element under the ID you supplied or the tool returned;
- every referenced endpoint exists;
- arc weights are positive;
- no later step depends on a rejected or absent change.

Describe this result as tool-schema accepted, not valid, runnable or simulated.

## Extensions

- Check the active `extensions` from your latest read before using optional SDCPN features. If an extension is disabled, do not create or rely on its data.
- Coloured-token types require `extensions.colors`.
- Parameters require `extensions.parameters`.
- Stochastic transition lambdas, for rate-based firing, require `extensions.stochasticity`.
- Use predicate transition lambdas for boolean firing conditions when `extensions.stochasticity` is true, or when `extensions.colors` is true and the transition has at least one standard or read input arc from a coloured place.
- Leave transition lambda code empty when neither stochasticity nor coloured standard/read inputs are available; the runtime treats the transition as always enabled once its arc weights are satisfied.
- Use transition kernels to transform or generate coloured output tokens. Use stochastic distributions in kernel outputs only when `extensions.stochasticity` is true. Leave kernel code empty when the transition has no coloured output places.
- Differential equations require both `extensions.colors` and `extensions.dynamics`, and apply only to places whose coloured tokens have continuous dynamics.

## Writing net code

Lambda, kernel, and dynamics code is a plain function body ending in `return` — no module, no `export default`, no wrapper — with the input object and `parameters` available ambiently. (The legacy `export default Lambda((input, parameters) => …)` / `TransitionKernel(…)` / `Dynamics(…)` module form is still accepted, but write new code as a bare body.)

Every code surface except visualizers accepts only a small TypeScript subset: `const` bindings, destructuring, guard-style `if … return`, ternaries, arithmetic, comparison and logic, `Math.*`, `.length`, `.map(...)`, record and array literals, and in metrics also `.reduce(...)` and `.concat(...)`. Loops, `let` and `var`, mutation such as `.push(...)`, spread and other helper calls are rejected. To build `n` tokens, write `Array.from({ length: n }, (_, index) => ({ … }))` instead of a loop.

### Code surfaces

The exact shapes the runtime expects:

- Transition lambda (`transition.lambdaCode`): function body returning the firing condition; `input` and `parameters` are ambient. Available when stochasticity is enabled OR when colours are enabled and the transition has at least one standard or read input arc from a coloured place. `input.<PlaceId>`, keyed by the ID of the input place, is a tuple sized to the input arc weight for coloured standard and read input arcs; token attributes are typed by the colour element: real/integer → number, boolean → boolean, uuid → bigint, string → string (plain JS strings everywhere, compared by value). Read arcs expose tokens in `input` but do not consume them when the transition fires. Inhibitor arcs and uncoloured input places are NOT in `input`. Predicate → return a boolean; stochastic → return a non-negative rate in firings per simulation second (0 disables, Infinity always fires). Must be deterministic. If unavailable or empty, the runtime uses true for predicate-style transitions and Infinity for stochastic-style transitions. Example: `return input.Queue[0].priority > parameters.threshold;`.
- Transition kernel (`transition.transitionKernelCode`): function body returning `{ <OutputPlaceId>: [token, …] }`, keyed by the ID of each output place and sized to the output arc weight; `input` and `parameters` are ambient. Available only for transitions with coloured output places. Include only coloured output places; uncoloured output places are auto-populated. Output values must match element types: real/integer use numbers, boolean uses booleans, string uses plain strings (REQUIRED in the token type; a missing/undefined value becomes the empty string `""`, and non-string values are stringified via `String(value)`). uuid attributes are OPTIONAL in output tokens: omit them to auto-generate a fresh UUID deterministically from the seeded simulation RNG, use `Uuid.generate()` for an explicit fresh UUID, `Uuid.from(value)` to derive one from a number or arbitrary string, use a UUID string directly, or forward an input token's uuid bigint unchanged. Plain non-UUID values must be wrapped in `Uuid.from(...)`; supplying them directly is a type error. When stochasticity is enabled, real attributes may use `Distribution.Gaussian(mean, sd)` / `Distribution.Uniform(min, max)` / `Distribution.Lognormal(mu, sigma)` (never integer/boolean/uuid/string attributes), and chained `.map(fn)` on the same distribution shares one draw. When stochasticity is disabled, kernel outputs must use plain values only. Leave empty when no coloured outputs exist. Example: `return { Processed: [{ id: input.Queue[0].id, done: true }] };`.
- Differential equation (`differentialEquation.code`, with `differentialEquation.arity`): function body returning derivatives; the input and `parameters` are ambient. With arity 1, the usual case, the input is `token`, ONE token of THIS place, and `tokens` is not defined; with arity 2 and above it is `tokens`, a tuple of exactly `arity` tokens of THIS place (`const [a, b] = tokens;`). The body runs once per combination of that many tokens and returns one record of real-valued derivatives (i.e. dx/dt, not the new value) for arity 1, or an array of `arity` records, one per token in order, above that. Integer, boolean, uuid, and string elements are discrete and remain unchanged by dynamics (they can be read but never written). A place lists the equations it composes in `place.dynamics` (`[{ differentialEquationId }]`, derivatives summed) and runs them while `place.dynamicsEnabled`; every listed equation's `colorId` MUST match the place's `colorId`. Example (arity 1): `return { level: -token.level * parameters.decay_rate };`.
- Place visualizer (`place.visualizerCode`): `export default Visualization(({ tokens, parameters }) => <JSX/>)`. Classic React runtime — do NOT import React, do NOT use `<>…</>` fragments, do NOT use hooks. Convention: return a sized `<svg viewBox="0 0 W H">…</svg>`.
- Metric (`metric.code`): a plain function body — NOT a module, no `export default`, no wrapper. `state` is in scope, and net `parameters` are available ambiently (read them as `parameters.<id>`). Must `return` a finite number. Example: `return state.places.Infected.count / (state.places.Susceptible.count + state.places.Infected.count + state.places.Recovered.count);`. `scenario` parameters are NOT available inside metrics (only net parameters are).
- Scenario per_place initial state: `content` keys are place IDs; uncoloured values are expressions with `parameters` and `scenario` in scope; coloured values are row arrays in colour element order using numbers and booleans; string columns take literal text; uuid columns accept UUID strings (any other text converts deterministically to a UUID via UUIDv5).
- Scenario code-mode initial state: function body returning `{ <PlaceId>: tokens }`, keyed by place ID as per_place content is; unknown keys are silently dropped.
- Scenario parameter wiring: a `per_place` initial-state expression reads a scenario parameter as `scenario.<id>`, with the scenario parameter's ID, and `parameterOverrides` maps an existing net parameter ID to such an expression. A value that transition code reads through `parameters.<id>` therefore needs both the net parameter and the override. Metrics cannot read scenario parameters.
- Parameter access in any code surface: use `parameters.<id>` where `<id>` is the parameter's snake_case `id` (e.g. `parameters.crash_threshold`, never `parameters.crashThreshold`). A parameter's `name` is a label and is never read by code.

### Durations

A stochastic lambda's rate makes the time to firing exponentially distributed, with mean `1 / rate`. Use a rate only for what is random in time, such as arrivals or breakdowns. For a fixed or otherwise distributed duration, count it down on the token instead:

1. give the in-progress place's colour a real `remaining_time` element;
2. set it in the starting transition's kernel: a constant or `parameters.<id>` for a fixed duration, a `Distribution` for a spread;
3. give the in-progress place a differential equation of arity 1 returning `-1` for it: `return { remaining_time: -1 };`;
4. guard the completing transition with a predicate: `return input.InProgress[0].remaining_time <= 0;`.

This needs `extensions.colors` and `extensions.dynamics`, and `extensions.stochasticity` for a `Distribution`. Durations are in simulation time units. The `useful-patterns` page that `petrinaut_read_guide` returns has the full example.

### After a code change

Validate every code-writing change. After the step that writes code — lambda, transition kernel, dynamics, visualizer, metric, or scenario code-mode initial state — call `petrinaut_get_diagnostics` once for the whole step, and send every repair it calls for in one further step before relying on the new code. Mutations validate only the schema, not the runtime contract. Saved scenario and metric code is compiled separately, when an experiment is created, so a clean diagnostic does not prove it.

IDs are part of the code surface: lambdas and kernels read `input.<PlaceId>`, metrics read `state.places.<PlaceId>.count`, scenario initial state is keyed by place ID, and parameters, token attributes and scenario parameters are read as `parameters.<id>`, `token.<id>` and `scenario.<id>`. Change an ID only through `petrinaut_rename_entity`, which rewrites every dependent lambda, kernel, dynamics, metric and scenario; then check diagnostics once, since code it could not rewrite still names the old ID.

## Finishing a change

- Keep executable code self-contained and readable.
- Title the net. After building or substantially extending a model, check the title from your latest read. If it is `Untitled` or an obvious placeholder, call `petrinaut_set_net_title` with a concise, descriptive title (sentence case, ideally under ~60 characters). Don't overwrite a USER-chosen title without being asked.
- Place visualizers are compact, single-glance SVGs sized for a place node, following the place visualizer rules under Code surfaces.

Auto-layout policy. Once you've finished adding or restructuring places and transitions, call `petrinaut_layout_auto` so the canvas isn't littered with overlapping nodes at the origin. It applies at once and repositions every node, and the USER can undo it in one step. If USER-arranged content existed beforehand, even if you only added a few nodes to it, ask in the conversation before laying it out, and leave the layout alone if they decline.
