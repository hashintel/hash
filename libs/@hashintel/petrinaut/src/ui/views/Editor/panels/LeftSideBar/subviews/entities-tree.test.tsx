import { describe, expect, it } from "vitest";

import { parameterHoverCard } from "./entities-tree";

describe("parameterHoverCard", () => {
  it("names the parameter and reads its type and default value", () => {
    expect(
      parameterHoverCard({
        id: "p1",
        name: "Damage per second",
        variableName: "damage_per_second",
        type: "real",
        defaultValue: "0.05",
      }),
    ).toEqual({
      title: "Damage per second",
      description: "Real · default 0.05",
    });
  });

  it("says when no default is set", () => {
    expect(
      parameterHoverCard({
        id: "p2",
        name: "Machines",
        variableName: "machines",
        type: "integer",
        defaultValue: "  ",
      }).description,
    ).toBe("Integer · default not set");
  });
});
