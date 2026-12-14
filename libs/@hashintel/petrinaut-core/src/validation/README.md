---
layer: core.validation
role: Structural validators and record-key guards for user-authored SDCPN identifiers
---

# validation/

Structural integrity validators for SDCPN entities.

`entity-name.ts` holds the rule for the `name` of each kind of object: PascalCase
for places, transitions, component instances, token types, differential
equations, components, metrics, constraints and scenarios, and snake_case for
parameters, token attributes and scenario parameters, 32 characters at most. `validateEntityName`
checks a text, `formatEntityName` and `uniqueEntityName` turn any text into a
free name, `settleEntityNames` gives each entity of one namespace the name it
takes there, and `entityNameSchema` is the Zod schema the entity schemas use,
so an action refuses a name that breaks the rule.

`check-entity-names.ts` reads the names of a document as namespaces. A net is
one namespace whatever the kind: its places, transitions, component instances,
token types, differential equations and parameters, and for the root net the
metrics, constraints and scenarios of the document. The attributes of a token type, the
parameters of a scenario and the components of a document are namespaces of
their own. `validateEntityNameAt` says whether a text can name an entity where
it is, `takenEntityNames` gives the names a new entity cannot take there, and
`checkEntityNames` lists every entity whose name cannot stand, which the
Diagnostics tab shows. An action refuses the edit that gives a name to one
more entity of a namespace than had it before. The loaders of
[the file format](layer:core.file-format) settle the names of what they read,
so a shared name reaches a document only through a handle that does not, or
through a merge. It then stays until one of its holders is renamed.

`shared-entity-ids.ts` reads the ids of a document as what each one names. An
id names one object of a document, whatever its kind and whichever net holds
it: a place, a transition, a component instance, a token type, a differential
equation, a parameter or a fusion of the root net or of a component, a metric,
a scenario, a component. The id of a token attribute is its own among the
attributes of its token type, and the id of a scenario parameter among the
parameters of its scenario. An action refuses the edit that gives an id to one
more object than had it before, so nothing is added under an id that is
taken. An id two objects of a document already share stays until one of them
is removed.

`title.ts` holds the optional free text a reader sees in place of the name,
and `entityLabel`, which gives the title or, without one, the name.

`check-enum-types.ts` reads the enums of a document: an attribute of type
`enum` lists its own values or names an enum type of its net, and never both;
an enum has at least one value and no value twice; an enum type has no
attributes and colours no place. The schemas accept each field alone, so the
rules that join two fields are here.

`record-keys.ts` guards records keyed by user-authored strings: the
`DANGEROUS_RECORD_KEYS` list (`Object.prototype` member names), prototype-free
record construction (`createUserKeyedRecord`, `cloneUserKeyedRecord`),
own-property reads (`getOwn`), and `findDangerousSdcpnKeys`, the walk that the
file-import and simulation boundaries use to reject hostile identifiers.
[Untrusted names](doc:core.validation/untrusted-names) says what a hostile
name does to a plain object and where each guard sits.
