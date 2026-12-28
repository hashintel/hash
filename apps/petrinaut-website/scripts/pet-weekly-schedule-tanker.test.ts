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
  if (!(root instanceof ViewElementValue)) {
    throw new Error("Expected a scene");
  }
  const tanker = buildDrawList(readSceneNodes(root.children)).models.find(
    ({ name }) => name === "Tanker",
  );
  return tanker?.matrix.elements[12];
};

it("backs the tanker in and stops it where the net docks it", () => {
  const docked = tankerPosition("SugarTankerAtBay", 0.25)!;
  expect(tankerPosition("SugarTankerClose", 1.5)).toBeUndefined();

  const gap = (left: number) =>
    docked - tankerPosition("SugarTankerClose", left)!;
  // It starts outside the hall, beyond the gate, and is almost there just
  // before docking.
  expect(gap(0.49)).toBeGreaterThan(50);
  expect(gap(0.25)).toBeGreaterThan(5);
  expect(gap(0.25)).toBeLessThan(40);
  expect(gap(0.02)).toBeGreaterThan(0);
  expect(gap(0.02)).toBeLessThan(0.5);
  expect(gap(0)).toBeCloseTo(0);
});
