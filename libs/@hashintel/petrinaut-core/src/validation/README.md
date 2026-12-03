---
layer: core.validation
role: The id grammar of a net's entities, the check that every id is valid and unique, and record-key guards for user-authored strings
---

# validation/

What a net's entities may be called, and the guards for records keyed by what
a user wrote.

## The id of an entity

`entity-id.ts` holds the grammar. Every entity of a net has one `id`, which
structure and code both refer to it by. The document's own id is the one
exception: it stays a UUID.

| Case       | Kinds                                                                                       | Example         |
| ---------- | ------------------------------------------------------------------------------------------- | --------------- |
| PascalCase | place, transition, component instance, fusion, token type, differential equation, component | `ServeCustomer` |
| snake_case | parameter, metric, scenario, token attribute, scenario parameter                            | `arrival_rate`  |

An id holds at most `ENTITY_ID_MAX_LENGTH` characters, and is neither a word
the expression language reserves nor a member of `Object.prototype`.

| Function                              | What it answers                                                             |
| ------------------------------------- | --------------------------------------------------------------------------- |
| `validateEntityId`, `isEntityId`      | Whether a text is an id of a kind, and the sentence that says why it is not |
| `entityIdSchema`                      | The same check as a zod schema                                              |
| `formatEntityId`                      | The id nearest to any text, in the case of a kind                           |
| `uniqueEntityId`                      | An id that no taken id equals, with a number appended when one does         |
| `newEntityId`                         | The id a new entity of a kind starts with: `Place1`, `parameter_1`          |
| `checkEntityIds` (`check-entity-ids`) | Every entity of a document whose id is invalid or shared                    |

## Where an id is unique

`checkEntityIds` reports an id that is not an id of its kind, and an id two
entities of one namespace share. The kind does not matter inside a namespace:
a place and a transition of one net cannot both be `Queue`. Case does, so a
place `Queue` and a parameter `queue` stand together.

| Namespace                 | Holds                                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| The root net              | Its places, transitions, component instances, fusions, token types, differential equations and parameters, and the metrics and scenarios too |
| The net of each component | The same lists of that component                                                                                                             |
| Each token type           | Its attributes                                                                                                                               |
| Each scenario             | Its parameters, which may take an id the net has                                                                                             |
| The document              | Its components                                                                                                                               |

A document with a problem does not run: `checkSDCPN` reports it as not valid
with the list in `entityIdProblems`, and `buildSimulation` throws with the
same sentences. Loading a document refuses nothing on this account, so that a
net with a shared id can be opened and repaired.

## Record keys

`record-keys.ts` guards records keyed by user-authored strings: the
`DANGEROUS_RECORD_KEYS` list (`Object.prototype` member names), prototype-free
record construction (`createUserKeyedRecord`, `cloneUserKeyedRecord`),
own-property reads (`getOwn`), and `findDangerousSdcpnKeys`, the walk that the
file-import and simulation boundaries use to reject hostile identifiers.
[Untrusted names](doc:core.validation/untrusted-names) says what a hostile
name does to a plain object and where each guard sits.

## Other names

`display-name.ts` checks the readable name of a parameter, and
`variable-name.ts` the name of a variable of an ad-hoc scenario.
