/**
 * The name of the directory under `public/pyodide/` that holds the Pyodide
 * runtime the process page's optimizer loads. `scripts/stage-pyodide.ts`
 * stages into it and the process page loads from it, so both take the name
 * from here.
 *
 * The name changes whenever the hosted files do: it carries the Pyodide
 * version and the version of every package the optimizer's runtime lock
 * installs with micropip, sorted by name. A tab opened before a deploy that
 * changes any of them then asks for a directory that no longer exists and
 * fails loudly, rather than finding a `pyodide-lock.json` that lacks its
 * wheels, where micropip would fall back to PyPI.
 */
export const hostedPyodideDirectory = ({
  pyodideVersion,
  packages,
}: {
  /** The npm `pyodide` package's version. */
  pyodideVersion: string;
  /** The runtime lock's `packages`: PyPI name → exact version. */
  packages: Readonly<Record<string, string>>;
}): string =>
  [
    `v${pyodideVersion}`,
    ...Object.entries(packages)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([name, version]) => `${name}-${version}`),
  ].join("-");
