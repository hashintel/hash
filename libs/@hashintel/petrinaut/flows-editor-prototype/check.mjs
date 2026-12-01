/* eslint-disable no-console, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/no-unsafe-assignment, typescript/no-unsafe-argument -- a Node CLI script that reports on the console; Node's types are outside the prototype's tsconfig */
// Checks for the Flows editor prototype: DS token discipline, then a type check of the prototype's own files.
// Run: `yarn check:flows-editor-prototype` (from libs/@hashintel/petrinaut). Prototype branch only.
//
// Token guard: no native date or time inputs; text and borders use the DS semantic tokens (neutral.fg.*, neutral.bd.*, blue.fg.*, …) and type uses
// DS text styles, never raw scale steps or arbitrary font sizes. A line may opt out with a trailing
// `// token-guard: allow <reason>`; the reason is required.
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "src");

const rules = [
  {
    name: "raw neutral/blue scale colour",
    pattern: /\b(?:neutral|blue)\.s\d+\b|--colors-(?:neutral|blue)-s\d+/,
    fix: "use a semantic token: neutral.fg.heading/body/muted/subtle, neutral.bd.subtle/solid/strong, neutral.bgSolid.*, blue.fg.*, blue.bd.*",
  },
  {
    name: "arbitrary font size",
    pattern: /fontSize:\s*"\[\d+(?:\.\d+)?px\]"/,
    fix: 'use a DS text style: textStyle: "xxs" | "xs" | "sm" | "base" | "lg"',
  },
  {
    // 21 Oct: dates are picked (DS datePicker surface), times are picked (DS Select); never the browser's own box.
    name: "native date or time input",
    pattern: /type=\{?\s*["'](?:date|time|datetime-local|month|week)["']/,
    fix: "use TypedValue (DateField: DS datePicker surface) for a date, TimeField (DS Select) for a time",
  },
  {
    // 1 Dec: one step tile, so its hue, icon weight and sizes cannot drift between places again.
    name: "step tile outside StepTile",
    pattern: /\bconst\s+\w*[Tt]ile\w*\s*=\s*(?:css|cva)\(/,
    fix: "draw step tiles only with StepTile (src/ref-path.tsx); pass a size from stepTileSizes",
    // StepTile itself; the stat cards and the loading skeleton's grey tile are not step tiles.
    exempt: (file, line) =>
      file.endsWith("ref-path.tsx") ||
      file.endsWith("stat-tiles.tsx") ||
      file.endsWith("loading-state.tsx") ||
      (file.endsWith("all-runs.tsx") && /\bstatTile\w*Style\b/.test(line)),
  },
  {
    // The step tile's hue steps (s25 to s35, yellow s35 to s40) are named in status-colors.ts only; StepTile reads them.
    name: "step tile hue token outside status-colors",
    pattern:
      /\b(?:green|orange|blue|purple|pink|yellow)\.s(?:25|35|40)\b|--flows-run-tile-|(?:flowsVar|tokenVar)\(["'`]tile-/,
    fix: "take the fill from StepTile (src/ref-path.tsx) or treeTileColor/tileColor (src/status-colors.ts)",
    exempt: (file) =>
      file.endsWith("status-colors.ts") || file.endsWith("ref-path.tsx") || file.endsWith("icon-state.ts"),
  },
];

const files = readdirSync(src, { recursive: true })
  .map(String)
  .filter((file) => /\.(tsx?|mts)$/.test(file))
  .map((file) => join(src, file));

const problems = [];
for (const file of files) {
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach((line, index) => {
    const allowed = /\/\/ token-guard: allow \S/.test(line);
    for (const rule of rules) {
      // The Flows palettes (status-colors.ts) are the one place scale steps are named; everything else reads them.
      const exempt =
        (rule.name === "raw neutral/blue scale colour" &&
          file.endsWith("status-colors.ts")) ||
        (rule.exempt?.(file, line) ?? false);
      if (rule.pattern.test(line) && !allowed && !exempt) {
        problems.push(
          `${relative(here, file)}:${index + 1}  ${rule.name}: ${line.trim()}\n    → ${rule.fix}`,
        );
      }
    }
  });
}

if (problems.length > 0) {
  console.error(
    `Token guard: ${problems.length} problem(s)\n\n${problems.join("\n")}`,
  );
  process.exit(1);
}
console.log(`Token guard: ${files.length} files clean.`);

// Type check, reporting only the prototype's own files: the repo's unbuilt dependencies add unrelated errors.
const require = createRequire(import.meta.url);
const compiler = join(
  dirname(require.resolve("typescript/package.json")),
  "bin/tsc",
);
const result = spawnSync(
  process.execPath,
  [compiler, "--noEmit", "--pretty", "false", "-p", join(here, "tsconfig.json")],
  { encoding: "utf8", cwd: here },
);
if (
  result.error ||
  result.signal ||
  result.stderr ||
  (result.status && !result.stdout)
) {
  console.error(
    result.error ?? (result.stderr || result.signal || result.status),
  );
  process.exit(1);
}
const own = result.stdout
  .split(/\r?\n/)
  .filter((line) =>
    /^(src\/|main\.tsx\(|vite\.config\.ts\(|panda\.config\.ts\(|tsconfig\.json\()/.test(line),
  );
if (own.length > 0) {
  console.error(
    `Type check: ${own.length} error(s) in the prototype\n${own.join("\n")}`,
  );
  process.exit(1);
}
console.log("Type check: the prototype's own files are clean.");

// Task grading: the success predicates have their own tests (tasks.test.ts).
try {
  execFileSync(
    process.execPath,
    [
      join(here, "../../../../node_modules/vitest/vitest.mjs"),
      "run",
      "--config",
      "vite.config.ts",
      "src/tasks.test.ts",
    ],
    { encoding: "utf8", stdio: "pipe", cwd: here },
  );
  console.log("Task grading tests: pass.");
} catch (error) {
  console.error(
    `Task grading tests failed\n${error.stdout ?? ""}${error.stderr ?? ""}`,
  );
  process.exit(1);
}
