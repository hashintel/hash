import { describe, expect, it } from "vitest";

import { checkComposition } from "../../composition/check-composition";
import { compileHirArtifacts } from "../../hir";
import { lowerScenarioToHir } from "../../hir/scenario";
import { compileScenario } from "../../simulation/authoring/scenario/compile-scenario";
import { buildSimulation } from "../../simulation/engine/build-simulation";
import { computeNextFrame } from "../../simulation/engine/compute-next-frame";
import { materializeEngineFrame } from "../../simulation/frames/internal-frame";
import { assemblyPlant } from "./assembly-plant";
import { emergencyDepartment } from "./emergency-department";
import { bind } from "./kit";
import { orderFulfilment } from "./order-fulfilment";
import { parcelSortingLine } from "./parcel-sorting-line";
import { paymentProcessing } from "./payment-processing";
import { trafficCorridor } from "./traffic-corridor";
import { windFarmMaintenance } from "./wind-farm-maintenance";

import type { SDCPN } from "../../types/sdcpn";

/** Token counts by the id of a place of the flattened net. */
type Counts = Record<string, number>;

/**
 * The token count of every place of the flattened net after `seconds` of a
 * run from its first scenario.
 */
const run = (sdcpn: SDCPN, seconds: number): Counts => {
  const scenario = sdcpn.scenarios?.[0];
  const compiled = scenario
    ? compileScenario(
        scenario,
        lowerScenarioToHir(scenario, {
          adHocContext: {
            places: sdcpn.places,
            types: sdcpn.types,
            netParameters: sdcpn.parameters,
          },
        }),
        sdcpn.parameters,
        sdcpn.places,
        sdcpn.types,
      )
    : null;
  if (compiled && !compiled.ok) {
    throw new Error(compiled.errors.map((error) => error.message).join("; "));
  }
  let simulation = buildSimulation({
    sdcpn,
    hirArtifacts: compileHirArtifacts(sdcpn).artifacts,
    initialMarking: compiled?.result.initialState ?? {},
    parameterValues: compiled?.result.parameterValues ?? {},
    seed: 7,
    dt: 0.1,
    maxTime: seconds,
  });
  let done = false;
  while (!done) {
    const next = computeNextFrame(simulation);
    simulation = next.simulation;
    done = next.completionReason !== null;
  }
  const { places } = materializeEngineFrame(
    simulation.frameLayout,
    simulation.frames[simulation.currentFrameNumber]!,
  );
  return Object.fromEntries(
    Object.entries(places).map(([id, state]) => [id, state.count]),
  );
};

/** The counts of the places whose id ends with `suffix`, one per instance. */
const countsEnding = (counts: Counts, suffix: string): number[] =>
  Object.entries(counts)
    .filter(([id]) => id.endsWith(suffix))
    .map(([, count]) => count);

const examples: {
  example: { title: string; petriNetDefinition: SDCPN };
  seconds: number;
  expectAfterRun: (counts: Counts) => void;
}[] = [
  {
    example: parcelSortingLine,
    seconds: 20,
    expectAfterRun: (counts) => {
      const light =
        counts["instance__light_dock::place__loading_dock__loaded"]!;
      const heavy =
        counts["instance__heavy_dock::place__loading_dock__loaded"]!;
      // Both feeders fill the belt, and the sorter sends most parcels light.
      expect(light + heavy).toBeGreaterThan(10);
      expect(light).toBeGreaterThan(heavy);
    },
  },
  {
    example: orderFulfilment,
    seconds: 20,
    expectAfterRun: (counts) => {
      expect(
        counts["instance__dispatch::place__courier__shipped"],
      ).toBeGreaterThan(5);
      // Pack runs the machine, which holds nothing: only the manual stages
      // have an order in hand.
      expect(Object.keys(counts)).not.toContain(
        "instance__pack::place__manual_stage__in_hand",
      );
    },
  },
  {
    example: emergencyDepartment,
    seconds: 20,
    expectAfterRun: (counts) => {
      expect(counts.place__discharged).toBeGreaterThan(5);
      // The two doctors are free or in a bay, never more and never fewer.
      const inTreatment = countsEnding(counts, "::place__bay__in_treatment");
      expect(
        counts.place__doctors! +
          inTreatment.reduce((sum, count) => sum + count, 0),
      ).toBe(2);
    },
  },
  {
    example: trafficCorridor,
    seconds: 20,
    expectAfterRun: (counts) => {
      expect(counts.place__downstream).toBeGreaterThan(5);
      // Every light is on, and shows one colour.
      for (const street of ["first", "main", "third"]) {
        expect(
          counts[`instance__${street}::place__intersection__green`]! +
            counts[`instance__${street}::place__intersection__red`]!,
        ).toBe(1);
      }
    },
  },
  {
    example: assemblyPlant,
    seconds: 20,
    expectAfterRun: (counts) => {
      expect(counts.place__finished).toBeGreaterThan(10);
      // A station holds one part at most, two levels down.
      expect(
        Math.max(...countsEnding(counts, "::place__station__working")),
      ).toBeLessThanOrEqual(1);
    },
  },
  {
    example: paymentProcessing,
    seconds: 20,
    expectAfterRun: (counts) => {
      expect(counts.place__paid).toBeGreaterThan(10);
      expect(counts.place__paid).toBeGreaterThan(counts.place__failed!);
      // Only the fallback runs the bank transfer.
      expect(Object.keys(counts)).toContain(
        "instance__fallback::place__bank_transfer__pending",
      );
    },
  },
  {
    example: windFarmMaintenance,
    seconds: 40,
    expectAfterRun: (counts) => {
      // Twenty turbines, wherever they are.
      expect(
        counts.place__running! +
          counts.place__failed! +
          counts["instance__crew::place__own_crew__on_site"]!,
      ).toBe(20);
      expect(counts.place__running).toBeLessThan(20);
    },
  },
];

describe.each(examples)(
  "$example.title",
  ({ example, seconds, expectAfterRun }) => {
    const sdcpn = example.petriNetDefinition;

    it("has no composition error or warning", () => {
      expect(
        checkComposition(sdcpn).filter(({ severity }) => severity !== "info"),
      ).toEqual([]);
    });

    it("runs to the outcome the example describes", () => {
      expectAfterRun(run(sdcpn, seconds));
    });
  },
);

it("runs the wind farm with either crew behind the same net", () => {
  const { petriNetDefinition } = windFarmMaintenance;
  const counts = run(
    {
      ...petriNetDefinition,
      implementations: [
        bind("component__repair_crew", "component__contractors"),
      ],
    },
    40,
  );

  expect(
    counts.place__running! +
      counts.place__failed! +
      counts["instance__crew::place__contractors__assigned"]!,
  ).toBe(20);
});
