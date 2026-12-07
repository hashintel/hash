import { describe, expect, it } from "vitest";

import { validateNewEntityId } from "./validate-new-entity-id";

import type { SDCPN } from "@hashintel/petrinaut-core";

const sdcpn: SDCPN = {
  places: [{ id: "Queue", colorId: null, dynamicsEnabled: false, x: 0, y: 0 }],
  transitions: [],
  types: [],
  parameters: [
    {
      id: "arrival_rate",
      name: "Arrival rate",
      type: "real",
      defaultValue: "1",
    },
  ],
  differentialEquations: [],
  metrics: [{ id: "QueueLength", code: "return state.places.Queue.count;" }],
  scenarios: [
    {
      id: "MorningRush",
      scenarioParameters: [{ type: "real", id: "surge", default: 2 }],
      parameterOverrides: {},
      initialState: { type: "per_place", content: {} },
    },
  ],
};

const taken = (id: string) => ({
  valid: false,
  error: `The ID \`${id}\` is taken. Every ID is unique.`,
});

describe("validateNewEntityId", () => {
  it.each([
    ["EveningLull", { valid: true, id: "EveningLull" }],
    ["  EveningLull ", { valid: true, id: "EveningLull" }],
    ["MorningRush", taken("MorningRush")],
    ["  MorningRush ", taken("MorningRush")],
    // One namespace holds every kind of the root net.
    ["QueueLength", taken("QueueLength")],
    ["Queue", taken("Queue")],
  ])("takes an id nothing of the root net has: %j", (draft, expected) => {
    expect(validateNewEntityId(sdcpn, "scenario", draft)).toEqual(expected);
  });

  // `arrival_rate` is a parameter's ID: a scenario or a metric cannot take it
  // for its case, so it is refused as malformed and not as taken.
  it.each(["", "   ", "Evening lull", "evening_lull", "arrival_rate", "true"])(
    "refuses a text that is not an id of the kind: %j",
    (draft) => {
      for (const kind of ["scenario", "metric"] as const) {
        const result = validateNewEntityId(sdcpn, kind, draft);
        expect(result.valid).toBe(false);
        expect(result).not.toEqual(taken(draft.trim()));
      }
    },
  );
});
