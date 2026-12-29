---
"@hashintel/petrinaut": patch
---

The editor's providers take their language service from the instance, so a host that mounts `PetrinautProvider` itself creates the instance with a language server and no longer passes `lspWorkerFactory`.
