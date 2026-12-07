---
"@hashintel/petrinaut-core": patch
---

Edits change lists in place rather than replacing them, and `createJsonDocHandle` refuses a change that replaces a list or sets a value to `undefined`, as a mergeable document such as Automerge could not take it.
