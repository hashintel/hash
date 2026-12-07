---
layer: core.document
role: Pure functions that read a document and hold no state, for ids, arc endpoints, place dynamics, parameter values, selection, equality and hash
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

| Function                                                   | File                         | What it answers                                                                   |
| ---------------------------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------- |
| `toPetrinautId`                                            | `petrinaut-id.ts`            | The Petrinaut id of any id: what the id of a document is converted with           |
| `renameEntityId`, `entityIdsInScope`                       | `entity-ids.ts`              | A document with an entity under another id, and the ids an entity may not take    |
| `getArcEndpoint`                                           | `arc-endpoints.ts`           | Which place or component port an arc touches                                      |
| `generateArcId`                                            | `arc-id.ts`                  | The id the editor gives an arc, made from the ids of its two ends                 |
| `getRunningEquationIds`, `removeDifferentialEquationTerms` | `place-dynamics.ts`          | The differential equations a place runs, and removing some of them from a place   |
| `isSupportedArity`                                         | `equation-arity.ts`          | Whether one differential equation may couple that many tokens                     |
| `resolveNetParameterValues`                                | `parameter-values.ts`        | The value of each parameter for a run, from its default and the inputs of the run |
| `canonicalizeSelection`                                    | `selection.ts`               | The one order of a selection, without duplicates                                  |
| `GRID_SIZE`                                                | `grid-size.ts`               | The grid unit the node positions of the bundled examples are multiples of         |
| `isSDCPNEqual`                                             | `deep-equal.ts`              | Whether two documents are equal                                                   |
| `hashPetrinautDocument`                                    | `hash-petrinaut-document.ts` | A hash of a document, or of the part of it that a simulation reads                |

## Protocol: the two kinds of id

The id of a document is a Petrinaut id, a lowercase UUID, and so is the id of
what is not part of a net: a session, an experiment, a run. `toPetrinautId`
lowercases a UUID and maps any other id to its UUIDv5 under one fixed
namespace, so the same key names the same document every time. The namespace
never changes: ids derived from it are stored in URLs and host storage, and in
the documents saved before the ids of entities were readable.

The entities of a net have readable ids, in the case of their kind and unique
within their net. [The validation rules](layer:core.validation) say what an
id of each kind is. An id changes in `entity-ids.ts` alone. `renameEntityId`
returns the document with one entity under its new id and with every arc,
reference and piece of code that named it rewritten, and counts what it
rewrote and what it could not. `takenEntityIds` gives the ids of the
namespace the entities of one net share, and `entityIdsInScope` the ids
beside one entity, whatever its kind: those of its net, of its token type,
of its scenario or of the document's components.

## Rules

| Rule                                                                                | Reason                                                                                              | Held by                                                        |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| The same key converts to the same id, and converting twice changes nothing.         | A host stores the converted id of its document, and finds the document by it.                       | `petrinaut-id.test.ts`, which pins two converted ids           |
| A rename leaves nothing that names the old id, or says which code it left.          | Code reads an entity by its id, so a reference left behind breaks the net.                          | `entity-ids.test.ts`                                           |
| A selection has one order: by type, then by id in UTF-16 code units.                | The editor compares selections by position, and a server must order one as the browser does.        | `selection.test.ts`                                            |
| `selection.ts` imports `arc-id.ts` and nothing else.                                | The package entry `./selection` promises a host an import with no dependency.                       | No test: read the imports of `dist/selection.js` after a build |
| The hash ignores the order of object keys, and the parts a caller excludes.         | Two saves of one net must hash alike, and a moved node must not look like a change to a simulation. | `hash-petrinaut-document.test.ts`                              |
| Two documents are equal when one has a key set to `undefined` that the other lacks. | A JSON round trip drops such a key.                                                                 | `deep-equal.test.ts`                                           |

## Pitfalls

| Symptom                                                                    | Cause                                                                                                                                                                                                     | What avoids it                                                                                                                                             |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| This layer and [composition](layer:core.composition) depend on each other. | `getComponentPortEndpointComponent` in `arc-endpoints.ts` calls `resolveComponent` of composition to find the component behind a port. Composition reads ids, arc endpoints and place dynamics from here. | A function that needs a resolved component belongs in composition. Add no second import of composition here: the pair ends when this function moves there. |
