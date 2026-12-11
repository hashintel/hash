# Petrinaut optimizer core

The [Python package](./python/README.md) provides the Optuna study logic for Petrinaut's in-browser optimizer, which runs it under Pyodide.

The [TypeScript package](./typescript/package.json), `@local/petrinaut-optimizer-core`, packages the Python sources and runtime configuration for the browser bundle. Its build copies those files from `python/` without installing Python dependencies or building a wheel.

Its `build:pyodide` task writes `pyodide-bundle/`, a directory a web host can serve as Pyodide's `indexURL`: Pyodide's runtime files from the npm `pyodide` package, the wheels the optimizer loads, and a `pyodide-lock.json` from which `pyodide.loadPackage` loads them by the names in [`runtime-lock.json`](./python/runtime-lock.json). The [build script](./typescript/scripts/build-pyodide-bundle.py) runs under `uv`: pip downloads each wheel and checks it against the sha256 committed in [`pyodide-requirements.txt`](./typescript/pyodide-requirements.txt), and [`pyodide-lock`](https://github.com/pyodide/pyodide-lock) adds Optuna and colorlog to npm `pyodide`'s lock. After changing `runtime-lock.json` or the npm `pyodide` version, regenerate the pins with `yarn workspace @local/petrinaut-optimizer-core lock:pyodide`; until then the task fails.
