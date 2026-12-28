import { describe, expect, it } from "vitest";

import { propertiesKey } from "./properties-key";

import type { PanelTarget } from "@hashintel/petrinaut-core";

const single = (type: "place" | "metric" | "constraint"): PanelTarget => ({
  kind: "single",
  item: { type, id: `${type}-1` },
});

describe("propertiesKey", () => {
  it("keeps the properties of a metric and of a constraint mounted while another net opens", () => {
    for (const target of [
      single("metric"),
      single("constraint"),
      {
        kind: "multi",
        items: [
          { type: "metric", id: "metric-1" },
          { type: "constraint", id: "constraint-1" },
        ],
      } satisfies PanelTarget,
    ]) {
      expect(propertiesKey("net", "component-stage", target)).toBe(
        propertiesKey("net", null, target),
      );
    }
  });

  it("starts the properties of what belongs to a net again with the net that is open", () => {
    const mixed: PanelTarget = {
      kind: "multi",
      items: [
        { type: "metric", id: "metric-1" },
        { type: "place", id: "place-1" },
      ],
    };
    for (const target of [single("place"), mixed, { kind: "none" } as const]) {
      expect(propertiesKey("net", "component-stage", target)).not.toBe(
        propertiesKey("net", null, target),
      );
    }
  });

  it("starts every panel again with another document", () => {
    expect(propertiesKey("net", null, single("metric"))).not.toBe(
      propertiesKey("other", null, single("metric")),
    );
  });
});
