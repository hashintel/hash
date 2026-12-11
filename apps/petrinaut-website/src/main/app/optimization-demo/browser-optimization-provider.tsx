import { createBrowserOptimization } from "@hashintel/petrinaut-core/browser-optimization";
import { PetrinautOptimizationContext } from "@hashintel/petrinaut/react";
import pyodideBundle from "@local/petrinaut-optimizer-core/pyodide-bundle.json";

import type { FC, PropsWithChildren } from "react";

/**
 * Pyodide and the optimizer's packages load from this origin, where
 * `build:pyodide` copies the optimizer's Pyodide bundle. The URL is absolute
 * because the worker would resolve a relative one against its own script.
 */
const browserOptimization = createBrowserOptimization({
  pyodide: {
    indexURL: `${window.location.origin}/pyodide/${pyodideBundle.directory}/`,
  },
});

/**
 * The in-tab optimizer: the Optuna study runs in a Pyodide worker and each
 * step runs on the editor's own experiments backend, so the demo needs no
 * optimizer service. Petrinaut connects it when the first study starts.
 */
export const BrowserOptimizationProvider: FC<PropsWithChildren> = ({
  children,
}) => (
  <PetrinautOptimizationContext value={browserOptimization}>
    {children}
  </PetrinautOptimizationContext>
);
