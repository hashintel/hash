---
layer: core.document
role: Functions that read or rewrite a document and hold no state, for ids, names in code, arc endpoints, place dynamics, parameter values, selection, equality and hash
---

# Document helpers

Functions that read or normalise an SDCPN document and hold no state. The
types they work on are declared in [the document types](layer:core.types).
Editing a document is the job of [the actions](layer:core.actions), and
reading one from a file the job of [the file format](layer:core.file-format).
The id check uses the UUID test of [the token value model](layer:core.tokens).

## Interface

The folder has no entry file. Each file is one small library, and another
block imports the file that holds the function it needs. A caller starts from
one of these.

| Function                                                | File                         | What it answers                                                                   |
| ------------------------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------- |
| `toPetrinautId`, `canonicalizePetrinautIds`             | `petrinaut-id.ts`            | The Petrinaut id of any id, and a net with every id and reference converted       |
| `readCodeNames`, `followNameChanges`                    | `code-names.ts`              | The names code reads a document by, and its code rewritten after names change     |
| `rewriteCodeReferences`                                 | `rewrite-code-references.ts` | One piece of code with the names it reads the net by written as their new names   |
| `getArcEndpoint`                                        | `arc-endpoints.ts`           | Which place or component port an arc touches                                      |
| `generateArcId`                                         | `arc-id.ts`                  | The id the editor gives an arc, made from the ids of its two ends                 |
| `getRunningEquationIds`, `withoutDifferentialEquations` | `place-dynamics.ts`          | The differential equations a place runs, and a place without some of them         |
| `isSupportedArity`                                      | `equation-arity.ts`          | Whether one differential equation may couple that many tokens                     |
| `resolveNetParameterValues`                             | `parameter-values.ts`        | The value of each parameter for a run, from its default and the inputs of the run |
| `canonicalizeSelection`                                 | `selection.ts`               | The one order of a selection, without duplicates                                  |
| `GRID_SIZE`                                             | `grid-size.ts`               | The grid unit the node positions of the bundled examples are multiples of         |
| `isSDCPNEqual`                                          | `deep-equal.ts`              | Whether two documents are equal                                                   |
| `hashPetrinautDocument`                                 | `hash-petrinaut-document.ts` | A hash of a document, or of the part of it that a simulation reads                |

## Protocol: the id rule

A Petrinaut id is a lowercase UUID. `toPetrinautId` lowercases a UUID and maps
any other id to its UUIDv5 under one fixed namespace, so a legacy id names the
same item on every load. `canonicalizePetrinautIds` applies the rule to every
definition of a net and to every reference to it. The namespace never
changes: ids derived from it are stored in documents, URLs and host storage.

## Protocol: names in code

Code reads a place, a parameter, a token attribute and a scenario parameter by
`name`, and the port of an instance by `<instance>::<port>`. Every other
reference goes by `id`. A caller that changes names reads them first with
`readCodeNames`, makes its change, and hands the names back to
`followNameChanges`, which compares the two by id and rewrites the code that
read a former name. It changes the document it is given, in place and only
where a piece of code changes: an action runs it on the draft of its edit, so
the rename and the rewritten code are one change. The loaders of
[the file format](layer:core.file-format) call it after they settle the names
of an older document, and a paste calls it on the copied entities before they
reach the net. `nameChangeEffects` runs the same rewrite on a copy and returns
what it did, for a caller that says what a rename will change before it is
made. `followNameChangesInAdHocScenario` runs it on an ad-hoc scenario kept
outside the document, as the one a run is set up with is, and
`nameChangeEffects` counts the expressions of such a scenario when it is
handed one.

`followNameChanges` returns the code it left as written, each piece with its
`cause`. Code left for a shared name that one of the entities kept runs as
written and reads that entity, so no check of the net reports it: `resolves`
is true for such a piece alone.

`rewriteCodeReferences` works on the tokens of the code, with no parser: the
TypeScript compiler is not loaded where a document is opened. It follows
`input.<name>`, `state.places.<name>`, `parameters.<name>`,
`scenario.<name>`, the keys of a record and of a destructuring pattern, and
any other property read with a dot as a token attribute.

## Rules

| Rule                                                                                                                                            | Reason                                                                                                            | Held by                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| The same legacy id converts to the same id, and converting twice changes nothing.                                                               | A document is converted on every load, and a host stores the converted ids.                                       | `petrinaut-id.test.ts`, which pins two converted ids            |
| A selection has one order: by type, then by id in UTF-16 code units.                                                                            | The editor compares selections by position, and a server must order one as the browser does.                      | `selection.test.ts`                                             |
| `selection.ts` imports `arc-id.ts` and nothing else.                                                                                            | The package entry `./selection` promises a host an import with no dependency.                                     | No test: read the imports of `dist/selection.js` after a build  |
| The hash ignores the order of object keys, and the parts a caller excludes.                                                                     | Two saves of one net must hash alike, and a moved node must not look like a change to a simulation.               | `hash-petrinaut-document.test.ts`                               |
| Two documents are equal when one has a key set to `undefined` that the other lacks.                                                             | A JSON round trip drops such a key.                                                                               | `deep-equal.test.ts`                                            |
| A former name that named more than one entity is not followed into code, and the code that reads it is listed as left.                          | Code that reads a shared name does not say which entity it reads.                                                 | `code-names.test.ts`                                            |
| A token attribute is not followed into code that tokens of several types reach, where the name is not the same attribute in each.               | The code does not say which type a token is of.                                                                   | `code-names.test.ts`                                            |
| Code that cannot be read to its end is left whole.                                                                                              | Half a rewrite reads two names for one entity.                                                                    | `rewrite-code-references.test.ts`, `code-names.test.ts`         |
| Following names reads each piece of code a fixed number of times, and lists the names that took the place of a shared name once.                | A document is followed when it loads, where the number of its names must not multiply its pieces of code.         | `normalize-entity-names.test.ts`, on nets of thousands of names |
| The rewriter goes over the tokens of a piece of code a fixed number of times, and reads JSX elements 200 deep inside one another and no deeper. | Code is rewritten when a document loads, where neither its length nor its depth may decide whether the load ends. | `rewrite-code-references.test.ts`, on long code                 |

## Pitfalls

| Symptom                                                                    | Cause                                                                                                                                                                                                     | What avoids it                                                                                                                                             |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| This layer and [composition](layer:core.composition) depend on each other. | `getComponentPortEndpointComponent` in `arc-endpoints.ts` calls `resolveComponent` of composition to find the component behind a port. Composition reads ids, arc endpoints and place dynamics from here. | A function that needs a resolved component belongs in composition. Add no second import of composition here: the pair ends when this function moves there. |
