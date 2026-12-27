---
"@hashintel/petrinaut": patch
---

An optimization run through the experiment host's `runExperiment` now resolves only once the experiment's record shows the best point at its full run count, so a host that reads the record when the promise resolves reads the result it returned.
