import { expect, it } from "vitest";

import {
  buildNetVisualizerContext,
  interpretViewHir,
} from "@hashintel/petrinaut-core";
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { compileAnimatedScene } from "../../../libs/@hashintel/petrinaut/src/ui/plugins/optional/animated-scene-plugin/compile";
import { buildDrawList } from "../../../libs/@hashintel/petrinaut/src/ui/plugins/optional/animated-scene-plugin/draw-list";
import { readSceneNodes } from "../../../libs/@hashintel/petrinaut/src/ui/plugins/optional/animated-scene-plugin/scene";
import { loadExample } from "../src/examples/catalog";

const { definition } = await loadExample("pet-weekly-schedule");
const context = buildNetVisualizerContext(definition);
const result = await compileAnimatedScene(
  definition.visualizers!.find(({ name }) => name === "Intake")!.code,
  {
    net: { ...context, transitions: [] },
    lowerView: (code, language) =>
      Promise.resolve(lowerVisualizerToHir(code, context, language)),
  },
);
if (!result.ok) {
  throw new Error(JSON.stringify(result.diagnostics));
}
const { view } = result.compiled;

const tankerPosition = (
  place: "SugarTankerClose" | "SugarTankerAtBay",
  left: number,
) => {
  const tokensByPlace: Record<string, Record<string, number>[]> = {
    [place]: [{ left, load: 25 }],
    SugarSilo: [{ tonnes: 2, coming: 25, usable_at: 0 }],
  };
  const root = interpretViewHir(view, {
    places: Object.fromEntries(
      definition.places.map(({ name }) => {
        const tokens = tokensByPlace[name] ?? [];
        return [name, { tokens, count: tokens.length }];
      }),
    ),
    parameters: {},
    width: 1600,
    height: 900,
  });
  const tanker = buildDrawList(readSceneNodes(root.children)).models.find(
    ({ name }) => name === "Tanker",
  );
  return tanker?.matrix.elements[12];
};

it("backs the tanker in and stops it where the net docks it", () => {
  const docked = tankerPosition("SugarTankerAtBay", 0.25)!;
  expect(tankerPosition("SugarTankerClose", 1.5)).toBeUndefined();

  const gaps = [0.49, 0.3, 0.1, 0.02, 0].map(
    (left) => docked - tankerPosition("SugarTankerClose", left)!,
  );
  expect(gaps).toEqual(gaps.toSorted((a, b) => b - a));
  // It starts outside the hall, beyond the gate.
  expect(gaps[0]).toBeGreaterThan(50);
  expect(gaps.at(-1)).toBeCloseTo(0);
});
