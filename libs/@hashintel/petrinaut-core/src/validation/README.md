---
layer: core.validation
role: Structural validators and record-key guards for user-authored SDCPN identifiers
---

# validation/

Structural integrity validators for SDCPN entities.

`entity-name.ts` holds the rule for the `name` of each kind of object: PascalCase
for places, transitions, component instances, token types, differential
equations, components, metrics and scenarios, and snake_case for parameters,
token attributes and scenario parameters, 32 characters at most. `validateEntityName`
checks a text, `formatEntityName` and `uniqueEntityName` turn any text into a
free name, and `entityNameSchema` is the Zod schema the entity schemas use, so
an action refuses a name that breaks the rule. The property panels call the
same functions on blur.

`title.ts` holds the optional free text a reader sees in place of the name,
and `entityLabel`, which gives the title or, without one, the name.

`record-keys.ts` guards records keyed by user-authored strings: the
`DANGEROUS_RECORD_KEYS` list (`Object.prototype` member names), prototype-free
record construction (`createUserKeyedRecord`, `cloneUserKeyedRecord`),
own-property reads (`getOwn`), and `findDangerousSdcpnKeys`, the walk that the
file-import and simulation boundaries use to reject hostile identifiers.
[Untrusted names](doc:core.validation/untrusted-names) says what a hostile
name does to a plain object and where each guard sits.

**@todo FE-521:** A file loaded with a name that breaks the rule should show a
warning in the Diagnostics tab.
