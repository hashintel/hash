# Petrinaut Core

Headless Petrinaut APIs for SDCPN documents, mutations, simulation, playback,
language services, and supporting domain utilities.

This package has no React or UI dependencies, which is what lets it run
unchanged in Node and inside workers. The visual editor package,
`@hashintel/petrinaut`, builds on top of it.

## Compiler dependency

Applications using the `hir`, `compiled-model`, or `diagnostics` entry points must install the optional `@typescript/typescript6` peer dependency. The main entry does not load the compiler, and the browser language-service worker bundles the compiler with its standard-library declarations.

## Simulation from Node

`compilePetrinautModel`, from the `compiled-model` entry, compiles a net once.
Its `simulate` then runs the net with a simulator in the calling thread, with
no worker, and returns the state the run ends in and what the run says of each
constraint of the net:

```ts
import { compilePetrinautModel } from "@hashintel/petrinaut-core/compiled-model";
import { bakeryCounter } from "@hashintel/petrinaut-core/examples";

const model = compilePetrinautModel({
  sdcpn: bakeryCounter.petriNetDefinition,
});
const run = model.simulate({ maxTime: 60, seed: 1234 });

run.constraints.TenSold;
// {
//   status: "monitored",
//   verdict: { holds: true, margin: { lo: 41, hi: 41 }, at: 10.445502032330735 },
//   approximate: false,
// }
```

`simulator` names the simulator and its parameter values, and defaults to JS
adaptive at its default error bound. `initialMarking`, `parameterValues` and
`metrics` are the ones `run` takes. The same simulator, parameter values and
seed give the run the editor plays, so a verdict read here is the one the
editor shows.

## Handle Creation

Petrinaut reads and writes documents through `PetrinautDocHandle`. Use
`createJsonDocHandle()` for an in-memory handle with patch events,
extension sanitization, and optional undo/redo history:

```ts
import {
  createJsonDocHandle,
  generatePetrinautId,
} from "@hashintel/petrinaut-core";

const handle = createJsonDocHandle({
  id: generatePetrinautId(),
  initial: {
    places: [{ id: "p1", name: "P1", x: 0, y: 0 }],
    transitions: [],
  },
});
```

`initial` accepts `SDCPNInput`, a loose document shape for host integrations.
Plain-net defaults are filled in automatically: omitted arc weights become `1`,
input arc types become `"standard"`, extension arrays default to `[]`, and
disabled extension data is sanitized according to handle capabilities. Entity
ids that are not UUIDs, such as `p1` above, are converted with
`toPetrinautId`, which maps the same id to the same UUID every time.

When another application is the source of truth, implement `PetrinautDocHandle`
directly so editor edits can emit `source: "local"` and host/store updates can
emit `source: "remote"`. The full guide, including the invariants the editor
relies on, is in the architecture docs:
[Embedding in a host application](https://github.com/hashintel/hash/blob/main/libs/%40hashintel/petrinaut-core/src/handle/host-integration.mdx).
