import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const root = new URL("../", import.meta.url);

function git(...args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    timeout: 15000,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function comparisonBase(env, run = git) {
  const previous = env.VERCEL_GIT_PREVIOUS_SHA;
  if (previous) {
    if (!/^[a-f0-9]{40}$/u.test(previous)) return null;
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

function inputDirectories(name, task) {
  const suffix = "/docs/task-dependencies.json";
  const paths = git("ls-files", "-z", "--", "**" + suffix)
    .split("\0")
    .filter(Boolean);
  const packages = new Map();
  for (const path of paths) {
    const doc = JSON.parse(readFileSync(new URL(path, root), "utf8"));
    packages.set(doc.package, {
      ...doc,
      directory: path.slice(0, -suffix.length),
    });
  }

  const build = packages.get(name)?.tasks[task];
  if (!build) throw new Error(`Missing task dependencies for ${name}#${task}`);

  const inputs = new Set([name]);
  for (const input of inputs) {
    for (const dependency of packages.get(input).dependencies) {
      inputs.add(dependency);
    }
  }
  // The generator expands task edges outside the package graph into affectedBy.
  for (const input of build.affectedBy ?? []) {
    inputs.add(input);
  }
  return [...inputs].map((input) => packages.get(input).directory);
}

export function affected(name, files, task = "build") {
  const directories = inputDirectories(name, task);
  return files.some((file) => {
    if (directories.some((directory) => file.startsWith(directory + "/")))
      return true;
    return (
      file !== "README.md" &&
      file !== "AGENTS.md" &&
      !/^(?:apps|libs|tests|\.changeset)\//u.test(file)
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
  const changed = affected(name, files, process.argv[2]);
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
