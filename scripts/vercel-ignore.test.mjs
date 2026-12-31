import assert from "node:assert/strict";
import { test } from "node:test";

import { affected, comparisonBase } from "./vercel-ignore.mjs";

const preview = { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feature" };
const previous = "1".repeat(40);
const head = "2".repeat(40);

test("compare all commits on a new branch, including a merge queue preview", () => {
  for (const ref of ["feature", "gh-readonly-queue/main/pr-123-abc"]) {
    assert.equal(
      comparisonBase({ ...preview, VERCEL_GIT_COMMIT_REF: ref }, (...args) => {
        assert.deepEqual(args, ["merge-base", "HEAD", "origin/main"]);
        return previous;
      }),
      previous,
    );
  }
});

test("use the last deployed tree, even after a rebase, and allow same-SHA redeploys", () => {
  const env = { ...preview, VERCEL_GIT_PREVIOUS_SHA: previous };
  assert.equal(
    comparisonBase(env, (_, arg) => (arg === "HEAD" ? head : previous)),
    previous,
  );
  assert.equal(
    comparisonBase(env, () => previous),
    null,
  );
});

test("unknown production history and missing Git refs cannot skip a build", () => {
  assert.equal(comparisonBase({ VERCEL_ENV: "production" }), null);
  assert.throws(() =>
    comparisonBase(preview, () => {
      throw new Error("no history");
    }),
  );
});

test("include direct and transitive inputs and root changes", () => {
  assert.ok(
    affected("@apps/hash-frontend", ["apps/hash-frontend/vercel.json"]),
  );
  assert.ok(
    affected("@apps/petrinaut-docs", [
      "libs/@local/petrinaut-optimizer-core/python/pyproject.toml",
    ]),
  );
  assert.ok(
    affected("@hashintel/ds-components", [
      "libs/@hashintel/ds-helpers/index.ts",
    ]),
  );
  assert.ok(affected("@apps/petrinaut-website", ["yarn.lock"]));
  assert.equal(
    affected("@apps/petrinaut-website", ["apps/hash-frontend/src/index.ts"]),
    false,
  );
  assert.throws(() => affected("unknown", ["apps/example/package.json"]));
});

test("a missing previous deployment cannot hide a revert", () => {
  const env = { ...preview, VERCEL_GIT_PREVIOUS_SHA: previous };
  assert.equal(
    comparisonBase(env, (_, arg) => {
      if (arg === "HEAD") return head;
      throw new Error("unavailable");
    }),
    null,
  );
});

test("fetch main when a shallow preview lacks the remote tracking ref", () => {
  const calls = [];
  const base = comparisonBase(preview, (...args) => {
    calls.push(args[0]);
    if (args[0] === "fetch") {
      assert.ok(args.includes("https://github.com/hashintel/hash.git"));
      assert.ok(args.includes("--filter=tree:0"));
    }
    if (args.includes("origin/main")) throw new Error("missing main");
    return previous;
  });
  assert.equal(base, previous);
  assert.deepEqual(calls, ["merge-base", "fetch", "merge-base"]);
});
