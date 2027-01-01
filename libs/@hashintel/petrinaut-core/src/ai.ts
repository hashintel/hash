import { z } from "zod";

import { mutationActionInputSchemas } from "./actions/action-schemas";
import { aiCommandActionInputSchemas } from "./actions/command-schemas";
import { probabilisticSatellitesSDCPN } from "./examples";
import { petrinautExperimentRequestSchema } from "./experiments/host";
import { expressionLanguageReference } from "./expression/language-reference";

export {
  petrinautExperimentRequestSchema,
  petrinautExperimentResultSchema,
  type PetrinautExperimentRequest,
  type PetrinautExperimentProgress,
  type PetrinautExperimentResult,
  type PetrinautExperimentHost,
} from "./experiments/host";

export {
  arcEndpointSchema,
  colorSchema,
  componentInstanceSchema,
  differentialEquationSchema,
  metricSchema,
  netVisualizerSchema,
  parameterSchema,
  mutationActionInputSchemas,
  placeSchema,
  pruningUpdateActions,
  scenarioSchema,
  componentSchema,
  transitionSchema,
} from "./actions/action-schemas";
export type {
  MutationActionInput as PetrinautAiMutationToolInput,
  MutationActionName as PetrinautAiMutationToolName,
} from "./actions/action-schemas";
export { aiCommandActionInputSchemas } from "./actions/command-schemas";
export { expressionLanguageReference as petrinautExpressionLanguageReference } from "./expression/language-reference";
export type {
  AiCommandActionInput as PetrinautAiCommandToolInput,
  AiCommandActionName as PetrinautAiCommandToolName,
} from "./actions/command-schemas";

export type PetrinautAiTool<InputSchema extends z.ZodType> = {
  description: string;
  inputSchema: InputSchema;
};

export type PetrinautAiTools = {
  [Name in keyof typeof petrinautAiToolInputSchemas]: PetrinautAiTool<
    (typeof petrinautAiToolInputSchemas)[Name]
  >;
};

const getSchemaDescription = (schema: z.ZodType): string => {
  if (!schema.description) {
    throw new Error("Petrinaut AI tool schemas must have descriptions");
  }
  return schema.description;
};

function createToolBundle<const InputSchemas extends Record<string, z.ZodType>>(
  schemas: InputSchemas,
): {
  [Name in keyof InputSchemas]: PetrinautAiTool<InputSchemas[Name]>;
} {
  const tools = {} as {
    [Name in keyof InputSchemas]: PetrinautAiTool<InputSchemas[Name]>;
  };

  const setTool = <Name extends keyof InputSchemas>(
    name: Name,
    inputSchema: InputSchemas[Name],
  ) => {
    tools[name] = {
      description: getSchemaDescription(inputSchema),
      inputSchema,
    };
  };

  // `Object.keys` returns `string[]`: the keys of `schemas` are its tool names.
  for (const name of Object.keys(schemas) as (keyof InputSchemas)[]) {
    setTool(name, schemas[name]);
  }

  return tools;
}

export const getLatestNetDefinitionToolName = "getLatestNetDefinition";
export const getNetCompilationErrorsToolName = "getNetCompilationErrors";
export const setNetTitleToolName = "setNetTitle";
export const readPetrinautDocToolName = "readPetrinautDoc";
export const createExperimentToolName = "createExperiment";

/**
 * The id of the user message carrying diagnostics that the assistant appends
 * after client tool results; it is not a human request.
 */
export const petrinautDiagnosticsContextMessageId =
  "petrinaut-diagnostics-context";

export const petrinautDocNames = [
  "drawing-a-net",
  "petri-net-extensions",
  "net-visualizers",
  "tours",
  "useful-patterns",
  "composition",
  "simulation",
  "scenarios",
  "ad-hoc-scenarios",
  "experiments",
  "simulation-panels",
  "actual-mode",
  "preview",
  "ai-assistant",
  "visual-settings",
  "code-editor",
  "compilation-output",
  "examples",
] as const;

export type PetrinautDocName = (typeof petrinautDocNames)[number];

export const petrinautDocSummaries: Record<PetrinautDocName, string> = {
  "drawing-a-net":
    "Top bar (mode selector, menu, version history, active experiments), canvas, sidebars, adding nodes, arcs, selection, keyboard shortcuts, import/export, auto-layout.",
  "petri-net-extensions":
    "Token types, parameters, differential equations, visualizers of a place, transition kernels, distributions, firing rate vs predicate, inhibitor arcs, diagnostics.",
  "net-visualizers":
    "Pictures of a whole net or component: adding, opening and closing one, the `places` its code reads, components, limits and errors.",
  tours:
    "Tours that explain a net in steps on the canvas: where one starts, the card and its keys, what moves during a step, floating windows, and what the editor shows when a tour ends.",
  "useful-patterns":
    "Duration modelling (exponential / non-exponential), resource pools, mutual exclusion, source / sink transitions, competing/routing transitions, multi-token arcs.",
  composition:
    "Components and instances, marking ports and their direction (input, output, both), fusing a place with instance ports by dragging, what fused places must agree on, interfaces (port-only components) and the components that implement them, choosing an implementation per document or per instance, fusion, port and interface checks in Diagnostics, moving or detaching a fusion by dragging an end of its link, components from the libraries an embedding application offers, the Components panel, imports, what shows while a library resolves or when one fails, exporting with imports inlined, an editor set up to compose those components only.",
  simulation:
    "Simulating the open net: initial state, simulation settings (scenario picker, parameters, mode, simulator and its parameters), the class of a net (timed or untimed, its colouring, stochastic or deterministic), Quick Simulation of one run, Stochastic mode across many runs, deadlock, playback controls, timeline, locked editing.",
  scenarios:
    "Named simulation configurations authored through the scenario form: Variables exposed as scenario parameters, parameter overrides, per-place initial state blocks, running and switching scenarios, the expression language, scenarios stored per place or as code by files, the AI or earlier versions.",
  "ad-hoc-scenarios":
    "Inline initial state + parameters without saving a scenario: the shared form (scenario.<name> variables, fixed/dynamic/swept-count rows chosen from the row gutter's menu, shared columns, phantom row, place totals, live type checking), its three surfaces (quick simulation, experiments, scenario creation and editing with Scenario Parameter toggles), Sweep interval selections with generated adhoc_* parameter names, saved scenarios shown in run mode.",
  experiments:
    "Monte Carlo batches: configuration (runs, seed, simulator and its parameters, max time, scenario), parameter sweeps, constraints (parameter and state, pass threshold), metric objectives (metric, direction, steps), optional optimizer startup at creation or later from Parameters, Stop and restart, one study per experiment, lifecycle/statuses, cancel/remove, progress and Details, metric charts, floating windows for an experiment or one metric chart, the Constraints and Sensitivity analysis cards, the steps table, Objective by step, compute backend, active-experiments popover.",
  "simulation-panels":
    "Experiment and scenario panels, fullscreen controls, state preservation, docked and floating AI layout, links and browser history, session limits for experiments.",
  "actual-mode":
    "Actual mode: host-provided live execution view, read-only net, timeline scrubbing, Events tab with recording and net exports.",
  preview:
    "Compact read-only PetrinautPreview for host-controlled embeds: shared SDCPN canvas, pan/zoom/fit/minimap, selection and responsive inspector, root/component navigation, URL-state ownership, omitted editing and management UI, and host-owned iframe security.",
  "ai-assistant":
    "In-app AI assistant: opening the panel, one text and Voice mode transcript/composer, waveform start, inline Voice state and provenance, typed handoff, consent/recovery, prompt chips, tool cards, read-only/simulate-mode rules, host configuration.",
  "code-editor":
    "Code editing in the Properties Panel: expand a section to fill the panel, return to the item’s other properties, direct function navigation, automatic edits and read-only behavior.",
  "visual-settings":
    "General, Viewport, Plugins and Labs preferences: animations, minimap, snap-to-grid, compact nodes, partial selection, switching plugins on or off, plugin settings, net components, and compilation output.",
  "compilation-output":
    "The Compilation bottom-panel tab: enabling it, the GPU verdict line, structural blockers, shader emission failures, per-item GPU/CPU/untested/no-HIR/unused status, and HIR node counts.",
  examples:
    "Walkthroughs of the built-in examples and the scenarios/metrics each ships with: SIR, Vaccination Campaign, Supply Chain with Disruption, Supply Chain Profit, Deployment Pipeline, Production with Machine Failure, Probabilistic Satellite Launcher, Café Queue, Drone Patrol, and the untimed Bicycle Assembly and Wheel Truing.",
};

const getLatestNetDefinitionToolInputSchema = z
  .strictObject({})
  .describe(
    "Get the current Petrinaut net state. Returns `{ title, definition, extensions, imports }` where `title` is the user-visible net title, `definition` is the complete SDCPN net definition, `extensions` lists the currently enabled Petrinaut extension capabilities, and `imports` lists the libraries the net imports and those the application offers: each with its `status` (`resolving`, `resolved` or `failed` with a `message`) and, once resolved, its `name` and `components`. A component gives its `id`, whether it is an `interface`, its `ports` and its `parameters`. Place an instance of one with `addComponentInstance` and `component: { from: <library id>, id: <component id> }`; name its ports by their `id` as `portPlaceId`, and key `parameterValues` by its parameters' `id`s.",
  );

const getNetCompilationErrorsToolInputSchema = z
  .strictObject({})
  .describe(
    "Validate the current Petrinaut net snapshot and return its diagnostics: the TypeScript and HIR diagnostics of its code, and what does not check in the expression of a metric or a constraint. Saved scenario compilation is checked separately when creating an experiment.",
  );

export const setNetTitleToolInputSchema = z
  .strictObject({
    title: z.string().min(1).max(120).meta({
      description:
        "Short human-readable title for the net (sentence case, no quotes, ideally under ~60 characters).",
    }),
  })
  .describe(
    "Set the human-readable title shown for the current Petrinaut net.",
  );

export const readPetrinautDocToolInputSchema = z
  .strictObject({
    doc: z.enum(petrinautDocNames).meta({
      description:
        "Which Petrinaut user-guide page to read. Pick the one whose summary best matches the user's question or what you need to verify before acting.",
    }),
  })
  .describe(
    "Read one page of the Petrinaut user guide. Use this when the user asks how a UI workflow works (panels, simulation controls, settings, examples), or when you need to confirm a UI detail before instructing them.",
  );

export const petrinautAiToolInputSchemas = {
  ...mutationActionInputSchemas,
  ...aiCommandActionInputSchemas,
  [getLatestNetDefinitionToolName]: getLatestNetDefinitionToolInputSchema,
  [getNetCompilationErrorsToolName]: getNetCompilationErrorsToolInputSchema,
  [setNetTitleToolName]: setNetTitleToolInputSchema,
  [readPetrinautDocToolName]: readPetrinautDocToolInputSchema,
  [createExperimentToolName]: petrinautExperimentRequestSchema,
};

export const petrinautAiMutationTools = createToolBundle(
  mutationActionInputSchemas,
);

export const petrinautAiCommandTools = createToolBundle(
  aiCommandActionInputSchemas,
);

export const petrinautAiTools = {
  ...petrinautAiMutationTools,
  ...petrinautAiCommandTools,
  [getLatestNetDefinitionToolName]: {
    description: getSchemaDescription(getLatestNetDefinitionToolInputSchema),
    inputSchema: getLatestNetDefinitionToolInputSchema,
  },
  [getNetCompilationErrorsToolName]: {
    description: getSchemaDescription(getNetCompilationErrorsToolInputSchema),
    inputSchema: getNetCompilationErrorsToolInputSchema,
  },
  [setNetTitleToolName]: {
    description: getSchemaDescription(setNetTitleToolInputSchema),
    inputSchema: setNetTitleToolInputSchema,
  },
  [readPetrinautDocToolName]: {
    description: getSchemaDescription(readPetrinautDocToolInputSchema),
    inputSchema: readPetrinautDocToolInputSchema,
  },
  [createExperimentToolName]: {
    description: getSchemaDescription(petrinautExperimentRequestSchema),
    inputSchema: petrinautExperimentRequestSchema,
  },
} satisfies PetrinautAiTools;

export type PetrinautAiToolName = keyof typeof petrinautAiTools;

export type PetrinautAiToolInput<Name extends PetrinautAiToolName> = z.input<
  (typeof petrinautAiTools)[Name]["inputSchema"]
>;

const petrinautDocIndex = petrinautDocNames
  .map((name) => `- \`${name}\` — ${petrinautDocSummaries[name]}`)
  .join("\n");

const petrinautAiCapabilityIntroduction = `Use the provided tools to directly modify the current net. The tools use Petrinaut's raw mutation interfaces, so include stable IDs, full entity objects where required, and canvas positions for places and transitions.
You can check the current net state at any point using the ${getLatestNetDefinitionToolName} tool, which returns \`{ title, definition, extensions, imports }\` — the user-visible net title, the complete SDCPN, the active extension capabilities for this document, and the libraries it imports or is offered, with their components. Use it before making changes that depend on existing places, transitions, arcs, scenarios, metrics, parameters, or types; consult \`extensions\` before authoring extension-specific content; and consult the \`title\` when deciding whether the net could use a more descriptive name.
You can check current TypeScript compilation diagnostics at any point using the ${getNetCompilationErrorsToolName} tool.
You can rename the net at any point using the ${setNetTitleToolName} tool.
You can read pages of the Petrinaut user guide at any point using the ${readPetrinautDocToolName} tool. Reach for it when the user asks how a UI workflow works (panels, simulation controls, visual settings, the built-in examples), or when you need to confirm a UI detail before instructing them. The available pages and what they cover:

${petrinautDocIndex}`;

const petrinautAiConstructionGuidance = `When creating or revising a net:
- Prefer small, meaningful mutations rather than replacing unrelated content.
- Check the active \`extensions\` from ${getLatestNetDefinitionToolName} before using optional SDCPN features. If an extension is disabled, do not create or rely on its data.
- Use coloured-token types when tokens need attributes and \`extensions.colors\` is true.
- Use parameters for values the user may want to tune when \`extensions.parameters\` is true.
- When adding scenarios, prefer scenario parameters for key assumptions the user may want to modify between runs. Reference them as \`scenario.<name>\` in parameter overrides and initial-state expressions.
- Use stochastic transition lambdas for rate-based firing when \`extensions.stochasticity\` is true.
- Use predicate transition lambdas for boolean firing conditions when \`extensions.stochasticity\` is true, or when \`extensions.colors\` is true and the transition has at least one standard or read input arc from a coloured place.
- Leave transition lambda code empty when neither stochasticity nor coloured standard/read inputs are available; the runtime treats the transition as always enabled once its arc weights are satisfied.
- Use transition kernels to transform or generate coloured output tokens. Use stochastic distributions in kernel outputs only when \`extensions.stochasticity\` is true. Leave kernel code empty when the transition has no coloured output places.
- Use differential equations only when \`extensions.colors\` and \`extensions.dynamics\` are both true, and only for places whose coloured tokens have continuous dynamics.
- Suggest place visualisations. Once the structure is agreed, proactively propose 1–2 vivid, domain-specific \`visualizerCode\` ideas (e.g. a queue as a stacked bar, satellites as orbit dots, infected population as a heat-dot grid, machines as a row of state-coloured rectangles, inventory as a shelf of boxes) and offer to add them. Default to compact, single-glance SVGs sized for a place node, following the visualizer rules in the code-surface cheatsheet below.
- Keep executable code self-contained and readable.
- Name every object in the form of its kind. A \`name\` is what code reads, at most 32 characters: PascalCase (\`ServeCustomer\`, \`Stage1\`) for places, transitions, component instances, token types, differential equations, components, metrics, constraints and scenarios, and snake_case (\`arrival_rate\`) for parameters, token attributes and scenario parameters. Put wording for readers, with spaces and punctuation, in the optional \`title\`, and omit \`title\` when the name says enough.
- Title the net. After building or substantially extending a model, check the title returned by \`${getLatestNetDefinitionToolName}\`. If it is \`Untitled\` or an obvious placeholder, call \`${setNetTitleToolName}\` with a concise, descriptive title (sentence case, ideally under ~60 characters). Don't overwrite a user-chosen title without being asked.

Validate every change that writes code or an expression. After any tool call that writes one — lambda, transition kernel, dynamics, visualizer, metric, constraint, or scenario code-mode initial state — call ${getNetCompilationErrorsToolName} before continuing and fix any reported diagnostics before relying on the new code. Do not assume a code edit is correct just because the tool call succeeded; mutations only validate the schema, not the runtime contract.

Place names are part of the code surface: lambdas/kernels read \`input.PlaceName\`, metrics and constraints read a place by its name, and scenario code-mode initial state keys are place names. Renaming a place, a parameter, a token attribute, a component instance, a scenario parameter or a metric through its \`update*\` tool rewrites the code and the expressions that read it, in the same change: do not also rewrite that code for the rename. Removing an entity to add it again under another name loses that, and the code keeps the former name.

Code-surface cheatsheet (exact shapes expected by the runtime). Lambda, kernel, and dynamics code is a plain function body ending in \`return\` — no module, no \`export default\`, no wrapper — with the input object and \`parameters\` available ambiently. (The legacy \`export default Lambda((input, parameters) => …)\` / \`TransitionKernel(…)\` / \`Dynamics(…)\` module form still runs but is deprecated: remove the export, wrapper and callback declaration, keep its body, and add return for an expression callback. Preserve renamed or destructured arguments as local bindings. Deprecation hints do not block simulation; write new code as a bare body.)
- Transition lambda (\`transition.lambdaCode\`): function body returning the firing condition; \`input\` and \`parameters\` are ambient. Available when stochasticity is enabled OR when colours are enabled and the transition has at least one standard or read input arc from a coloured place. \`input.PlaceName\` is a tuple sized to the input arc weight for coloured standard and read input arcs; token attributes are typed by the colour element: real/integer → number, boolean → boolean, uuid → bigint, string → string (plain JS strings everywhere, compared by value). Read arcs expose tokens in \`input\` but do not consume them when the transition fires. Inhibitor arcs and uncoloured input places are NOT in \`input\`. Predicate → return a boolean; stochastic → return a non-negative rate in firings per simulation second (0 disables, Infinity always fires). Must be deterministic. If unavailable or empty, the runtime uses true for predicate-style transitions and Infinity for stochastic-style transitions. Example: \`return input.Queue[0].priority > parameters.threshold;\`.
- Transition kernel (\`transition.transitionKernelCode\`): function body returning \`{ OutputPlaceName: [token, …] }\` sized to the output arc weight; \`input\` and \`parameters\` are ambient. Available only for transitions with coloured output places. Include only coloured output places; uncoloured output places are auto-populated. Output values must match element types: real/integer use numbers, boolean uses booleans, string uses plain strings (REQUIRED in the token type; a missing/undefined value becomes the empty string \`""\`, and non-string values are stringified via \`String(value)\`). uuid attributes are OPTIONAL in output tokens: omit them to auto-generate a fresh UUID deterministically from the seeded simulation RNG, use \`Uuid.generate()\` for an explicit fresh UUID, \`Uuid.from(value)\` to derive one from a number or arbitrary string, use a UUID string directly, or forward an input token's uuid bigint unchanged. Plain non-UUID values must be wrapped in \`Uuid.from(...)\`; supplying them directly is a type error. When stochasticity is enabled, real attributes may use \`Distribution.Gaussian(mean, sd)\` / \`Distribution.Uniform(min, max)\` / \`Distribution.Lognormal(mu, sigma)\` (never integer/boolean/uuid/string attributes), and chained \`.map(fn)\` on the same distribution shares one draw. When stochasticity is disabled, kernel outputs must use plain values only. Leave empty when no coloured outputs exist. Example: \`return { Processed: [{ id: input.Queue[0].id, done: true }] };\`.
- Differential equation (\`differentialEquation.code\`, with \`differentialEquation.arity\`): function body returning derivatives; the input and \`parameters\` are ambient. With arity 1, the usual case, the input is \`token\`, ONE token of THIS place, and \`tokens\` is not defined; with arity 2 and above it is \`tokens\`, a tuple of exactly \`arity\` tokens of THIS place (\`const [a, b] = tokens;\`). The body runs once per combination of that many tokens and returns one record of real-valued derivatives (i.e. dx/dt, not the new value) for arity 1, or an array of \`arity\` records, one per token in order, above that. Integer, boolean, uuid, and string elements are discrete and remain unchanged by dynamics (they can be read but never written). A place lists the equations it composes in \`place.dynamics\` (\`[{ differentialEquationId }]\`, derivatives summed) and runs them while \`place.dynamicsEnabled\`; every listed equation's \`colorId\` MUST match the place's \`colorId\`. Example (arity 1): \`return { level: -token.level * parameters.decay_rate };\`.
- Place visualizer (\`place.visualizerCode\`): a JavaScript function body returning one \`<Visualizer.Svg backgroundColor="#eff6ff">…</Visualizer.Svg>\`; \`tokens\`, \`parameters\`, \`width\`, and \`height\` are already in scope. Dimensions are the drawable window size in screen pixels, independent of Canvas zoom. A place with no type has tokens with no values: draw from \`tokens.length\`, or one mark per token with \`tokens.map((_, index) => …)\`. No function wrapper or export is needed. Set \`backgroundColor="#eff6ff"\` for a full-window background; Petrinaut controls the SVG size and window corners, so omit width, height and borderRadius on the root. Root properties are backgroundColor, origin ("top-left" or "center"), optional viewBox (mutually exclusive with origin), and navigation ("none" or "pan-zoom"). Use ambient dimensions for responsive charts; use viewBox for fixed proportional drawings. Only SVG drawing elements and fragments are allowed inside Visualizer.Svg; nested Visualizer.Svg is forbidden. Legacy export default Visualization(...) wrappers and native <svg> elements still render but carry @deprecated editor hints. Migrate to a bare body and Visualizer.Svg: move style.backgroundColor to backgroundColor, retain a needed viewBox, remove root layout styles and dimensions, and move inherited paint/text attributes to a child <g>. For nested legacy SVG, preserve coordinates and clipping with groups, transforms and clip paths. Visualizer.Svg itself is not deprecated. These compatibility forms are scheduled for removal; do not generate them in new code. Imports, hooks and event handlers are not supported.
- Metric: NOT a code surface. A metric is written in the expression language, as \`expression\` on \`addMetric\` and \`updateMetric\` (see below). A lambda and a kernel of the root net read a metric as \`metrics.<Name>\`, and a differential equation does not.
- Scenario per_place initial state: \`content\` keys are place IDs; uncoloured values are expressions with \`parameters\` and \`scenario\` in scope; coloured values are row arrays in colour element order using numbers and booleans; string columns take literal text; uuid columns accept UUID strings (any other text converts deterministically to a UUID via UUIDv5).
- Scenario code-mode initial state: function body returning \`{ PlaceName: tokens }\` keyed by NAME (asymmetric with per_place IDs); unknown names are silently dropped.
- Parameter access in any code surface: use \`parameters.<name>\` where \`<name>\` is the parameter's snake_case \`name\` (e.g. \`parameters.crash_threshold\`, never \`parameters.crashThreshold\`).

Expression language (metrics and constraints). ${expressionLanguageReference}
Reading a metric back: in the net definition a metric holds its text in \`expression\`. Change it by passing \`expression\` to \`updateMetric\`. A metric that holds \`code\` and no \`expression\` is TypeScript from an older model: it runs, expressions read it by its name, and the editor does not let the user edit it. Leave it as it is unless the user asks to change it, and then pass \`expression\` to \`updateMetric\`, which replaces the TypeScript. No tool writes \`code\` for a metric: where the expression language cannot say what the user asks for, say so.

Auto-layout policy. Once you've finished adding or restructuring places and transitions, call \`applyAutoLayout\` so the canvas isn't littered with overlapping nodes at the origin. Pass \`askUserFirst: false\` ONLY when the net was empty at the start of the conversation and you built it from scratch. If user-arranged content existed beforehand — even if you only added a few nodes to it — pass \`askUserFirst: true\` and the user will be shown a Yes/No prompt. If they decline, leave the layout alone and continue without retrying unless they ask.`;

const petrinautAiCapabilityExample = `Here is a compact example Petrinaut document demonstrating coloured tokens, stochastic and predicate transitions, transition kernels with distributions, continuous dynamics, parameters, visualizer code, and scenarios:

\`\`\`json
${JSON.stringify(probabilisticSatellitesSDCPN, null, 2)}
\`\`\``;

/**
 * What an assistant needs to know to build nets with Petrinaut's tools, in
 * three parts, for prompts that put their own instructions between them.
 */
export const petrinautAiCapabilitySections = {
  /** The tools, the net state they return, and the user guide pages. */
  introduction: petrinautAiCapabilityIntroduction,
  /** How to build and revise a net, and the code surfaces' exact shapes. */
  construction: petrinautAiConstructionGuidance,
  /** A compact example document using most features. */
  example: petrinautAiCapabilityExample,
} as const;
