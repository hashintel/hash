---
layer: core.hir
role: Lowers user-authored TypeScript to a source-spanned IR, then typechecks, lints, and emits or interprets it
---

# Petrinaut HIR

The HIR is Petrinaut's source-spanned intermediate representation for
user-authored simulation code. HIR nodes do not carry inferred types inline;
`typecheck.ts` infers a separate `HirType` side table keyed by node id. The
pipeline is the only runtime path for dynamics, transition lambdas,
transition kernels, Monte-Carlo expression metrics and scenario code.

```text
TypeScript user code
  -> lower-typescript.ts
  -> hir.ts
  -> typecheck.ts / analyze.ts / lint.ts
  -> emit-buffer-js.ts
  -> HirArtifacts version 4
  -> instantiate.ts
  -> packed simulation buffers
```

`emit-js.ts` is retained as an object-convention reference/test emitter. The
simulator does not fall back to it; unsupported HIR shapes are compile errors.

## Interface

The folder has no entry file. Two package entries beside it are its interface,
and they differ in whether the importer loads the TypeScript compiler.

| Entry                                                      | Loads the compiler | Imported by                                                                                  |
| ---------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------- |
| `src/hir.ts`, published as `@hashintel/petrinaut-core/hir` | Yes                | The LSP worker, which bundles the compiler, and Node tooling, which loads it as a dependency |
| `src/hir-runtime.ts`, published as `…/hir-runtime`         | No                 | The simulation runtimes, the experiment backends and the WebGPU backend                      |

`lower-typescript.ts` and `user-code-form.ts` import the compiler.
`compile.ts`, `classify-net.ts`, `link-metrics.ts`, `lint.ts`, `print.ts` and
`scenario.ts` reach it through `lower-typescript.ts`. Code that ships in the
main entry, a simulation worker or the WebGPU entry imports none of these
files at run time: it takes a type from them with `import type`, and
everything else from `hir-runtime.ts` or from a compiler-free file of this
folder by its path. `scripts/check-browser-safe-entries.mjs` holds this after
a build: it fails when the built `index`, `webgpu` or `hir-runtime` entry
reaches the compiler.

No file gathers the imports that other blocks of Core make by path:

| Importer                                             | Files it imports                                                                                                                                                                                                        |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The constraints, the view HIR and the scenarios      | `hir.ts`, `hir-schema.ts`, `surface-context.ts`, `lower-typescript.ts`, `link-metrics.ts`, `typecheck.ts`, `interpret.ts`, `instantiate.ts`, `emit-buffer-js.ts`, `metric-shape.ts`, `user-code-form.ts`, `scenario.ts` |
| The language service, with its client and its worker | `compile.ts`, `classify-net.ts`, `metric-shape.ts`, `surface-context.ts`                                                                                                                                                |
| The WebGPU backend and the solver of the steppers    | `hir.ts`, `surface-context.ts`, `typecheck.ts`                                                                                                                                                                          |
| The frames                                           | `instantiate.ts`                                                                                                                                                                                                        |

## Why HIR exists

TypeScript is a good authoring surface, but the simulator needs a smaller
representation that can be checked, analyzed and emitted without carrying the
TypeScript compiler into workers.

The HIR gives Petrinaut:

- exact source ranges for diagnostics;
- schema-aware checks for parameters, places, token attributes and outputs;
- dependency and stochastic-distribution analysis;
- deterministic seeded RNG semantics for distributions and UUID generation;
- direct packed-buffer reads/writes instead of per-token object conversion.

## Source subset

The accepted subset is small: `const` bindings, destructuring,
guard-style returns, ternaries, arithmetic/comparison/logic, `Math.*`,
parameter reads, token reads, `.length`, `.map`, metric `.reduce`/`.concat`,
record/array literals, string/UUID helpers, distributions and constants.

The `visualizer` surface covers the expressions inside a place visualizer,
whose elements lower to the view HIR (`../view-hir`). It adds template
literals and string `+`, `.slice`, `.filter` and `.toFixed`, `null`, and
JavaScript's value semantics for `&&`, `||`, conditions and out-of-range
indexes; nothing else, and no other surface sees them.

Metric, lambda and kernel code also read the model's metrics: `metrics.<name>`,
`metrics["<name>"]` and `const { <name> } = metrics` lower to a `metricRef`
node. A differential equation reads none, and neither does a transition of a
component: the checks refuse both.

Rejected code cannot run: loops, mutation, arbitrary helper calls, spread,
computed object keys, dynamic transition-token indexes and structurally dynamic
transition outputs.

## Compilation coverage

| User-code surface                                     | Compiled through HIR | Compilation and execution path                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Differential equations (dynamics)                     | Yes                  | Compiled in the LSP worker; buffer program runs in simulation workers. An equation compiles to nested loops over every combination of `arity` tokens, summing each combination's records into the tokens' derivatives.                                                                                   |
| Transition firing rates and predicates (lambdas)      | Yes                  | Compiled in the LSP worker; buffer program runs during transition enablement checks.                                                                                                                                                                                                                     |
| Transition kernels                                    | Yes                  | Compiled in the LSP worker; buffer program writes kernel staging bytes and defers seeded operations through the engine sink.                                                                                                                                                                             |
| Timeline and Monte-Carlo expression metrics           | Yes                  | Compiled in the LSP worker; buffer program reads packed frame views in the timeline or Monte-Carlo worker.                                                                                                                                                                                               |
| Scenario initial-state code and per-place expressions | Yes                  | Lowered by `hir/scenario.ts` (LSP worker in the browser, inline in Node); type-checked and evaluated by the interpreter (`interpret.ts`) in `compile-scenario.ts`, with no `new Function`.                                                                                                               |
| Place visualizers                                     | Yes                  | Lowered to the view HIR (`../view-hir`) in the LSP worker (`sdcpn/lowerVisualizer`), with every expression lowered, typed and interpreted by this pipeline under the `visualizer` surface; the editor interprets the view and turns the element values into React elements. No Babel, no `new Function`. |

There is no runtime fallback from an HIR surface to the non-HIR compilers. Code
outside the supported HIR subset is a blocking diagnostic.

## Main modules

| Module                | Role                                                                      |
| --------------------- | ------------------------------------------------------------------------- |
| `hir.ts`              | JSON-friendly expression tree, node ids, spans and the `HirType` algebra. |
| `lower-typescript.ts` | Lowers the accepted TypeScript subset to HIR.                             |
| `surface-context.ts`  | Builds model-derived facts for each surface.                              |
| `typecheck.ts`        | Infers node types and checks HIR against the surface context.             |
| `analyze.ts`          | Computes dependencies, distribution DAGs and binding usage.               |
| `link-metrics.ts`     | Binds the metrics a function reads at the top of its body.                |
| `lint.ts`             | Converts semantic checks into editor diagnostics.                         |
| `emit-buffer-js.ts`   | Emits packed-buffer JavaScript programs.                                  |
| `instantiate.ts`      | Instantiates artifacts without importing `typescript`.                    |
| `compile.ts`          | Batch-compiles a root net and components to `HirArtifacts`.               |

## Runtime artifacts

`compileHirArtifacts(sdcpn, extensions)` returns:

```ts
{
  version: 4,
  fingerprint: string,
  dynamics: Record<string, { source: string; arity: number }>,
  lambdas: Record<string, { source: string; inputSlotCount: number }>,
  kernels: Record<string, {
    source: string;
    inputSlotCount: number;
    outputByteCount: number;
  }>,
  metrics: Record<string, { source: string; placeNames: string[] }>,
  constraints: Record<string,
    | { compiled: true; atoms: HirConstraintAtomArtifact[]; formula: ConstraintNode }
    | { compiled: false; reason: string }
  >,
}
```

A constraint is written in the expression language, so `compile.ts` reads it
through `analyzeExpression` of [`../expression/`](layer:core.expression). Each
comparison becomes an atom: the metric program that gives its margin, with
whether the comparison holds where its two sides are equal. A parameter that
is true or false is an atom too. A constraint that does not check or does not
compile is no entry of `failures`. Its artifact carries the reason, and the
net runs.

A metric written as an expression is read the same way. It stores its text
and no code. `compile.ts` takes the body the text lowers to against the net
it is given, from `metricBodiesOf` of the expression layer, and compiles it.
Where the text does not check there is no body: the metric gets no artifact
and an entry of `failures` with what the text does not check for, as a metric
written in TypeScript that does not compile has.

With `includeHir`, every artifact also carries the lowered `hir` tree it was
emitted from, so the WebGPU backend can generate a shader without lowering the
net in the browser. Metric artifacts carry it too, for the same consumer, and
so does each comparison of a constraint.

The engine validates the artifact version and compilation-input fingerprint
before running, then checks per-program metadata. Missing or stale artifacts
produce errors instead of falling back to runtime compilation.

## Metrics read by name

A `metricRef` never reaches a backend. `linkMetricReads` in `link-metrics.ts`
replaces each by a read of a local, and binds every metric the function reads,
straight or through another metric, once at the top of its body, each after
the ones it reads:

```text
let metricValue0 = <body of Total>
    metricValue1 = <body of Share, reading metricValue0>
in <the function's own body, reading metricValue1>
```

- **A metric that reads itself is an error**, straight or through others, at
  each read that starts the chain. So is a read of a metric that does not
  compile. `compile.ts` and `lint.ts` both link, so the editor and the
  simulator agree. `lowerConstraint` links a state constraint too: the
  function it stores holds the bodies of the metrics the condition reads, and
  the indicator compiled from it needs no metric of the net it runs on.
- **A metric body reads the net through `state`**, so a lambda or a kernel that
  reads a metric reads the whole frame. Its program takes the frame's
  `placeCounts` and `placeOffsets` after `inputCounts`, and its artifact lists
  the `placeNames` the engine binds to frame place indices when it builds the
  simulation. A program that reads no metric ignores both arguments.
- **A lambda or a kernel may name its own input `state`.** In the linked
  function that parameter is called `state_`, with one more `_` while the code
  holds that name, so the bodies bound above the code read the frame and the
  code reads its input.
- **A metric bound into code is its expression.** The check for a finite
  number is where a run reports a metric. Code that reads a metric whose value
  is `Infinity` computes with it, as code that writes `1 / 0` itself does.
- **Every metric a function reads is computed before its code runs**, also one
  read behind `&&`, `||` or `?:`. A metric that has no value in some state, as
  one that reads the first token of a place that may be empty, throws there
  whatever the code around the read says. The guard belongs in the metric.
- **A metric that draws no random number is the same for every combination of
  tokens.** The analysis that marks a lambda as reading no input tokens runs
  on the code as written, so a lambda that reads only metrics and parameters
  is evaluated once per transition. A metric that calls `Math.random()` is
  drawn again for each combination a lambda is evaluated for, as the same call
  written in the lambda is.
- **The WebGPU shader has no frame-wide read in a transition.** A lambda or a
  kernel that reads a metric fails shader generation, and the net runs on the
  CPU.

## ABI

The emitted programs use shared views over packed token bytes:

- `f64`, `u64`, `u8` token-region views;
- `placeBases` and `indices` for transition input selections;
- output staging bytes for kernels;
- `placeCounts` and `placeOffsets` for metrics, and for the lambdas and
  kernels that read one;
- a per-run string pool;
- engine-handled sinks for distributions and UUIDs.

The precise runtime contract is in [HIR buffer ABI](doc:core.hir/buffer-abi).

## Tests

The HIR test suite covers:

- every shipped example model compiling through the HIR;
- stable artifact metadata and representative emitted sources;
- buffer lambdas/kernels/dynamics/metrics against hand-packed buffers;
- stale artifact rejection;
- deterministic end-to-end simulation behavior.

## Related notes

- [HIR buffer ABI](doc:core.hir/buffer-abi): packed-buffer runtime contract.
- [Compiling user code](doc:core.hir/user-code): the pipeline from authored
  code to buffer programs and interpreted HIR.
