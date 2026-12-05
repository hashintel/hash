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
  metrics: [{ id: "queue_length", code: "return state.places.Queue.count;" }],
  scenarios: [
    {
      id: "morning_rush",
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
    ["evening_lull", { valid: true, id: "evening_lull" }],
    ["  evening_lull ", { valid: true, id: "evening_lull" }],
    ["morning_rush", taken("morning_rush")],
    ["  morning_rush ", taken("morning_rush")],
    // One namespace holds every kind of the root net.
    ["queue_length", taken("queue_length")],
    ["arrival_rate", taken("arrival_rate")],
    // A scenario parameter is scoped to its scenario, outside the net.
    ["surge", { valid: true, id: "surge" }],
  ])("takes an id nothing of the root net has: %j", (draft, expected) => {
    expect(validateNewEntityId(sdcpn, "scenario", draft)).toEqual(expected);
  });

  it.each(["", "   ", "Evening lull", "EveningLull", "true"])(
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
