import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { typecheckDecks } from "./typecheck";

/** A slides root holding one file, with a project that needs no package. */
const slidesRoot = (file: string, source: string): string => {
  const root = mkdtempSync(join(tmpdir(), "archinaut-typecheck-"));
  writeFileSync(
    join(root, "tsconfig.json"),
    `${JSON.stringify({ compilerOptions: { strict: true, types: [] }, include: ["*.ts"] })}\n`,
  );
  writeFileSync(join(root, file), source);
  return root;
};

describe("typecheckDecks", () => {
  it("passes a root whose files type-check", () => {
    const root = slidesRoot("steps.ts", "export const steps: number = 2;\n");
    expect(typecheckDecks(root)).toBe(0);
  });

  it("fails a root with a type error", () => {
    const root = slidesRoot(
      "expected-type-error.ts",
      'export const steps: number = "two";\n',
    );
    expect(typecheckDecks(root)).not.toBe(0);
  });
});
