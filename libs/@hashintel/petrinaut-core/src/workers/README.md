---
layer: core.workers
role: The module entry points hosts instantiate as Web Workers
---

# Worker entry points

One file per worker a host can start. Each re-exports the factory that
creates the worker and the types of its messages, and holds no logic of its
own, so the runtimes stay testable on the main thread.

| Entry point           | Worker it creates                                | Protocol                                                                            |
| --------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `lsp.ts`              | The language server                              | [Language worker protocol](doc:core.lsp.worker/protocol)                            |
| `event-simulation.ts` | One run recorded as events, for Quick Simulation | [Event worker protocol and demand](doc:core.simulation.event-trace.worker/protocol) |
| `monte-carlo.ts`      | A shard of an experiment, reporting metrics only | [Monte Carlo worker protocol](doc:core.simulation.monte-carlo.worker/protocol)      |

The package publishes each file as an entry of its own,
`@hashintel/petrinaut-core/workers/<name>`. A host then loads only the workers
it starts: an editor with no experiment open never loads the Monte Carlo
runtime.

The language server also runs without a worker.
`@hashintel/petrinaut-core/language-server` exports it for the caller's
thread and for a worker the host starts, and it is an entry apart from
`workers/lsp` because it loads the TypeScript compiler.
[The language service of an instance](doc:core.instance/language-service)
says which one a host passes.

The optimizer's worker is not exported from this folder.
`createBrowserOptimization` of `@hashintel/petrinaut-core/browser-optimization`
creates it, as [The browser runtime](doc:core.optimization.browser/browser-runtime)
describes.
