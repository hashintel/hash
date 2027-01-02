import { describe, expect, it } from "vitest";

import { compilePetrinautModel } from "@hashintel/petrinaut-core/compiled-model";

import { loadExample } from "./catalog";

const { definition } = await loadExample("pet-labeller-outage");
const model = compilePetrinautModel({ sdcpn: definition });

const countsAt = (
  seconds: number,
  dt: number,
  parameterValues: Record<string, string> = {},
) => {
  const { finalPlaceTokenCounts } = model.run({
    dt,
    // Prime loads the line one step before the clock starts.
    maxSteps: 1 + Math.round(seconds / dt),
    seed: 1,
    parameterValues,
  });
  return Object.fromEntries(
    model.metadata.places.map(({ name, id }) => [
      name,
      finalPlaceTokenCounts[id],
    ]),
  );
};

describe("PET labeller outage", () => {
  it("offers the embed a scenario that leaves initialization to Prime", () => {
    expect(definition.scenarios?.[0]).toMatchObject({
      name: "Startup",
      initialState: { type: "adhoc", content: { places: {} } },
    });
  });

  it.each([0.01, 0.02, 0.05])(
    "indexes twelve pitches in 1.8 seconds at dt=%s",
    (dt) => {
      expect(countsAt(1.8, dt)).toMatchObject({
        Made: 12,
        Sent: 12,
        Buffer: 120,
        Delivery: 73,
      });
    },
  );

  it.each([
    { seconds: 60, peak: 520, missed: 0 },
    { seconds: 102, peak: 800, missed: 0 },
    { seconds: 120, peak: 800, missed: 120 },
  ])(
    "preserves stock through a $seconds s stop and recovery",
    { timeout: 30_000 },
    ({ seconds, peak, missed }) => {
      const parameters =
        seconds === 120 ? undefined : { outage_seconds: String(seconds) };
      const repair = 18 + seconds;
      expect(countsAt(repair, 0.05, parameters)).toMatchObject({
        Online: 1,
        Table: peak,
        Buffer: peak,
        Space: 800 - peak,
        Made: peak,
        Sent: 120,
        Missed: missed,
      });
      // 324 s of normal feed add 2,160 bottles, while the labeller clears the backlog.
      expect(countsAt(repair + 324, 0.05, parameters)).toMatchObject({
        Done: 1,
        Outfeed: 56,
        Transport: 87,
        Buffer: 120,
        Delivery: 73,
        Table: 120,
        Space: 680,
        Backlog: 0,
        Made: peak + 2160,
        Sent: peak + 2160,
        Missed: missed,
      });
    },
  );

  it(
    "counts only missed pitches at six bottles per second",
    { timeout: 30_000 },
    () => {
      expect(countsAt(138, 0.02, { inflow_bph: "21600" })).toMatchObject({
        Buffer: 800,
        Sent: 108,
        Made: 788,
        Missed: 40,
      });
    },
  );
});
