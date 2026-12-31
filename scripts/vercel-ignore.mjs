import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    timeout: 15000,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function comparisonBase(env, run = git) {
  const previous = env.VERCEL_GIT_PREVIOUS_SHA;
  if (previous && /^[a-f0-9]{40}$/u.test(previous)) {
    if (previous === run("rev-parse", "HEAD").trim()) return null;
    try {
      return run("rev-parse", "--verify", previous + "^{commit}").trim();
    } catch {
      // A rebase may have removed changes from the previous preview.
      return null;
    }
  }
  if (env.VERCEL_ENV !== "preview" || env.VERCEL_GIT_COMMIT_REF === "main")
    return null;
  try {
    return run("merge-base", "HEAD", "origin/main").trim();
  } catch {
    // Vercel can check out a single ref without leaving a usable origin.
    // Fetch commit history only. The comparison base must also be in HEAD's history.
    run(
      "fetch",
      "--no-tags",
      "--depth=100",
      "--filter=tree:0",
      "https://github.com/hashintel/hash.git",
      "refs/heads/main",
    );
    return run("merge-base", "HEAD", "FETCH_HEAD").trim();
  }
}

export function affected(name, files) {
  const directories = JSON.parse(
    readFileSync(new URL("./vercel-inputs.json", import.meta.url), "utf8"),
  )[name];
  if (!directories?.length) throw new Error("Missing Vercel project inputs");
  return files.some((file) => {
    if (
      file === "README.md" ||
      file === "AGENTS.md" ||
      file.startsWith(".changeset/") ||
      file.startsWith("tests/")
    )
      return false;
    return (
      !/^(?:apps|libs)\//u.test(file) ||
      directories.some((directory) => file.startsWith(directory + "/"))
    );
  });
}

function shouldBuild() {
  const { name } = JSON.parse(readFileSync("package.json", "utf8"));
  const base = comparisonBase(process.env);
  if (!base) return true;
  const files = git(
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    base,
    "HEAD",
    "--",
  )
    .split("\0")
    .filter(Boolean);
  if (!files.length) return true;
  const changed = affected(name, files);
  console.log(name, changed ? "changed" : "unchanged", "since", base);
  return changed;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  // Vercel cancels the build on exit 0. An incomplete comparison must deploy.
  process.exitCode = 1;
  try {
    if (!shouldBuild()) process.exitCode = 0;
  } catch (error) {
    console.warn(
      "Could not check build inputs. Building.",
      error.code ?? error.name,
    );
  }
}
