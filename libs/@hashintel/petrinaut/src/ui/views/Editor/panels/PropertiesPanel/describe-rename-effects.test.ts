import { describe, expect, it } from "vitest";

import { describeRenameEffects } from "./describe-rename-effects";

import type { EntityRenameEffects } from "@hashintel/petrinaut-core";

const effects = (
  counts: Partial<Omit<EntityRenameEffects, "unrewritten">>,
  unrewritten = 0,
): EntityRenameEffects => ({
  arcs: 0,
  references: 0,
  code: 0,
  ...counts,
  unrewritten: Array.from({ length: unrewritten }, (_, index) => ({
    itemId: `Transition${index + 1}`,
    part: "kernel",
    reason: "",
    renames: [{ from: "Queue", to: "Line" }],
  })),
});

describe("describeRenameEffects", () => {
  it("says so when nothing else names the entity", () => {
    expect(describeRenameEffects(effects({}))).toBe("Nothing else names it.");
  });

  it("counts one of a kind in the singular", () => {
    expect(describeRenameEffects(effects({ arcs: 1 }))).toBe(
      "Also updates 1 arc.",
    );
    expect(describeRenameEffects(effects({ code: 1 }))).toBe(
      "Also updates 1 piece of code.",
    );
  });

  it("joins two kinds with and", () => {
    expect(describeRenameEffects(effects({ arcs: 3, code: 2 }))).toBe(
      "Also updates 3 arcs and 2 pieces of code.",
    );
  });

  it("lists three kinds in the order arcs, references, code", () => {
    expect(
      describeRenameEffects(effects({ arcs: 2, references: 1, code: 4 })),
    ).toBe("Also updates 2 arcs, 1 reference and 4 pieces of code.");
  });

  it("says after the count which code the rename cannot follow", () => {
    expect(describeRenameEffects(effects({ arcs: 2 }, 1))).toBe(
      "Also updates 2 arcs. 1 piece of code reads it in a way a rename cannot follow.",
    );
    expect(describeRenameEffects(effects({}, 2))).toBe(
      "2 pieces of code read it in a way a rename cannot follow.",
    );
  });
});
