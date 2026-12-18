import { Color } from "three";
import { describe, expect, it } from "vitest";

import {
  buildNetVisualizerContext,
  parseSDCPNFile,
  serializeSDCPN,
} from "@hashintel/petrinaut-core";
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { animatedScenePlugin } from "../plugins/optional/animated-scene-plugin";
import { compileAnimatedScene } from "../plugins/optional/animated-scene-plugin/compile";
import { readSceneState } from "../plugins/optional/animated-scene-plugin/read-scene-state";
import { factoryLineNet } from "./factory-line-net";

import type { ViewPlaces } from "@hashintel/petrinaut-core";

const net = factoryLineNet();
const [floor] = net.visualizers ?? [];

/** The scene's code, read as the editor reads it for the plugin. */
const compileFloor = () => {
  const { places, parameters } = buildNetVisualizerContext(net);
  return compileAnimatedScene(floor?.code ?? "", {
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
  });
};

/** A state of the line: the ids of the parts each place holds, all of them raw. */
const stateOf = (held: Record<string, readonly bigint[]>): ViewPlaces => {
  const places = Object.create(null) as Record<string, ViewPlaces[string]>;
  for (const { name } of net.places) {
    const ids = held[name] ?? [];
    places[name] = {
      count: ids.length,
      tokens: ids.map((id) => ({ id, finish: "raw", blue: 0 })),
    };
  }
  return places;
};

describe("the Animated Factory Line", () => {
  it("is a file the editor reads back, with the plugin its floor names", () => {
    const file = serializeSDCPN({
      petriNetDefinition: net,
      title: "Animated Factory Line",
      format: "json",
    });

    const parsed = parseSDCPNFile(JSON.parse(file) as unknown);

    // A file names its objects, so their ids are not the ones written here.
    expect(parsed).toMatchObject({
      ok: true,
      sdcpn: {
        visualizers: [
          {
            name: "FactoryFloor",
            plugin: "hash.animated-scene",
            code: floor?.code,
          },
        ],
      },
    });
  });

  it("names the plugin that draws its floor", () => {
    expect(floor?.plugin).toBe(animatedScenePlugin.manifest.id);
  });

  it("draws its floor with code the plugin reads without a remark", async () => {
    expect(await compileFloor()).toMatchObject({ ok: true, diagnostics: [] });
  });

  it("draws every part once, where its place is on the floor", async () => {
    const compiled = await compileFloor();
    if (!compiled.ok) {
      throw new Error("The floor does not compile.");
    }

    const { state, duplicateKeys } = readSceneState(
      compiled.program.view,
      {
        places: stateOf({ Inbound: [1n, 2n], Pressing: [3n], Scrap: [4n, 5n] }),
        parameters: {},
        width: 800,
        height: 500,
      },
      ["LoadPress"],
      (css) => new Color(css),
    );

    expect(duplicateKeys).toEqual([]);
    const positions = new Map(
      state.keyed.map(({ key, pose }) => [key, pose.position.toArray()]),
    );
    // The inbound dock is a row, the press holds one, the scrap bin is a pile.
    expect(positions.get(1n)).toEqual([-3.7, 0.94, -2.4]);
    expect(positions.get(2n)?.[0]).toBeCloseTo(-4.55);
    expect(positions.get(3n)).toEqual([-2.3, 0.94, -2.4]);
    expect(positions.get(5n)?.[1]).toBeCloseTo(0.44);
    // The press is down on its part, and waits for the part to arrive.
    expect(positions.get("press-head")?.[1]).toBe(1.58);
    expect(
      state.keyed.find(({ key }) => key === "press-head")?.move,
    ).toMatchObject({ duration: 0.2, delay: 0.45 });
  });
});
