import { describe, expect, it } from "vitest";

import guide from "../../../../../docs/net-visualizers.md?raw";
import { compileContext } from "./animated-scene.test-helpers";
import { compileAnimatedScene } from "./compile";
import { maxSceneCameraNameLength, maxSceneCameras } from "./scene";

/** What compiling `code` says is wrong, each with the code it points at. */
const problemsOf = async (code: string) => {
  const compiled = await compileAnimatedScene(code, compileContext);
  const [severity, problems] = compiled.ok
    ? ["warning", compiled.warnings ?? []]
    : ["error", compiled.diagnostics];
  return problems.map(({ message, span }) => [
    severity,
    message,
    span ? code.slice(span.start, span.start + span.length) : null,
  ]);
};

describe("the code of an animated scene", () => {
  it("says what to write where there is none, as in a new visualizer", async () => {
    const problems = await problemsOf("");
    expect(problems).toEqual([
      ["error", expect.stringContaining("Return a scene to draw"), null],
    ]);

    // The scene it shows reads as it is.
    const example = /`(?<code>return .*?)`/u.exec(String(problems[0]?.[1]));
    expect(example?.groups?.code).toContain("<Visualizer.Scene>");
    expect(await problemsOf(example?.groups?.code ?? "")).toEqual([]);
  });

  it("points at the invalid attribute in saved scenes and current scenes mentioning the old tag", async () => {
    for (const tag of ["Animated.Scene", "Visualizer.Scene"]) {
      const code = `// Animated.Scene\nreturn <${tag}><box position={places.Dock.count} /></${tag}>;`;
      expect(await problemsOf(code)).toEqual([
        ["error", expect.stringContaining("`position`"), "places.Dock.count"],
      ]);
    }
  });

  it("reads every scene in the user guide", async () => {
    // The assistant answers from the guide, so its examples have to read.
    const section = guide.slice(guide.indexOf("## 3D scenes"));
    const examples = Array.from(
      section.matchAll(/```[jt]sx\n(?<code>[\s\S]*?)```/gu),
    );
    expect(examples).toHaveLength(5);
    for (const example of examples) {
      const code = example.groups?.code ?? "";
      expect(code).toContain("<Visualizer.Scene");
      expect(await problemsOf(code)).toEqual([]);
    }
  });

  it("draws solids, groups and labels, each with `move`, `enter` and `exit`", async () => {
    expect(
      await problemsOf(`return (
        <Visualizer.Scene camera={[6, 5, 8]} target={[0, 0, 0]} navigation="orbit">
          <group position={[0, 1, 0]}>
            {places.Dock.tokens.map((part, index) => (
              <box
                key={part.id}
                position={[index, 0, 0]}
                size={part.weight}
                move={{ duration: 0.5, delay: 0.1, ease: "out", arc: 1 }}
                enter={{ position: [-4, 0, 0], opacity: 0, duration: 0.3 }}
                exit={{ scale: 0, size: [1, 2, 1] }}
              />
            ))}
          </group>
          <label key="count" position={[0, 2, 0]} enter={{ fontSize: 0 }}>
            {places.Dock.count} waiting
          </label>
        </Visualizer.Scene>
      );`),
    ).toEqual([]);
  });

  it("takes the fields of a transition of the net under `on`, and of no other name", async () => {
    expect(
      await problemsOf(`return (
        <Visualizer.Scene>
          <box key="a" move={{ on: { Load: { duration: 1, arc: 2 } } }} exit={{ on: { Ship: { position: [9, 0, 0] } } }} />
        </Visualizer.Scene>
      );`),
    ).toEqual([]);
    expect(
      await problemsOf(`return (
        <Visualizer.Scene>
          <box key="a" move={{ on: { Paint: { duration: 1 } } }} />
        </Visualizer.Scene>
      );`),
    ).toEqual([
      [
        "error",
        "`Paint` is not a field of `on`. It takes Load, Ship.",
        "Paint",
      ],
    ]);
  });

  it("limits the speed of a camera by the places of the net, and of no other name", async () => {
    expect(
      await problemsOf(
        `return <Visualizer.Scene cameras={{ Close: { maxSpeed: { Dock: 0.01, Truck: 0.5 } } }} />;`,
      ),
    ).toEqual([]);
    expect(
      await problemsOf(
        `return <Visualizer.Scene cameras={{ Close: { maxSpeed: { Load: 0.01 } } }} />;`,
      ),
    ).toEqual([
      [
        "error",
        "`Load` is not a field of `maxSpeed`. It takes Dock, Truck.",
        "Load",
      ],
    ]);
  });

  it("states a pose with the attributes the element has", async () => {
    expect(
      await problemsOf(`return (
        <Visualizer.Scene>
          <sphere key="a" enter={{ size: 2 }} />
        </Visualizer.Scene>
      );`),
    ).toEqual([
      [
        "error",
        "`size` is not a field of `enter`. It takes position, rotation, scale, color, opacity, radius, duration, delay, ease, arc, on.",
        "size",
      ],
    ]);
    expect(
      await problemsOf(`return (
        <Visualizer.Scene>
          <box key="a" move={{ ease: "bounce" }} exit={{ position: 3 }} />
        </Visualizer.Scene>
      );`),
    ).toEqual([
      [
        "error",
        '`ease` takes one of `"linear"`, `"in"`, `"out"`, `"inOut"`, not `"bounce"`.',
        '"bounce"',
      ],
      [
        "error",
        "`position` takes three numbers, as in `[0, 1, 0]`, not integer.",
        "3",
      ],
    ]);
  });

  it("warns that an element moves nothing without a key, and still draws it", async () => {
    const code = `return (
      <Visualizer.Scene>
        {places.Dock.tokens.map((part) => (
          <box move={{ duration: 1 }} exit={{ scale: 0 }} />
        ))}
        <box key="a" move={{ duration: 1 }} />
      </Visualizer.Scene>
    );`;

    expect(await compileAnimatedScene(code, compileContext)).toMatchObject({
      ok: true,
    });
    expect(await problemsOf(code)).toEqual([
      [
        "warning",
        "`move` does nothing without a `key`: the key is what makes `<box>` the same thing in the next state.",
        "move",
      ],
      [
        "warning",
        "`exit` does nothing without a `key`: the key is what makes `<box>` the same thing in the next state.",
        "exit",
      ],
    ]);
  });

  it("reads the models its root declares from the code, and refuses a URL that is computed", async () => {
    const compiled = await compileAnimatedScene(
      `return (
        <Visualizer.Scene models={{ Crate: "/models/crate.glb" }}>
          <model key="a" name="Crate" size={2} />
        </Visualizer.Scene>
      );`,
      compileContext,
    );
    expect(compiled).toMatchObject({
      ok: true,
      compiled: { models: new Map([["Crate", "/models/crate.glb"]]) },
    });

    expect(
      await problemsOf(
        `const file = "/models/crate.glb";
        return <Visualizer.Scene models={{ Crate: file }} />;`,
      ),
    ).toEqual([
      [
        "error",
        "The URL of `Crate` must be written out as a string: a model's file cannot depend on a value.",
        "file",
      ],
    ]);
  });

  it("refuses more cameras written out than a menu holds, before anything is drawn", async () => {
    const cameras = (count: number) =>
      Array.from({ length: count }, (_, index) => `C${index}: {}`).join(", ");
    expect(
      await problemsOf(
        `return <Visualizer.Scene cameras={{ ${cameras(maxSceneCameras)} }} />;`,
      ),
    ).toEqual([]);
    expect(
      await problemsOf(
        `return <Visualizer.Scene cameras={{ ${cameras(maxSceneCameras + 1)} }} />;`,
      ),
    ).toEqual([
      [
        "error",
        `A scene names at most ${maxSceneCameras} cameras, and this one names ${maxSceneCameras + 1}.`,
        `{ ${cameras(maxSceneCameras + 1)} }`,
      ],
    ]);
  });

  it("refuses a camera name its menu cannot show", async () => {
    const long = "x".repeat(maxSceneCameraNameLength + 1);
    expect(
      await problemsOf(
        `return <Visualizer.Scene cameras={{ " ": {}, ${long}: {}, Fine: {} }} />;`,
      ),
    ).toEqual([
      ["error", expect.stringContaining("give it 1 to"), '" "'],
      ["error", expect.stringContaining("give it 1 to"), long],
    ]);
  });

  it("refuses the root and the elements of the editor's own pictures", async () => {
    expect(
      await problemsOf(
        `return <Visualizer.Svg><circle r={4} /></Visualizer.Svg>;`,
      ),
    ).toEqual([
      [
        "error",
        expect.stringContaining("Use Visualizer.Scene with"),
        "Visualizer.Svg",
      ],
    ]);
  });
});
