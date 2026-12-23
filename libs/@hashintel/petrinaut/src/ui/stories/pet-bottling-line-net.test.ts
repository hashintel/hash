import { Color } from "three";
import { expect, it } from "vitest";

import { buildNetVisualizerContext } from "@hashintel/petrinaut-core";
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { compileAnimatedScene } from "../plugins/optional/animated-scene-plugin/compile";
import { readSceneState } from "../plugins/optional/animated-scene-plugin/read-scene-state";
import { petBottlingLineNet } from "./pet-bottling-line-net";

it("keeps a filled bottle on the tangent when it changes wheels", async () => {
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

  const bottleAt = (place: string, age: number) => {
    const { state, duplicateKeys } = readSceneState(
      compiled.compiled.view,
      {
        places: Object.fromEntries(
          net.places.map(({ name }) => {
            const tokens = name === place ? [{ id: 37n, entered: 12 }] : [];
            return [
              name,
              { count: name === "Clock" ? 13 + age : tokens.length, tokens },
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
  expect(bottleAt("Capping", 47)).toEqual(tangent);
});
