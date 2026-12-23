import { Color } from "three";
import { expect, it } from "vitest";

import {
  buildNetVisualizerContext,
  createMonteCarloSimulator,
} from "@hashintel/petrinaut-core";
import { compileHirArtifacts } from "@hashintel/petrinaut-core/hir";
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { compileAnimatedScene } from "../plugins/optional/animated-scene-plugin/compile";
import { readSceneState } from "../plugins/optional/animated-scene-plugin/read-scene-state";
import { SceneMotion } from "../plugins/optional/animated-scene-plugin/scene-motion";
import { petBottlingLineNet } from "./pet-bottling-line-net";

import type { TokenRecord } from "@hashintel/petrinaut-core";

const compileLine = async () => {
  const net = petBottlingLineNet("/models/test");
  const { places, parameters } = buildNetVisualizerContext(net);
  const compiled = await compileAnimatedScene(
    net.visualizers?.[0]?.code ?? "",
    {
      net: {
        places,
        parameters,
        transitions: net.transitions.map(({ name }) => name),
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
  if (!compiled.ok) {
    throw new Error(JSON.stringify(compiled.diagnostics));
  }
  expect(compiled.warnings).toEqual([]);

  return (
    place: string,
    clock: number,
    bottles: { id: bigint; entered: number }[],
  ) => {
    const { state, duplicateKeys } = readSceneState(
      compiled.compiled.view,
      {
        places: Object.fromEntries(
          net.places.map(({ name }) => {
            const tokens = name === place ? bottles : [];
            return [
              name,
              { count: name === "Clock" ? clock + 1 : tokens.length, tokens },
            ];
          }),
        ),
        parameters: { bottles_per_hour: 24000 },
        width: 800,
        height: 500,
      },
      [],
      (css) => new Color(css),
    );
    expect(duplicateKeys).toEqual([]);
    return state;
  };
};

it("transfers the bottle ID and admission index to the capper", () => {
  const net = petBottlingLineNet("/models/test");
  const clock = net.places.find(({ name }) => name === "Clock")!;
  const filling = net.places.find(({ name }) => name === "Filling")!;
  const capping = net.places.find(({ name }) => name === "Capping")!;
  const bottle = { id: 0x123456789abcdef0123456789abcdef0n, entered: 12 };
  let received: TokenRecord[] = [];

  const simulator = createMonteCarloSimulator({
    sdcpn: net,
    hirArtifacts: compileHirArtifacts(net).artifacts,
    runCount: 1,
    seed: 7,
    dt: 0.01,
    maxTime: 0.01,
    // Stop new arrivals so only Transfer can fire at pocket 47.
    parameterValues: { bottles_per_hour: "0" },
    initialMarking: {
      [clock.id]: 1 + bottle.entered + 47,
      [filling.id]: [bottle],
    },
    metrics: [
      {
        observeFrame: ({ forEachRunFrame }) => {
          forEachRunFrame(({ frame }) => {
            received = frame.getPlaceTokens(capping);
          });
        },
      },
    ],
  });
  simulator.advanceAll();
  expect(simulator.getRunSnapshot(0).placeTokenCounts[filling.id]).toBe(0);
  expect(received).toEqual([bottle]);
});

it("keeps a filled bottle on the tangent when it changes wheels", async () => {
  const sceneAt = await compileLine();
  const bottleAt = (place: string, age: number) => {
    const state = sceneAt(place, 12 + age, [{ id: 37n, entered: 12 }]);
    const bottle = state.keyed.find(({ key }) => key === 37n);
    if (bottle?.node.kind !== "group") {
      throw new Error("Bottle lost its identity");
    }
    return {
      position: bottle.pose.position.toArray(),
      parts: bottle.node.children.map((child) =>
        child.kind === "model" ? [child.name, child.scale[1]] : child.kind,
      ),
    };
  };

  const tangent = bottleAt("Filling", 47);
  expect(tangent.position).toEqual([
    expect.closeTo(1.85, 8),
    1.162,
    expect.closeTo(0, 8),
  ]);
  expect(tangent.parts).toContainEqual(["fill", 1]);
  expect(tangent.parts).not.toContainEqual(["cap", 1]);
  expect(bottleAt("Capping", 47)).toEqual(tangent);
  expect(bottleAt("Capping", 49).parts).toContainEqual(["cap", 1]);
  expect(bottleAt("Filling", 27).parts).toContainEqual(["fill", 0.15]);
});

it.each([0.15, 0.016, 0])(
  "keeps bottles separate when indexing %s seconds apart",
  async (interval) => {
    const sceneAt = await compileLine();
    const motion = new SceneMotion();
    const infeed = (count: number) =>
      sceneAt(
        "Infeed",
        count,
        Array.from({ length: count }, (_, index) => ({
          id: BigInt(index + 1),
          entered: index + 1,
        })),
      );
    motion.settle(infeed(1));
    motion.follow(infeed(2), ["Index"]);
    motion.advance(interval);
    motion.follow(infeed(3), ["Index"]);
    for (let frame = 0; frame <= 12; frame++) {
      const bottles = motion
        .scene()
        .nodes.filter((node) => node.kind === "group");
      expect(bottles).toHaveLength(3);
      for (const [index, bottle] of bottles.entries()) {
        const next = bottles[index + 1];
        if (next) {
          // The bottle mesh is 66 mm across at its widest point.
          expect(bottle.position[0] - next.position[0]).toBeGreaterThanOrEqual(
            0.033 * (bottle.scale[0] + next.scale[0]),
          );
        }
      }
      motion.advance(0.01);
    }
  },
);
