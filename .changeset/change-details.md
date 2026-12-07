---
"@hashintel/petrinaut-core": patch
"@hashintel/petrinaut": patch
---

Each change to a document records which mutation or command made it and who made it: a user, a plugin, or an AI assistant a plugin runs. A plugin's edits are recorded as its own, `editAs` records an assistant's, and changes in a row with the same group make one undo entry.
