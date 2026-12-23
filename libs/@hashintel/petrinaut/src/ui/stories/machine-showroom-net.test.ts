import { Color } from "three";
import { describe, expect, it } from "vitest";

import { buildNetVisualizerContext } from "@hashintel/petrinaut-core";
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { animatedScenePlugin } from "../plugins/optional/animated-scene-plugin";
import { compileAnimatedScene } from "../plugins/optional/animated-scene-plugin/compile";
import { readSceneState } from "../plugins/optional/animated-scene-plugin/read-scene-state";
import { SceneMotion } from "../plugins/optional/animated-scene-plugin/scene-motion";
import { machineShowroomNet } from "./machine-showroom-net";

import type { SceneNode } from "../plugins/optional/animated-scene-plugin/scene";
import type { MachineShowroomModels } from "./machine-showroom-net";
import type { ViewPlaces } from "@hashintel/petrinaut-core";

const models: MachineShowroomModels = {
  tank: "/models/tank.glb",
  level: "/models/level.glb",
  frame: "/models/frame.glb",
  belt: "/models/belt.glb",
  guardLeft: "/models/guard-left.glb",
  guardRight: "/models/guard-right.glb",
  head: "/models/head.glb",
  bottle: "/models/bottle.glb",
  fill: "/models/fill.glb",
};

const net = machineShowroomNet(models);
const [showroom] = net.visualizers ?? [];

/** The scene's code, read as the editor reads it for the plugin. */
const compileShowroom = () => {
  const { places, parameters } = buildNetVisualizerContext(net);
  return compileAnimatedScene(showroom?.code ?? "", {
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

/**
 * A state of the line: the ids of the bottles in each place that holds
 * bottles, and the count of each place that holds none.
 */
const stateOf = (
  held: Record<string, readonly bigint[] | number>,
): ViewPlaces => {
  const places = Object.create(null) as Record<string, ViewPlaces[string]>;
  for (const { name } of net.places) {
    const tokens = held[name] ?? 0;
    places[name] =
      typeof tokens === "number"
        ? { count: tokens, tokens: [] }
        : { count: tokens.length, tokens: tokens.map((id) => ({ id })) };
  }
  return places;
};

const sceneIn = async (places: ViewPlaces) => {
  const compiled = await compileShowroom();
  if (!compiled.ok) {
    throw new Error("The showroom does not compile.");
  }
  const { state, duplicateKeys } = readSceneState(
    compiled.compiled.view,
    { places, parameters: {}, width: 800, height: 500 },
    [],
    (css) => new Color(css),
  );
  expect(duplicateKeys).toEqual([]);
  return state;
};

/** The keyed nodes of the scene in `places`, by their key. */
const keyedIn = async (places: ViewPlaces) =>
  new Map((await sceneIn(places)).keyed.map((keyed) => [keyed.key, keyed]));

/** The models a bottle's group holds, by name, with how tall each is drawn. */
const heldBy = (node: SceneNode | undefined) =>
  node?.kind === "group"
    ? node.children.map((child) =>
        child.kind === "model" ? [child.name, child.scale[1]] : [child.kind],
      )
    : null;

/** Compare neighbours in belt order, not sorted by their current position. */
const expectSeparate = (bottles: Extract<SceneNode, { kind: "group" }>[]) => {
  const bottleRadius = 0.0385;
  for (const [index, bottle] of bottles.entries()) {
    const ahead = bottles[index - 1];
    if (ahead) {
      const clearance = bottleRadius * (ahead.scale[0] + bottle.scale[0]);
      expect(ahead.position[0] - bottle.position[0]).toBeGreaterThanOrEqual(
        clearance,
      );
    }
  }
};

describe("the Machine Showroom", () => {
  it("keeps bottles separate when several enter or leave in one frame", async () => {
    const motion = new SceneMotion();
    motion.settle(await sceneIn(stateOf({ Outfeed: [1n, 2n] })));
    motion.follow(await sceneIn(stateOf({ Infeed: [3n, 4n] })), [
      "Feed",
      "Collect",
    ]);

    for (let frame = 0; frame < 25; frame++) {
      const bottles = motion
        .scene()
        .nodes.filter((node) => node.kind === "group");
      expect(bottles).toHaveLength(4);
      expectSeparate(bottles);
      motion.advance(0.016);
    }
  });

  it("clears the rims even when discharge starts before the heads finish rising", async () => {
    const motion = new SceneMotion();
    const row = [1n, 2n, 3n, 4n, 5n, 6n];
    motion.settle(await sceneIn(stateOf({ Dosing: row, Poured: 6 })));
    motion.follow(await sceneIn(stateOf({ Filled: row })), ["Raise"]);
    motion.follow(
      await sceneIn(stateOf({ Filled: row.slice(1), Outfeed: [1n] })),
      ["Discharge"],
    );
    motion.advance(0.016);
    const { nodes } = motion.scene();
    const heads = nodes.filter(
      (node) => node.kind === "model" && node.name === "head",
    );
    expect(heads).toHaveLength(6);
    const leading = nodes.find((node) => node.kind === "group");
    expect(leading?.position[0]).toBeGreaterThan(0.4);
    // The bottle mesh stands 213 mm above the deck.
    for (const head of heads) {
      expect(head.position[1]).toBeGreaterThan(0.86 + 0.213);
    }
  });

  it("keeps the row in order through rapid discharges, collection and indexing", async () => {
    const motion = new SceneMotion();
    motion.settle(
      await sceneIn(stateOf({ Infeed: [4n, 5n], Filled: [1n, 2n, 3n] })),
    );
    motion.follow(
      await sceneIn(
        stateOf({ Infeed: [4n, 5n], Filled: [2n, 3n], Outfeed: [1n] }),
      ),
      ["Discharge"],
    );
    motion.advance(0.016);
    motion.follow(
      await sceneIn(
        stateOf({ Infeed: [5n], AtHeads: [4n], Filled: [3n], Outfeed: [2n] }),
      ),
      ["Collect", "Discharge", "Index"],
    );
    motion.advance(0.016);
    motion.follow(
      await sceneIn(stateOf({ AtHeads: [4n, 5n], Outfeed: [2n, 3n] })),
      ["Index", "Discharge"],
    );

    // Tracks retain insertion order. Check the separation along the belt
    // until the first bottle exits.
    for (let frame = 0; frame < 23; frame++) {
      motion.advance(0.016);
      const bottles = motion
        .scene()
        .nodes.filter((node) => node.kind === "group");
      expect(bottles).toHaveLength(5);
      const infeed = bottles.slice(0, 2);
      const filled = bottles.slice(2);
      expectSeparate([...filled, ...infeed]);
    }
  });

  it("names the plugin that draws it", () => {
    expect(showroom?.plugin).toBe(animatedScenePlugin.manifest.id);
  });

  it("is drawn with code the plugin reads without a remark, from the files it is given", async () => {
    const compiled = await compileShowroom();

    expect(compiled).toMatchObject({ ok: true, warnings: [] });
    expect(compiled.ok && Object.fromEntries(compiled.compiled.models)).toEqual(
      models,
    );
  });

  it("shows how full the tank and a row of bottles are by the height of what is in them", async () => {
    // A quarter of the tank, and half the pours of the row under the heads.
    const keyed = await keyedIn(
      stateOf({ Tank: 6, Poured: 3, Dosing: [1n, 2n, 3n, 4n, 5n, 6n] }),
    );

    expect(keyed.get("tank-level")?.pose.scale.toArray()).toEqual([1, 0.25, 1]);
    // The heads are down on the row, and the row stands under them.
    expect(keyed.get("head-0")?.pose.position.y).toBe(1.075);
    expect(keyed.get(1n)?.pose.position.x).toBeCloseTo(0.4);
    expect(keyed.get(6n)?.pose.position.x).toBeCloseTo(-0.4);
    expect(heldBy(keyed.get(6n)?.node)).toEqual([
      ["bottle", 1],
      ["fill", 0.5],
    ]);
  });

  it("draws no level in an empty tank, and stands a waiting bottle behind the filled ones", async () => {
    const keyed = await keyedIn(
      stateOf({ Filled: [1n, 2n], AtHeads: [3n], Infeed: [4n], Outfeed: [5n] }),
    );

    expect(keyed.has("tank-level")).toBe(false);
    expect(keyed.get("head-0")?.pose.position.y).toBe(1.139);
    // Two filled bottles are still under the heads, so the next stands third.
    expect(keyed.get(2n)?.pose.position.x).toBeCloseTo(0.24);
    expect(keyed.get(3n)?.pose.position.x).toBeCloseTo(0.08);
    expect(keyed.get(4n)?.pose.position.x).toBeCloseTo(-1.17);
    expect(keyed.get(5n)?.pose.position.x).toBeCloseTo(1.21);
    expect(heldBy(keyed.get(2n)?.node)).toEqual([
      ["bottle", 1],
      ["fill", 1],
    ]);
    expect(heldBy(keyed.get(3n)?.node)).toEqual([["bottle", 1]]);
  });
});
