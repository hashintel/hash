import { expect, it } from "vitest";

import { buildNetVisualizerContext } from "@hashintel/petrinaut-core";
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { compileAnimatedScene } from "../../../../libs/@hashintel/petrinaut/src/ui/plugins/optional/animated-scene-plugin/compile";
import { readSceneState } from "../../../../libs/@hashintel/petrinaut/src/ui/plugins/optional/animated-scene-plugin/read-scene-state";
import { SceneMotion } from "../../../../libs/@hashintel/petrinaut/src/ui/plugins/optional/animated-scene-plugin/scene-motion";
import { loadExample } from "../../src/examples/catalog";

const { definition } = await loadExample("pet-labeller-outage");
const { places, parameters } = buildNetVisualizerContext(definition);
const result = await compileAnimatedScene(
  definition.visualizers?.[0]?.code ?? "",
  {
    net: {
      places,
      parameters,
      transitions: definition.transitions.map(({ name }) => name),
    },
    lowerView: (code, language) =>
      Promise.resolve(
        lowerVisualizerToHir(
          code,
          { surface: "visualizer", subject: "net", places, parameters },
          language,
        ),
      ),
  },
);
if (!result.ok) {
  throw new Error(JSON.stringify(result.diagnostics));
}
const { view } = result.compiled;

// Feed the real visualizer just the 73 delivery pockets, oldest first.
const delivery = (sent: number, fired: string[]) => {
  const bottles = Array.from({ length: 73 }, (_, index) => ({
    id: BigInt(sent + index + 1),
    entered: sent - 335 + index,
  }));
  const { state, duplicateKeys } = readSceneState(
    view,
    {
      places: Object.fromEntries(
        definition.places.map(({ name }) => {
          const tokens = name === "Delivery" ? bottles : [];
          return [
            name,
            { tokens, count: name === "Sent" ? sent : tokens.length },
          ];
        }),
      ),
      parameters: { outage_seconds: 120, inflow_bph: 24000 },
      width: 800,
      height: 500,
    },
    fired,
    () => {
      throw new Error("Expected only models and groups on moving tracks");
    },
  );
  expect(duplicateKeys).toEqual([]);
  return state;
};

it.each([0, 0.04, 0.08, 0.15])(
  "keeps both arrivals clear when Index repeats after %s seconds",
  (interval) => {
    const motion = new SceneMotion();
    motion.settle(delivery(0, []));
    motion.follow(delivery(1, ["Index"]), ["Index"]);
    if (interval > 0) motion.advance(interval);
    motion.follow(delivery(2, ["Index"]), ["Index"]);
    for (const seconds of [0, 0.045, 0.045]) {
      motion.advance(seconds);
      const bottles = motion
        .scene()
        .nodes.filter(
          (node) =>
            node.kind === "group" &&
            node.children.some(
              (child) => child.kind === "model" && child.name === "bottle",
            ),
        );
      expect(bottles).toHaveLength(73);
      let minimum = Infinity;
      for (const [index, bottle] of bottles.entries()) {
        for (const other of bottles.slice(index + 1)) {
          minimum = Math.min(
            minimum,
            Math.hypot(
              bottle.position[0] - other.position[0],
              bottle.position[2] - other.position[2],
            ),
          );
        }
      }
      expect(minimum).toBeGreaterThanOrEqual(0.066);
    }
  },
);
