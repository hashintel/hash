import { describe, expect, it } from "vitest";

import { describeRenameEffects } from "./describe-rename-effects";

import type { NameChangeEffects } from "@hashintel/petrinaut-core";

const effects = (code: number, unrewritten = 0): NameChangeEffects => ({
  code,
  unrewritten: Array.from({ length: unrewritten }, (_, index) => ({
    itemId: `transition-${index + 1}`,
    part: "kernel",
    reason: "",
    names: [{ from: "Queue", to: "Line" }],
  })),
});

describe("describeRenameEffects", () => {
  it("says so when no code reads the entity", () => {
    expect(describeRenameEffects(effects(0))).toBe("No code reads it.");
  });

  it("counts one piece of code in the singular", () => {
    expect(describeRenameEffects(effects(1))).toBe(
      "Also updates 1 piece of code.",
    );
  });

  it("counts several pieces of code", () => {
    expect(describeRenameEffects(effects(4))).toBe(
      "Also updates 4 pieces of code.",
    );
  });

  it("says after the count which code the rename cannot follow", () => {
    expect(describeRenameEffects(effects(2, 1))).toBe(
      "Also updates 2 pieces of code. 1 piece of code reads it in a way a rename cannot follow.",
    );
    expect(describeRenameEffects(effects(0, 2))).toBe(
      "2 pieces of code read it in a way a rename cannot follow.",
    );
  });
});
