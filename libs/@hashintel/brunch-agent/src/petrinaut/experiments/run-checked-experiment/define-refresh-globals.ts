/**
 * No-op React Refresh globals for the check's worker, defined only when absent.
 *
 * In a dev server, the Petrinaut website's `@vitejs/plugin-react` adds React
 * Refresh registration (`$RefreshReg$`, `$RefreshSig$`) to the
 * `@hashintel/petrinaut-core` dist modules this worker imports. The page
 * defines those globals; a worker has none, so without these the worker fails
 * to load there. A production build adds no registration, so they go unused.
 *
 * Remove this module once the website's React plugin stops transforming those
 * modules, or worker code.
 */
const scope = globalThis as {
  $RefreshReg$?: () => void;
  $RefreshSig$?: () => <Type>(type: Type) => Type;
};
scope.$RefreshReg$ ??= () => {};
scope.$RefreshSig$ ??= () => (type) => type;
