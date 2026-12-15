---
"@hashintel/petrinaut-core": patch
---

`createBrowserOptimization` now requires `pyodide.indexURL`, the absolute URL of a host-served Pyodide bundle whose `pyodide-lock.json` lists the optimizer's packages, and loads them from it with `pyodide.loadPackage` instead of installing them from PyPI with micropip; the jsDelivr default and `defaultOptimizerPyodideConfig` are removed, and the optimizer fails to start, naming the packages, when any of them does not load. The bundle is built inside the HASH repository and is not published to npm yet, so a host outside it has to assemble its own: Pyodide's runtime files, the Optuna and colorlog wheels, and a `pyodide-lock.json` that lists them.
