---
name: petrinaut
description: Using the Petrinaut tools and writing net code. Use before the first net change, before writing lambda, kernel, dynamics, visualizer or scenario code, before writing the expression of a metric or a constraint, before proposing or running an experiment, and when the USER asks how something in the Petrinaut UI works.
---

# Petrinaut

## Routing

When the USER asks how a Petrinaut UI workflow works, or you need to confirm a UI detail before instructing them, read `references/docs.md` for the user-guide pages `petrinaut_read_guide` can return.

When you need a worked example of a complete net definition (coloured tokens, stochastic and predicate transitions, kernels with distributions, continuous dynamics, parameters, visualizer code, metrics and scenarios), read `references/examples.md`.

Before writing a metric or a constraint, read `references/expressions.md`: both are written in the expression language, which is not TypeScript, and only what that page lists exists.

Before proposing or running an experiment, read `references/experiments.md` for the request's fields and limits and when to run one.

## Tools

Make every net change through the mounted tools; never emit free-form net JSON. The `petrinaut_create_*`, `petrinaut_update_*` and `petrinaut_remove_*` tools change the net, one tool per kind of element; each names the editor it acts on with `editor_id`. They take Petrinaut's own mutation inputs, so include stable IDs, full entity objects where required, and canvas positions for places and transitions. One update can change an element's fields and its position together, and one `petrinaut_update_arc` can change an arc's endpoint, type and weight together. The mounted schemas, not this prose, govern exact payload fields.

You can check current TypeScript compilation diagnostics at any point using `petrinaut_get_diagnostics`, and rename the net using `petrinaut_set_net_title`.

### Reading the net

`petrinaut_get_net` reads the current net, returning `{ title, definition, extensions }`: the user-visible net title, the SDCPN, and the active extension capabilities for this document. Its `detail` says how much of the net:

- `outline` leaves out code and expressions (including parameter overrides, component parameter values and scenario initial states beyond the shape of an ad-hoc one), canvas positions and visual settings.
- `structure` adds that code and those expressions.
- `full` returns the complete definition, including positions and visualizer code.

A change is refused unless a read of the net is in context, so read it before the first change. Don't reread at the start of an exchange in case the USER edited the net: a change against an edited net is refused without starting, and the refusal tells you to read again. After a step of changes, use `netAfterChanges` instead of rereading: it is in the `net` section at the end of your context or else in the last change result that has it. Only the latest is the net now; anything older shows it as it was then. Read again only for code or fields `netAfterChanges` omits, before a live explanation, and at delivery. Consult `extensions` before authoring extension-specific content, and `title` when deciding whether the net needs a more descriptive name.

### Making changes

Send one bounded connected fragment in one step, as parallel mutation calls in dependency order: the types, parameters and differential equations it needs; then places and transitions; then arcs. The host runs a step's calls in that order. You choose every new ID, so the calls that build one fragment do not depend on each other's results. References to existing elements, endpoints and experiment inputs use identifiers observed in a read, never IDs guessed from names. Existing IDs are UUIDs, shown shortened as `@` and six characters: write an existing ID exactly as shown, and never begin a new ID with `@`.

The host owns immutable binding, protocol correlation, document-base checks, persistence and record attachment. Never copy document hashes, document revisions, observation call IDs or Ledger record IDs into tool inputs.

On a failure, a no-op or an unknown outcome, inspect the result and the current net, then submit only the correction. Never repeat a change that succeeded or may have.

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

Every code surface except visualizers accepts only a small TypeScript subset: `const` bindings, destructuring, guard-style `if … return`, ternaries, arithmetic, comparison and logic, `Math.*`, `.length`, `.map(...)` and record and array literals. Loops, `let` and `var`, mutation such as `.push(...)`, spread and other helper calls are rejected. To build `n` tokens, write `Array.from({ length: n }, (_, index) => ({ … }))` instead of a loop.

### Code surfaces

The exact shapes the runtime expects:

- Transition lambda (`transition.lambdaCode`): function body returning the firing condition; `input` and `parameters` are ambient. Available when stochasticity is enabled OR when colours are enabled and the transition has at least one standard or read input arc from a coloured place. `input.PlaceName` is a tuple sized to the input arc weight for coloured standard and read input arcs; token attributes are typed by the colour element: real/integer → number, boolean → boolean, uuid → bigint, string → string (plain JS strings everywhere, compared by value). Read arcs expose tokens in `input` but do not consume them when the transition fires. Inhibitor arcs and uncoloured input places are NOT in `input`. Predicate → return a boolean; stochastic → return a non-negative rate in firings per simulation second (0 disables, Infinity always fires). Must be deterministic. If unavailable or empty, the runtime uses true for predicate-style transitions and Infinity for stochastic-style transitions. Example: `return input.Queue[0].priority > parameters.threshold;`.
- Transition kernel (`transition.transitionKernelCode`): function body returning `{ OutputPlaceName: [token, …] }` sized to the output arc weight; `input` and `parameters` are ambient. Available only for transitions with coloured output places. Include only coloured output places; uncoloured output places are auto-populated. Output values must match element types: real/integer use numbers, boolean uses booleans, string uses plain strings (REQUIRED in the token type; a missing/undefined value becomes the empty string `""`, and non-string values are stringified via `String(value)`). uuid attributes are OPTIONAL in output tokens: omit them to auto-generate a fresh UUID deterministically from the seeded simulation RNG, use `Uuid.generate()` for an explicit fresh UUID, `Uuid.from(value)` to derive one from a number or arbitrary string, use a UUID string directly, or forward an input token's uuid bigint unchanged. Plain non-UUID values must be wrapped in `Uuid.from(...)`; supplying them directly is a type error. When stochasticity is enabled, real attributes may use `Distribution.Gaussian(mean, sd)` / `Distribution.Uniform(min, max)` / `Distribution.Lognormal(mu, sigma)` (never integer/boolean/uuid/string attributes), and chained `.map(fn)` on the same distribution shares one draw. When stochasticity is disabled, kernel outputs must use plain values only. Leave empty when no coloured outputs exist. Example: `return { Processed: [{ id: input.Queue[0].id, done: true }] };`.
- Differential equation (`differentialEquation.code`, with `differentialEquation.arity`): function body returning derivatives; the input and `parameters` are ambient. With arity 1, the usual case, the input is `token`, ONE token of THIS place, and `tokens` is not defined; with arity 2 and above it is `tokens`, a tuple of exactly `arity` tokens of THIS place (`const [a, b] = tokens;`). The body runs once per combination of that many tokens and returns one record of real-valued derivatives (i.e. dx/dt, not the new value) for arity 1, or an array of `arity` records, one per token in order, above that. Integer, boolean, uuid, and string elements are discrete and remain unchanged by dynamics (they can be read but never written). A place lists the equations it composes in `place.dynamics` (`[{ differentialEquationId }]`, derivatives summed) and runs them while `place.dynamicsEnabled`; every listed equation's `colorId` MUST match the place's `colorId`. Example (arity 1): `return { level: -token.level * parameters.decay_rate };`.
- Place visualizer (`place.visualizerCode`): `export default Visualization(({ tokens, parameters }) => <JSX/>)`. Classic React runtime — do NOT import React, do NOT use `<>…</>` fragments, do NOT use hooks. Convention: return a sized `<svg viewBox="0 0 W H">…</svg>`.
- Metric (`metric.expression`): NOT a code surface. One formula in the expression language of `references/expressions.md`, passed as `expression` to `petrinaut_create_metric` and `petrinaut_update_metric`. It gives one number at one instant of a run. A place is read by its name and stands for its token count, a net parameter and another metric by their names: `RATIO(Infected, Susceptible + Infected + Recovered)`, `AVERAGE(Queue, .wait)`. `scenario` parameters are NOT available inside metrics (only net parameters are). Write every metric this way, without asking the USER which language to use. No tool takes `code` for a metric: where the expression language cannot say what is asked, say so. A metric that holds `code` and no `expression` is TypeScript from an older model: it runs, and it stays as it is unless the USER asks to change it, and then `petrinaut_update_metric` with an `expression` replaces it. A lambda and a kernel of the root net read a metric as `metrics.<Name>`.
- Constraint (`constraint.expression`): one condition in the same language, passed as `expression` to `petrinaut_create_constraint` and `petrinaut_update_constraint`: `Queue <= 10`, `ALWAYS[0, 60](Waiting < capacity)`. It restricts nothing: a Quick simulation in Petrinaut marks whether it held on that run, and an experiment does not judge it.
- Scenario per_place initial state: `content` keys are place IDs; uncoloured values are expressions with `parameters` and `scenario` in scope; coloured values are row arrays in colour element order using numbers and booleans; string columns take literal text; uuid columns accept UUID strings (any other text converts deterministically to a UUID via UUIDv5).
- Scenario code-mode initial state: function body returning `{ PlaceName: tokens }` keyed by NAME (asymmetric with per_place IDs); unknown names are silently dropped.
- Scenario parameter wiring: a `per_place` initial-state expression reads a scenario parameter as `scenario.<name>`, by the scenario parameter's `name`, and `parameterOverrides` maps an existing net parameter ID to such an expression. A value that transition code reads through `parameters.<name>` therefore needs both the net parameter and the override. Metrics cannot read scenario parameters.
- Parameter access in any code surface: use `parameters.<name>` where `<name>` is the parameter's `name`, which is lower_snake_case (e.g. `parameters.crash_threshold`, never `parameters.crashThreshold`).

### Durations

A stochastic lambda's rate makes the time to firing exponentially distributed, with mean `1 / rate`. Use a rate only for what is random in time, such as arrivals or breakdowns. For a fixed or otherwise distributed duration, count it down on the token instead:

1. give the in-progress place's colour a real `remaining_time` element;
2. set it in the starting transition's kernel: a constant or `parameters.<name>` for a fixed duration, a `Distribution` for a spread;
3. give the in-progress place a differential equation of arity 1 returning `-1` for it: `return { remaining_time: -1 };`;
4. guard the completing transition with a predicate: `return input.InProgress[0].remaining_time <= 0;`.

This needs `extensions.colors` and `extensions.dynamics`, and `extensions.stochasticity` for a `Distribution`. Durations are in simulation time units. The `useful-patterns` page that `petrinaut_read_guide` returns has the full example.

### After a code change

Validate every change that writes code or an expression. After the step that writes one — lambda, transition kernel, dynamics, visualizer, metric, constraint, or scenario code-mode initial state — call `petrinaut_get_diagnostics` once for the whole step, and send every repair it calls for in one further step before relying on the new code. Mutations validate only the schema, not the runtime contract. Saved scenario code and the metrics of an experiment are checked again, before its run starts, so a clean diagnostic does not prove them.

A `name` is what code reads, so it is an identifier of at most 32 characters, in the case of its kind. A place, transition, token type, differential equation, component, component instance, metric and scenario take PascalCase: a capital letter, then letters and digits (`TankLevel`, `Bay2`; never `Tank_Level` or `Last reading`). A parameter, a token type's element and a scenario parameter take snake_case (`arrival_rate`, `cut_out_level_m`). A change that carries any other name is refused. Text for a reader, with spaces and punctuation, goes in the optional `title`, which every one of these takes except an element and a scenario parameter; lists and charts show the title where there is one.

Lambdas/kernels read `input.PlaceName`, metrics and constraints read a place by its name, and scenario code-mode initial state keys are place names. A name is unique in its net, whatever the kind of the entity. Renaming a place, a parameter, a token attribute, a component instance, a scenario parameter or a metric through its `petrinaut_update_*` tool rewrites the code and the expressions that read it, in the same change: do not also rewrite them for the rename. Removing an entity to add it again under another name loses that, and the code keeps the former name.

## Finishing a change

- Keep executable code self-contained and readable.
- Title the net. After building or substantially extending a model, check the title from your latest read. If it is `Untitled` or an obvious placeholder, call `petrinaut_set_net_title` with a concise, descriptive title (sentence case, ideally under ~60 characters). Don't overwrite a USER-chosen title without being asked.
- Place visualizers are compact, single-glance SVGs sized for a place node, following the place visualizer rules under Code surfaces.

Auto-layout policy. Once you've finished adding or restructuring places and transitions, call `petrinaut_layout_auto` so the canvas isn't littered with overlapping nodes at the origin. It applies at once and repositions every node, and the USER can undo it in one step. If USER-arranged content existed beforehand, even if you only added a few nodes to it, ask in the conversation before laying it out, and leave the layout alone if they decline.
