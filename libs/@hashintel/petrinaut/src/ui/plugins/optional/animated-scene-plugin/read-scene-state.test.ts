import { describe, expect, it } from "vitest";

import {
  lowerScene,
  placesOf,
  readHexColor,
} from "./animated-scene.test-helpers";
import { defaultTiming, readSceneState } from "./read-scene-state";
import { SceneMotion } from "./scene-motion";

/** Reads the state in which the places hold `held`, produced by `fired`. */
const read = (
  code: string,
  held: Parameters<typeof placesOf>[0] = {},
  fired: readonly string[] = [],
) =>
  readSceneState(
    lowerScene(code),
    { places: placesOf(held), parameters: {}, width: 400, height: 300 },
    fired,
    readHexColor,
  );

const rounded = (vector: readonly number[]) =>
  vector.map((value) => Math.round(value * 1000) / 1000 + 0);

describe("one state of an animated scene", () => {
  it("keeps the elements with a key apart from the ones drawn as written", () => {
    const { state, duplicateKeys } = read(
      `return (
        <Visualizer.Scene navigation="orbit" camera={[6, 5, 8]} target={[0, 0, 0]}>
          <box position={[0, -0.05, 0]} size={[8, 0.1, 4]} />
          {places.Dock.tokens.map((part, index) => (
            <box key={part.id} position={[index, 0.5, 0]} />
          ))}
        </Visualizer.Scene>
      );`,
      { Dock: [7n, 9n] },
    );

    expect(state.options).toMatchObject({
      navigation: "orbit",
      camera: [6, 5, 8],
    });
    expect(state.fixed).toEqual([
      expect.objectContaining({ kind: "box", size: [8, 0.1, 4] }),
    ]);
    expect(state.keyed.map(({ key }) => key)).toEqual([7n, 9n]);
    expect(state.keyed.map(({ pose }) => pose.position.toArray())).toEqual([
      [0, 0.5, 0],
      [1, 0.5, 0],
    ]);
    expect(duplicateKeys).toEqual([]);
  });

  it("counts the place of a keyed element from the scene, whatever group holds it", () => {
    const { state } = read(
      `return (
        <Visualizer.Scene>
          <group position={[10, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
            <box position={[0, 1, 0]} />
            {places.Dock.tokens.map((part) => (
              <box key={part.id} position={[2, 0, 0]} />
            ))}
          </group>
        </Visualizer.Scene>
      );`,
      { Dock: [7n] },
    );

    // Two units along the group's x are two along the scene's -z.
    expect(rounded(state.keyed[0]?.pose.position.toArray() ?? [])).toEqual([
      10, 0, -2,
    ]);
    // The group stays, with what it holds that has no key.
    expect(state.fixed).toEqual([
      expect.objectContaining({
        kind: "group",
        children: [expect.objectContaining({ position: [0, 1, 0] })],
      }),
    ]);
  });

  it("gives a keyed group its own elements, and each keyed element inside a key of its own", () => {
    const { state } = read(
      `return (
        <Visualizer.Scene>
          <group key="pallet" position={[0, 1, 0]}>
            <box size={[2, 0.2, 2]} />
            <sphere key="load" position={[0, 1, 0]} />
          </group>
        </Visualizer.Scene>
      );`,
    );

    expect(state.fixed).toEqual([]);
    expect(state.keyed.map(({ key }) => key)).toEqual(["load", "pallet"]);
    const [load, pallet] = state.keyed;
    expect(load?.pose.position.toArray()).toEqual([0, 2, 0]);
    expect(pallet?.node).toMatchObject({
      kind: "group",
      children: [expect.objectContaining({ kind: "box" })],
    });
  });

  it("keeps keyed children separate while successive parents exit on different transitions", () => {
    const code = `return (
      <Visualizer.Scene>
        <group key={places.Dock.count} exit={{ duration: 10, ease: "linear",
          position: [-10, 0, 0], on: { Ship: { position: [20, 0, 0] } } }}>
          <box key="part" />
          <sphere key="load" />
        </group>
      </Visualizer.Scene>
    );`;
    const motion = new SceneMotion();
    motion.settle(read(code).state);
    motion.follow(read(code, { Dock: [1n] }).state, ["Ship"]);
    motion.follow(read(code, { Dock: [1n, 2n] }).state, ["Load"]);
    motion.advance(1);

    const drawn = () =>
      motion
        .scene()
        .nodes.map((node) =>
          node.kind === "group"
            ? [node.position[0], node.children.length]
            : node.kind,
        );
    expect(drawn()).toEqual(["box", "sphere", [2, 0], [-1, 0], [0, 0]]);
    motion.advance(9);
    expect(drawn()).toEqual(["box", "sphere", [0, 0]]);
  });

  it("times a move as the code says, and as the defaults say where it says nothing", () => {
    const { state } = read(
      `return (
        <Visualizer.Scene>
          <box key="a" />
          <box key="b" move={{ duration: 2, delay: 0.5, ease: "out", arc: 3 }} />
        </Visualizer.Scene>
      );`,
    );

    expect(state.keyed.map(({ move }) => move)).toEqual([
      defaultTiming,
      { duration: 2, delay: 0.5, ease: "out", arc: 3 },
    ]);
  });

  it("takes the fields under the transition that fired in place of the ones outside", () => {
    const code = `return (
      <Visualizer.Scene>
        <box key="a" move={{ duration: 2, arc: 1, on: { Load: { duration: 5 } } }} />
      </Visualizer.Scene>
    );`;

    expect(read(code, {}, ["Ship"]).state.keyed[0]?.move).toMatchObject({
      duration: 2,
      arc: 1,
    });
    expect(read(code, {}, ["Ship", "Load"]).state.keyed[0]?.move).toMatchObject(
      { duration: 5, arc: 1 },
    );
  });

  it("reads `enter` as the element with those attributes in place of its own", () => {
    const { state } = read(
      `return (
        <Visualizer.Scene>
          <group position={[0, 10, 0]}>
            <box
              key="a"
              position={[1, 0, 0]}
              size={2}
              color="#ff0000"
              enter={{ position: [-4, 0, 0], opacity: 0, duration: 0.25 }}
            />
            <box key="b" />
          </group>
        </Visualizer.Scene>
      );`,
    );
    const [first, second] = state.keyed;

    expect(first?.enter?.pose.position.toArray()).toEqual([-4, 10, 0]);
    expect(first?.enter?.pose.opacity).toBe(0);
    // What `enter` does not state is the element's own.
    expect(first?.enter?.pose.shape).toEqual([2, 2, 2]);
    expect(first?.enter?.pose.color?.getHexString()).toBe("ff0000");
    expect(first?.enter?.timing).toEqual({ ...defaultTiming, duration: 0.25 });
    expect(second?.enter).toBeNull();
  });

  it("reads `exit` for the transitions that fire when the element goes", () => {
    const { state } = read(
      `return (
        <Visualizer.Scene>
          <box key="a" exit={{ scale: 0, on: { Ship: { position: [9, 0, 0], scale: 1, duration: 3 } } }} />
          <box key="b" />
        </Visualizer.Scene>
      );`,
    );
    const [first, second] = state.keyed;

    const shrinking = first?.exit(["Load"]);
    expect(shrinking?.pose.scale.toArray()).toEqual([0, 0, 0]);
    expect(shrinking?.pose.position.toArray()).toEqual([0, 0, 0]);
    const shipped = first?.exit(["Ship"]);
    expect(shipped?.pose.position.toArray()).toEqual([9, 0, 0]);
    expect(shipped?.pose.scale.toArray()).toEqual([1, 1, 1]);
    expect(shipped?.timing.duration).toBe(3);
    expect(second?.exit(["Ship"])).toBeNull();
  });

  it("lets a key name one thing: a second element with it is drawn as written, and reported", () => {
    const { state, duplicateKeys } = read(
      `return (
        <Visualizer.Scene>
          <box key="a" position={[0, 0, 0]} />
          <box key="a" position={[5, 0, 0]} />
          <box key="a" position={[6, 0, 0]} />
        </Visualizer.Scene>
      );`,
    );

    expect(state.keyed.map(({ pose }) => pose.position.x)).toEqual([0]);
    expect(state.fixed.map((node) => node.position[0])).toEqual([5, 6]);
    expect(duplicateKeys).toEqual(["a"]);
  });

  it("refuses a value the code computed that its element cannot take", () => {
    const code = `return (
      <Visualizer.Scene>
        {places.Dock.tokens.map((part) => (
          <sphere key={part.id} radius={1 / (part.weight - 3)} />
        ))}
      </Visualizer.Scene>
    );`;

    // A part that weighs three has a radius that is no number.
    expect(() => read(code, { Dock: [3n] })).toThrow(
      "`radius` of `<sphere>` takes a number.",
    );
    expect(read(code, { Dock: [5n] }).state.keyed).toHaveLength(1);
  });
});
