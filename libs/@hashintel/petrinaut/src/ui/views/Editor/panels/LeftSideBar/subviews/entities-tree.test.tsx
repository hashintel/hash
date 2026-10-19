import { describe, expect, it } from "vitest";

import {
  nodeItemsOf,
  parameterHoverCard,
  subnetIdOfGroup,
} from "./entities-tree";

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

describe("nodeItemsOf", () => {
  it("lists places then transitions, each tagged with its net", () => {
    const items = nodeItemsOf(
      {
        places: [
          {
            id: "p1",
            name: "Queue",
            colorId: "c1",
            dynamics: null,
            showAsInitialState: false,
          },
        ],
        transitions: [
          {
            id: "t1",
            name: "Serve",
            lambdaType: "stochastic",
            lambdaCode: "return 1;",
            lambdaExecutionMode: "sequential",
            transitionKernelCode: "",
          },
        ],
        types: [
          { id: "c1", name: "Job", displayColor: "#123456", elements: [] },
        ],
      } as never,
      "sub-1",
    );
    expect(items.map((item) => [item.id, item.name, item.subnetId])).toEqual([
      ["p1", "Queue", "sub-1"],
      ["t1", "Serve", "sub-1"],
    ]);
    expect(items[0]?.iconColor).toBe("#123456");
  });
});

describe("subnetIdOfGroup", () => {
  it("maps the root group to null and a subnet group to its id", () => {
    expect(subnetIdOfGroup("net-root")).toBeNull();
    expect(subnetIdOfGroup("net-abc")).toBe("abc");
  });
});
