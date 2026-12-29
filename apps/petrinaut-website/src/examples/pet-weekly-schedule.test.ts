import { expect, it } from "vitest";

import {
  compileScenario,
  indexCompositionState,
} from "@hashintel/petrinaut-core";
import { compilePetrinautModel } from "@hashintel/petrinaut-core/compiled-model";

import { loadExample, loadExampleRuntime } from "./catalog";

const [{ definition }, runtime] = await Promise.all([
  loadExample("pet-weekly-schedule"),
  loadExampleRuntime("pet-weekly-schedule"),
]);

it("reads the production line and dispatch from the same places as their components", () => {
  const composition = indexCompositionState(definition);
  for (const [componentName, places] of Object.entries({
    SugarDelivery: ["SugarTankerClose", "SugarTankerAtBay", "SugarSilo"],
    Filling: [
      "FillerRunning",
      "FillerChanging",
      "FillerStopped",
      "FillerPaused",
      "FilledBottles",
    ],
    Packaging: [
      "FilledBottles",
      "BottlesAtLabeller",
      "PalletAtPalletiser",
      "PalletAtWrapper",
      "PalletsAtPickup",
    ],
    Dispatch: ["PalletsAtPickup", "TrucksAtDock"],
  })) {
    const instance = definition.componentInstances!.find(
      (item) => item.name === componentName,
    )!;
    const component = definition.components!.find(
      (item) => item.id === instance.component.id,
    )!;
    for (const name of places) {
      const port = component.places.find((place) => place.name === name)!;
      const root = definition.places.find((place) => place.name === name)!;
      expect(composition.flatPlaceId([instance.id], port.id), name).toBe(
        root.id,
      );
    }
  }
});

const model = compilePetrinautModel({ sdcpn: definition });
const bay = definition.places.find(
  (place) => place.name === "SugarTankerAtBay",
)!;

it.each([
  { name: "LateSugarOriginalPlan", met: 3, broken: 2 },
  { name: "LateSugarSLAOrdersFirst", met: 5, broken: 0 },
])(
  "preserves the delivery and Friday outcomes for $name",
  ({ name, met, broken }) => {
    const scenario = definition.scenarios!.find((item) => item.name === name)!;
    const inputs = compileScenario(
      scenario,
      runtime.scenarioHirById[scenario.id]!,
      definition.parameters,
      definition.places,
      definition.types,
    );
    if (!inputs.ok) {
      throw new Error(JSON.stringify(inputs.errors));
    }
    const { initialState, parameterValues } = inputs.result;
    const simulate = (maxTime: number) =>
      model.simulate({
        initialMarking: initialState,
        parameterValues,
        seed: 42,
        maxTime,
        simulator: { id: "js-adaptive", parameters: { tolerance: 1e-6 } },
        metrics: ["CasesOnTime", "SLAsMet", "SLAsBroken"],
      });
    // Changing the order can change which random draw the tanker gets, even
    // with the same seed. Both reference plans receive it at 09:19 on Thursday.
    expect(simulate(75 + 19 / 60).finalPlaceTokenCounts[bay.id]).toBe(0);
    expect(simulate(75 + 20 / 60).finalPlaceTokenCounts[bay.id]).toBe(1);

    const result = simulate(107);
    expect(result.finalTime).toBe(107);
    expect(result.metrics).toMatchObject({
      CasesOnTime: 86112,
      SLAsMet: met,
      SLAsBroken: broken,
    });
  },
);

it("penalizes an SLA order still open past its deadline at the Friday cutoff", () => {
  const scenario = definition.scenarios!.find(
    (item) => item.name === "LateSugarSLAOrdersFirst",
  )!;
  const inputs = compileScenario(
    scenario,
    runtime.scenarioHirById[scenario.id]!,
    definition.parameters,
    definition.places,
    definition.types,
  );
  if (!inputs.ok) {
    throw new Error(JSON.stringify(inputs.errors));
  }
  const openOrders = definition.places.find(
    (place) => place.name === "OpenOrders",
  )!;
  const simulate = (due: number) =>
    model.simulate({
      initialMarking: {
        ...inputs.result.initialState,
        [openOrders.id]: [
          { order: 999, drink: 0, pallets: 26, due, sla: 1, gone: 0 },
        ],
      },
      parameterValues: inputs.result.parameterValues,
      seed: 42,
      maxTime: 107,
      simulator: { id: "js-adaptive", parameters: { tolerance: 1e-6 } },
      metrics: ["CasesOnTime", "SLAsBroken", "CasesMinusSLAPenalty"],
    });

  const overdue = simulate(106);
  expect(overdue.finalPlaceTokenCounts[openOrders.id]).toBe(1);
  expect(overdue.metrics).toMatchObject({
    SLAsBroken: 1,
    CasesMinusSLAPenalty: overdue.metrics.CasesOnTime! - 50_000,
  });

  expect(simulate(108).metrics.SLAsBroken).toBe(0);
});

it("opens on the late-sugar plan, also where no scenario is chosen", () => {
  expect(definition.scenarios![0]!.name).toBe("LateSugarOriginalPlan");
});
