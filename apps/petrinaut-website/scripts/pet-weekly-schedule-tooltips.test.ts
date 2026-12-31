import { expect, it } from "vitest";

import {
  buildNetVisualizerContext,
  interpretViewHir,
  ViewElementValue,
} from "@hashintel/petrinaut-core";
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { compileAnimatedScene } from "../../../libs/@hashintel/petrinaut/src/ui/plugins/optional/animated-scene-plugin/compile";
import { buildDrawList } from "../../../libs/@hashintel/petrinaut/src/ui/plugins/optional/animated-scene-plugin/draw-list";
import { readSceneNodes } from "../../../libs/@hashintel/petrinaut/src/ui/plugins/optional/animated-scene-plugin/scene";
import { loadExample } from "../src/examples/catalog";

const { definition } = await loadExample("pet-weekly-schedule");
const context = buildNetVisualizerContext(definition);
const views = new Map(
  await Promise.all(
    definition.visualizers!.map(async ({ name, code }) => {
      const result = await compileAnimatedScene(code, {
        net: { ...context, transitions: [] },
        lowerView: (source, language) =>
          Promise.resolve(lowerVisualizerToHir(source, context, language)),
      });
      if (!result.ok) {
        throw new Error(`${name}: ${JSON.stringify(result.diagnostics)}`);
      }
      return [name, result.compiled.view] as const;
    }),
  ),
);

type Marking = Record<string, Record<string, number>[]>;

/** Every tooltip a view has for the tokens given, without repeats. */
const tooltipsOf = (name: string, marking: Marking): string[] => {
  const root = interpretViewHir(views.get(name)!, {
    places: Object.fromEntries(
      definition.places.map((place) => {
        const tokens = marking[place.name] ?? [];
        return [place.name, { tokens, count: tokens.length }];
      }),
    ),
    parameters: {},
    width: 1600,
    height: 900,
  });
  if (!(root instanceof ViewElementValue)) {
    throw new Error("Expected a scene");
  }
  const { solids, models } = buildDrawList(readSceneNodes(root.children));
  return [
    ...new Set(
      [...solids, ...models].flatMap(({ tooltip }) =>
        tooltip ? [tooltip.text] : [],
      ),
    ),
  ];
};

const tooltipOf = (name: string, title: string, marking: Marking) =>
  tooltipsOf(name, marking).find((tooltip) => tooltip.startsWith(title));

/** Order 7, orange, the third batch: two of its five truckloads are filled. */
const job = { left: 1, order: 7, drink: 1, todo: 3, done: 2, run: 3, rest: 1 };

it.each<[string, Marking, string]>([
  [
    "running",
    { FillerRunning: [job] },
    "Filler\nOrder 7: Orange\nRunning, truckload 3 of 5",
  ],
  [
    "between its last truckload and the end of the order",
    { FillerRunning: [{ ...job, todo: 0, done: 5 }] },
    "Filler\nOrder 7: Orange\nRunning, truckload 5 of 5",
  ],
  [
    "changing over",
    { FillerChanging: [{ ...job, todo: 5, done: 0 }] },
    "Filler\nStopped: change of drink\nNext is order 7: Orange",
  ],
  [
    "broken down",
    { FillerStopped: [job] },
    "Filler\nOrder 7: Orange\nStopped: under repair",
  ],
  [
    "part-filled at night",
    { FillerPaused: [job], LineClosed: [{ left: 4 }] },
    "Filler\nOrder 7: Orange\nStopped: closed for the night",
  ],
  [
    "idle at night",
    { FillerIdle: [job], LineClosed: [{ left: 4 }] },
    "Filler\nStopped: closed for the night",
  ],
  [
    "idle while syrup is mixing",
    {
      FillerIdle: [job],
      SyrupForOrder: [{ left: 0.5, order: 8, drink: 0, run: 3 }],
      OrdersToMake: [{ order: 9 }],
    },
    "Filler\nWaiting for the next order's syrup",
  ],
  [
    "idle with orders left and no syrup under way",
    { FillerIdle: [job], OrdersToMake: [{ order: 8 }] },
    "Filler\nWaiting for sugar for the next order",
  ],
  ["done", { FillerIdle: [job] }, "Filler\nNo more orders to fill"],
  [
    "not started, as when the example opens",
    { OrdersToMake: [{ order: 1 }] },
    "Filler\nNot started",
  ],
])("says why the filler is %s", (_state, marking, text) => {
  expect(tooltipOf("Factory", "Filler", marking)).toBe(text);
});

it.each(["Factory", "Intake"])(
  "lists in %s what the syrup tanks hold, without saying which holds what",
  (view) => {
    const syrup = { left: 0.51, order: 9, drink: 3, run: 3 };
    const tanksWith = (marking: Marking) =>
      tooltipsOf(view, marking).filter((tooltip) =>
        tooltip.startsWith("Syrup tank"),
      );
    expect(tanksWith({ FillerStopped: [job], SyrupForOrder: [syrup] })).toEqual(
      [
        "Syrup tanks\nOrder 7: Orange, in use by the filler\nOrder 9: Sugar-free, ready in 31 min",
      ],
    );
    // No syrup runs while the filler changes over.
    expect(tanksWith({ FillerChanging: [job] })).toEqual([
      "Syrup tanks\nOrder 7: Orange, next in the filler",
    ]);
    // The filler gave back the tank of its last order.
    expect(
      tanksWith({ FillerIdle: [job], SyrupForOrder: [{ ...syrup, left: 0 }] }),
    ).toEqual(["Syrup tanks\nOrder 9: Sugar-free, ready"]);
    expect(tanksWith({ FillerIdle: [job] })).toEqual([
      "Syrup tanks\nBoth empty",
    ]);
  },
);

it("names the order at each stage, not the one in the filler", () => {
  const tooltips = tooltipsOf("Factory", {
    FillerRunning: [job],
    BottlesAtLabeller: [{ left: 0.03, order: 6, drink: 0, number: 2 }],
    PalletAtWrapper: [{ left: 0.02, order: 5, drink: 2, number: 4 }],
  });
  expect(tooltips).toEqual(
    expect.arrayContaining([
      "Labeller\nOrder 6: Cola",
      "Palletiser\nWaiting for bottles",
      "Pallet wrapper\nOrder 5: Lemonade",
    ]),
  );
});

it("follows a load from the wrapper onto the truck", () => {
  const load = { order: 5, drink: 2, number: 4 };
  const textsOf = (marking: Marking) =>
    tooltipsOf("Factory", marking).filter((tooltip) =>
      /^(Pallet|Truck)\b/.test(tooltip),
    );
  // It stands on the wrapper while another is stacked.
  expect(
    textsOf({
      PalletsAtPickup: [load],
      PalletAtPalletiser: [{ left: 0.05, order: 6, drink: 0, number: 1 }],
    }),
  ).toContain("Pallet wrapper\nOrder 5: Lemonade\nWrapped, ready for pickup");
  const docked = textsOf({ TrucksAtDock: [{ ...load, left: 0.005 }] });
  expect(docked).toHaveLength(3);
  expect(docked).toEqual(
    expect.arrayContaining([
      "Pallet wrapper\nWaiting for a pallet",
      "Pallet\nOrder 5: Lemonade",
      "Truck\nOrder 5: Lemonade",
    ]),
  );
});

it("says when the empty tanker is leaving the bay", () => {
  const tankerText = (left: number, load: number) =>
    tooltipOf("Intake", "Sugar tanker", { SugarTankerAtBay: [{ left, load }] });
  expect(tankerText(0.05, 25)).toBe("Sugar tanker\nAt the bay");
  expect(tankerText(0.08, 0)).toBe("Sugar tanker\nAt the bay");
  expect(tankerText(0.03, 0)).toBe("Sugar tanker\nLeaving");
});

it("has something to say in every view", () => {
  expect(
    [...views.keys()].filter((name) => tooltipsOf(name, {}).length === 0),
  ).toEqual([]);
});
