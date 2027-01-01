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

test("follow direct and transitive dependencies and root changes", () => {
  assert.ok(
    affected("@apps/hash-frontend", ["apps/hash-frontend/vercel.json"]),
  );
  assert.ok(
    affected("@apps/petrinaut-docs", ["libs/@hashintel/ds-helpers/index.ts"]),
  );
  assert.ok(affected("@apps/petrinaut-website", ["yarn.lock"]));
  assert.equal(
    affected("@apps/petrinaut-website", ["apps/hash-frontend/src/index.ts"]),
    false,
  );
});

test("include Rust and Python inputs from the build task's affectedBy list", () => {
  assert.ok(
    affected("@apps/hash-frontend", [
      "libs/@local/graph/api/openapi/openapi.json",
    ]),
  );
  const optimizer = [
    "libs/@local/petrinaut-optimizer-core/python/pyproject.toml",
  ];
  assert.ok(affected("@apps/petrinaut-docs", optimizer));
  assert.ok(affected("@apps/petrinaut-website", optimizer));
});

test("Storybook follows shared helpers and skips unrelated packages", () => {
  const storybook = (files) =>
    affected("@hashintel/ds-components", files, "build:storybook");
  assert.ok(storybook(["libs/@hashintel/ds-helpers/index.ts"]));
  assert.equal(storybook(["libs/@hashintel/petrinaut/src/index.ts"]), false);
  assert.equal(
    storybook(["libs/@local/graph/store/rust/src/entity/store.rs"]),
    false,
  );
});

test("unknown projects and tasks cannot skip a build", () => {
  const files = ["apps/example/package.json"];
  assert.throws(() => affected("unknown", files), /Missing task dependencies/);
  assert.throws(
    () => affected("@hashintel/ds-components", files, "unknown"),
    /Missing task dependencies/,
  );
});

test("a missing previous deployment cannot hide a revert", () => {
  assert.equal(
    comparisonBase({ ...preview, VERCEL_GIT_PREVIOUS_SHA: "invalid" }),
    null,
  );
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
