import { describe, expect, it } from "vitest";

import {
  nodeItemsOf,
  parameterHoverCard,
  subnetIdOfGroup,
  timeUnitHoverCard,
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

  it("appends the net's unit to a time or rate parameter", () => {
    const parameter = {
      id: "p3",
      name: "Repair rate",
      variableName: "repair_rate",
      type: "real" as const,
      defaultValue: "2",
    };
    expect(
      parameterHoverCard(parameter, { measure: "rate", unit: "week" })
        .description,
    ).toBe("Real · default 2 per week");
    expect(
      parameterHoverCard(parameter, { measure: "time", unit: "day" })
        .description,
    ).toBe("Real · default 2 days");
    expect(
      parameterHoverCard(parameter, { measure: "none", unit: "week" })
        .description,
    ).toBe("Real · default 2");
  });
});

describe("timeUnitHoverCard", () => {
  it("says what every rate and duration is written in", () => {
    expect(timeUnitHoverCard("week")).toEqual({
      title: "Time unit",
      description: "Every rate and duration in this net is written in weeks.",
    });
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
