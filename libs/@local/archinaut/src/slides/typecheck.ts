/**
 * `archinaut slides check`: type-checks every deck with the slides root's
 * `tsconfig.json`, which `slides new` wrote. MDX slides are compiled, not
 * type-checked, as the docs pages are.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/**
 * The compiler's command-line entry, as its manifest names it. The
 * package's `exports` list no file under `bin`, so the entry cannot be
 * resolved as a module.
 */
const compilerEntry = (): string => {
  const manifestPath = createRequire(import.meta.url).resolve(
    "typescript/package.json",
  );
  const { bin } = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    bin?: { tsc?: string };
  };
  if (bin?.tsc === undefined) {
    throw new Error(`${manifestPath} has no \`bin.tsc\` entry`);
  }
  return join(dirname(manifestPath), bin.tsc);
};

export const typecheckDecks = (root: string): number => {
  const project = join(root, "tsconfig.json");
  if (!existsSync(project)) {
    throw new Error(
      `${project} is missing; \`archinaut slides new\` writes one, or copy it from another slides folder`,
    );
  }
  const result = spawnSync(
    process.execPath,
    [compilerEntry(), "--noEmit", "-p", project],
    { stdio: "inherit" },
  );
  return result.status ?? 1;
};
