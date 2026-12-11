---
"@hashintel/petrinaut-core": patch
---

`createBrowserOptimization` now requires `pyodide.indexURL`, the absolute URL of a host-served Pyodide bundle whose `pyodide-lock.json` lists the optimizer's packages, and loads them from it with `pyodide.loadPackage` instead of installing them from PyPI with micropip; the jsDelivr default and `defaultOptimizerPyodideConfig` are removed, and the optimizer fails to start, naming the packages, when any of them does not load.
