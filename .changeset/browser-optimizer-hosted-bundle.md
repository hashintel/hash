---
"@hashintel/petrinaut-core": patch
---

`createBrowserOptimization` now requires `pyodide.indexURL`, the absolute URL of a host-served Pyodide bundle whose `pyodide-lock.json` lists Optuna and its dependencies, and loads `optuna` from it with `pyodide.loadPackage` instead of installing packages from PyPI with micropip; the jsDelivr default, `defaultOptimizerPyodideConfig` and the `OptimizerPyodideConfig` type are removed, and the optimizer fails to start, naming the package, when Optuna or any package it depends on does not load. The bundle is built inside the HASH repository and is not published to npm yet, so a host outside it has to assemble its own: Pyodide's runtime files, the wheels for Optuna and its dependencies, and a `pyodide-lock.json` that lists them.
