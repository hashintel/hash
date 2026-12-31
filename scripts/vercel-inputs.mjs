import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

// The ignored build step runs before Vercel installs Rust and Python.
// Resolve those workspace edges with Turbo in CI, where the tools exist.
const projects = {
  "@apps/hash-frontend": "build",
  "@apps/petrinaut-docs": "build",
  "@apps/petrinaut-website": "build",
  "@hashintel/ds-components": "build:storybook",
};
const { tasks } = JSON.parse(
  execFileSync(
    "turbo",
    [
      "run",
      ...new Set(Object.values(projects)),
      "--dry=json",
      ...Object.keys(projects).map((name) => "--filter=" + name),
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  ),
);
const byId = new Map(tasks.map((task) => [task.taskId, task]));
function inputs(id) {
  const pending = new Set([id]);
  const directories = new Set();
  for (const key of pending) {
    const { directory, dependencies } = byId.get(key);
    directories.add(directory);
    for (const dependency of dependencies) pending.add(dependency);
  }
  return [...directories].sort();
}
const expected = Object.fromEntries(
  Object.entries(projects).map(([name, task]) => [
    name,
    inputs(name + "#" + task),
  ]),
);
const file = new URL("./vercel-inputs.json", import.meta.url);
if (process.argv.includes("--write")) {
  writeFileSync(file, JSON.stringify(expected, null, 2) + "\n");
} else if (
  !isDeepStrictEqual(expected, JSON.parse(readFileSync(file, "utf8")))
) {
  throw new Error(
    "Vercel inputs changed. Run node scripts/vercel-inputs.mjs --write and commit the updated file.",
  );
}
