import { describe, expect, it } from "vitest";

import { createEditGuard } from "./edit-guard";

const guard = createEditGuard({
  root: "/repo",
  allowedDirectories: ["apps/docs/content", "libs/pkg"],
});

describe("edit guard", () => {
  it("accepts a page under the content directory", () => {
    expect(
      guard.check({
        path: "apps/docs/content/index.mdx",
        before: "a",
        after: "b",
      }),
    ).toMatchObject({ ok: true });
  });

  it("accepts a README beside the code", () => {
    expect(
      guard.check({
        path: "libs/pkg/src/core/README.md",
        before: "",
        after: "# core",
      }),
    ).toMatchObject({ ok: true });
  });

  it("refuses paths outside the allowed directories, and escapes", () => {
    expect(
      guard.check({ path: "apps/other/README.md", before: "", after: "" }),
    ).toMatchObject({ ok: false });
    expect(
      guard.check({
        path: "apps/docs/content/../../../etc/passwd",
        before: "",
        after: "",
      }),
    ).toMatchObject({ ok: false });
    expect(
      guard.check({
        path: "/repo/apps/docs/content/index.mdx",
        before: "",
        after: "",
      }),
    ).toMatchObject({ ok: false });
    expect(
      guard.check({
        path: "libs/pkg/node_modules/x/README.md",
        before: "",
        after: "",
      }),
    ).toMatchObject({ ok: false });
  });

  it("accepts an annotation change in a source file", () => {
    const before =
      "/**\n * @layerRoot core.handle\n * @role The handle\n */\nexport const x = 1;\n";
    const after =
      "/**\n * @layerRoot core.handle\n * @role The document handle, which hosts implement\n * @tags embedding\n */\nexport const x = 1;\n";
    expect(
      guard.check({ path: "libs/pkg/src/core/handle/index.ts", before, after }),
    ).toMatchObject({ ok: true });
  });

  it("refuses a code change in a source file", () => {
    const before = "/** @role The handle */\nexport const x = 1;\n";
    const after = "/** @role The handle */\nexport const x = 2;\n";
    expect(
      guard.check({ path: "libs/pkg/src/core/handle/index.ts", before, after }),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining("only comment lines"),
    });
  });

  it("refuses other file types", () => {
    expect(
      guard.check({ path: "libs/pkg/package.json", before: "{}", after: "{}" }),
    ).toMatchObject({ ok: false });
  });
});
