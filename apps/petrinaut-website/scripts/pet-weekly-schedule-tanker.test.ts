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

const drawTanker = (
  place: "SugarTankerClose" | "SugarTankerAtBay",
  left: number,
  load = 25,
) => {
  const tokensByPlace: Record<string, Record<string, number>[]> = {
    [place]: [{ left, load }],
    SugarSilo: [{ tonnes: 2, coming: load, usable_at: 0 }],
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
  const { models } = buildDrawList(readSceneNodes(root.children));
  return {
    position: models.find(({ name }) => name === "Tanker")?.matrix.elements[12],
    hose: models.some(({ name }) => name === "Hose"),
  };
};

const tankerPosition = (...args: Parameters<typeof drawTanker>) =>
  drawTanker(...args).position;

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

it("drives the empty tanker back to the road before the net removes it", () => {
  const docked = tankerPosition("SugarTankerAtBay", 0.25)!;
  const gap = (left: number, load: number) =>
    docked - tankerPosition("SugarTankerAtBay", left, load)!;

  // It stays connected through every delivery, however little is left.
  expect(gap(0, 1)).toBeCloseTo(0);
  expect(drawTanker("SugarTankerAtBay", 0, 1).hose).toBe(true);

  // The net holds an empty tanker for five minutes, counting down from 1/12 h.
  expect(gap(1 / 12, 0)).toBeCloseTo(0);
  expect(drawTanker("SugarTankerAtBay", 1 / 12, 0).hose).toBe(true);
  expect(gap(0, 0)).toBeCloseTo(56);
  // The fixed-step solver overshoots zero before the net removes the tanker.
  expect(gap(-0.0057, 0)).toBeCloseTo(56);

  let previous = 0;
  for (let step = 0; step <= 100; step++) {
    const left = (1 - step / 100) / 12;
    const distance = gap(left, 0);
    expect(distance).toBeGreaterThanOrEqual(previous);
    if (distance > 0) {
      expect(drawTanker("SugarTankerAtBay", left, 0).hose).toBe(false);
    }
    previous = distance;
  }
});
