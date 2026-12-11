---
layer: website.optimization
role: "Optimization host: the in-browser runtime the demo mounts around the editor"
---

# Optimization host

`browser-optimization-provider.tsx` puts a `PetrinautOptimizationContext` value
around `LocalStorageDemoApp`: `createBrowserOptimization` from
`@hashintel/petrinaut-core/browser-optimization`, which runs the Optuna study
in a Pyodide web worker. Pyodide and its packages load from this origin: the
`build:pyodide` task copies the optimizer's Pyodide bundle into
`public/pyodide/`, and the provider passes that directory as `indexURL`. The main demo (`routes/local.$netId.tsx`) mounts it,
and Petrinaut connects it when the first study starts.
