import { describe, expect, it } from "vitest";

import { interpretViewHir, ViewElementValue } from "@hashintel/petrinaut-core";

import { lowerScene, placesOf } from "./animated-scene.test-helpers";
import {
  isSceneModelUrl,
  maxSceneCameraNameLength,
  maxSceneCameras,
  maxSceneModels,
  readSceneModels,
  readSceneNodes,
  readSceneOptions,
} from "./scene";

import type { SceneNode } from "./scene";

/** The root `code` gives with two parts on the dock, which weigh two and four. */
const rootOf = (code: string): ViewElementValue => {
  const picture = interpretViewHir(lowerScene(code), {
    places: placesOf({ Dock: [2n, 4n] }),
    parameters: {},
    width: 200,
    height: 124,
  });
  if (!(picture instanceof ViewElementValue)) {
    throw new Error("The code returns no element.");
  }
  return picture;
};

const nodesOf = (elements: string) =>
  readSceneNodes(
    rootOf(`return <Visualizer.Scene>${elements}</Visualizer.Scene>;`).children,
  );

describe("the nodes of a scene", () => {
  it("are a tree of solids, one per token, with every default filled in", () => {
    expect(
      nodesOf(`
        <box size={[6, 0.2, 2]} color="#e5e7eb" />
        <group position={[-2, 0.5, 0]}>
          {places.Dock.tokens.map((part, index) => (
            <sphere key={part.id} position={[index, 0, 0]} radius={part.weight / 10} />
          ))}
        </group>
        <cylinder radius={0.3} height={places.Dock.count} opacity={0.5} />
      `),
    ).toEqual([
      {
        kind: "box",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#e5e7eb",
        opacity: 1,
        size: [6, 0.2, 2],
      },
      {
        kind: "group",
        position: [-2, 0.5, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        children: [
          expect.objectContaining({ kind: "sphere", radius: 0.2 }),
          expect.objectContaining({ position: [1, 0, 0], radius: 0.4 }),
        ],
      },
      expect.objectContaining({
        kind: "cylinder",
        radius: 0.3,
        height: 2,
        opacity: 0.5,
      }),
    ]);
  });

  it("write a label's children as its text", () => {
    expect(
      nodesOf(
        `<label position={[0, 2, 0]} fontSize={10}>{places.Dock.count} waiting</label>`,
      ),
    ).toEqual([
      {
        kind: "label",
        position: [0, 2, 0],
        text: "2 waiting",
        color: "#111827",
        fontSize: 10,
      },
    ]);
  });

  it("name a model, with the size of its file unless one is given", () => {
    expect(
      nodesOf(`<model name="Crate" size={2} /><model name="Crate" />`),
    ).toEqual([
      expect.objectContaining({ kind: "model", name: "Crate", size: 2 }),
      expect.objectContaining({ kind: "model", name: "Crate", size: null }),
    ]);
  });

  it("say on hover what the nearest group with a tooltip says, unless they have their own", () => {
    const tooltips = (nodes: readonly SceneNode[]): (string | undefined)[] =>
      nodes.flatMap((node) =>
        node.kind === "group"
          ? tooltips(node.children)
          : node.kind === "label"
            ? []
            : [node.tooltip?.text],
      );
    expect(
      tooltips(
        nodesOf(`<group tooltip={places.Dock.count + " on the dock"}>
          <><box /></>
          <group>{places.Dock.tokens.map((part) => <model name="Crate" key={part.id} />)}</group>
          <group tooltip="Lid"><sphere /></group>
          <cone tooltip={null} />
          <cylinder tooltip="" />
          <box tooltip={places.Dock.count > 5 && "Busy"} />
          <box tooltip={places.Dock.count > 1 && "Two or more"} />
        </group>
        <box />`),
      ),
    ).toEqual([
      "2 on the dock",
      "2 on the dock",
      "2 on the dock",
      "Lid",
      "2 on the dock",
      undefined,
      "2 on the dock",
      "Two or more",
      undefined,
    ]);
  });

  it("are in the layer of the nearest group with one, unless they name their own", () => {
    const layers = (nodes: readonly SceneNode[]): (string | undefined)[] =>
      nodes.flatMap((node) => [
        node.layer,
        ...(node.kind === "group" ? layers(node.children) : []),
      ]);
    expect(
      layers(
        nodesOf(`<group layer="walls">
          {places.Dock.tokens.map((part) => <box key={part.id} />)}
          <label layer="signs">Dock</label>
        </group>
        <box />`),
      ),
    ).toEqual(["walls", "walls", "walls", "signs", undefined]);
  });

  it("refuse a value the code could not be checked for", () => {
    // The length of a mapped array is not known until it is drawn.
    expect(() =>
      nodesOf(
        `<box position={places.Dock.tokens.map((part) => part.weight)} />`,
      ),
    ).toThrow("`position` of `<box>` takes three numbers, as in `[0, 1, 0]`.");
  });
});

describe("the options of a scene", () => {
  it("are the viewer, the projection, the navigation and the background", () => {
    expect(
      readSceneOptions(
        rootOf(
          `return <Visualizer.Scene camera={[4, 3, 6]} target={[0, places.Dock.count, 0]} projection="orthographic" navigation="orbit" backgroundColor="#f8fafc" />;`,
        ),
      ),
    ).toEqual({
      camera: [4, 3, 6],
      target: [0, 2, 0],
      projection: "orthographic",
      navigation: "orbit",
      backgroundColor: "#f8fafc",
    });
    expect(readSceneOptions(rootOf("return <Visualizer.Scene />;"))).toEqual({
      navigation: "none",
      projection: "perspective",
    });
  });

  it("name cameras in the order the code writes them, each with the layers it hides and the speeds it limits", () => {
    const { cameras } = readSceneOptions(
      rootOf(
        `return <Visualizer.Scene cameras={{
          Overview: {},
          "Dock close up": { camera: [1, places.Dock.count, 2], projection: "orthographic", hide: { walls: true, roof: false }, maxSpeed: { Dock: 0.01 / places.Dock.count } },
        }} />;`,
      ),
    );
    expect([...(cameras ?? [])]).toEqual([
      ["Overview", { hide: new Set(), maxSpeed: new Map() }],
      [
        "Dock close up",
        {
          camera: [1, 2, 2],
          projection: "orthographic",
          hide: new Set(["walls"]),
          maxSpeed: new Map([["Dock", 0.005]]),
        },
      ],
    ]);
    expect(() =>
      readSceneOptions(
        rootOf(
          `return <Visualizer.Scene cameras={{ Side: { maxSpeed: { Dock: places.Truck.count } } }} />;`,
        ),
      ),
    ).toThrow(
      "The camera `Side` limits a place to a speed that is not a number above 0",
    );
    expect(() =>
      readSceneOptions(
        rootOf(
          `return <Visualizer.Scene cameras={{ Side: { target: places.Dock.tokens.map((part) => part.weight) } }} />;`,
        ),
      ),
    ).toThrow("`target` of the camera `Side` takes three numbers");
  });

  it("take any name for a camera or a layer, and refuse more cameras than a menu holds", () => {
    const { cameras } = readSceneOptions(
      rootOf(
        `return <Visualizer.Scene cameras={{ __proto__: { hide: { constructor: true } }, toString: {} }} />;`,
      ),
    );
    expect([...(cameras?.keys() ?? [])]).toEqual(["__proto__", "toString"]);
    expect(cameras?.get("__proto__")?.hide).toEqual(new Set(["constructor"]));
    expect({}.constructor).toBe(Object);

    const many = Array.from(
      { length: maxSceneCameras + 1 },
      (_, index) => `C${index}: {}`,
    ).join(", ");
    expect(() =>
      readSceneOptions(
        rootOf(`return <Visualizer.Scene cameras={{ ${many} }} />;`),
      ),
    ).toThrow(`A scene names at most ${maxSceneCameras} cameras`);
  });

  it.each([" ", "x".repeat(maxSceneCameraNameLength + 1)])(
    "refuse the camera name `%s`, which a menu cannot show, also from a `const`",
    (name) => {
      expect(() =>
        readSceneOptions(
          rootOf(
            `const views = { "${name}": {}, Overview: {} };
            return <Visualizer.Scene cameras={views} />;`,
          ),
        ),
      ).toThrow("A camera's name is what its menu shows");
    },
  );
});

describe("the models of a scene", () => {
  it("are read from its code, whichever branch declares them", () => {
    const { models, problems } = readSceneModels(
      lowerScene(
        `return places.Dock.count > 0
          ? <Visualizer.Scene models={{ Truck: "/truck.glb" }} />
          : <Visualizer.Scene models={{ Crate: "https://example.com/crate.glb" }} />;`,
      ),
    );

    expect([...models]).toEqual([
      ["Truck", "/truck.glb"],
      ["Crate", "https://example.com/crate.glb"],
    ]);
    expect(problems).toEqual([]);
  });

  it("allow repeated URLs but flag a different URL for the same name in another branch", () => {
    const code = `return places.Dock.count > 0
      ? <Visualizer.Scene models={{ Truck: "/truck.glb", Crate: "/crate.glb" }} />
      : <Visualizer.Scene models={{ Truck: "/truck.glb", Crate: "/other.glb" }} />;`;
    const { models, problems } = readSceneModels(lowerScene(code));

    expect(models.get("Crate")).toBe("/crate.glb");
    expect(
      problems.map(({ message, span }) => [
        message,
        code.slice(span.start, span.start + span.length),
      ]),
    ).toEqual([[expect.stringContaining("`Crate`"), '"/other.glb"']]);
  });

  it("are refused one by one, each where its URL is written", () => {
    const code = `return <Visualizer.Scene models={{ Crate: "javascript:alert(1)", Truck: "/truck.glb" }} />;`;
    const { models, problems } = readSceneModels(lowerScene(code));

    expect([...models.keys()]).toEqual(["Truck"]);
    expect(
      problems.map(({ message, span }) => [
        message,
        code.slice(span.start, span.start + span.length),
      ]),
    ).toEqual([
      [expect.stringContaining("http(s) address"), '"javascript:alert(1)"'],
    ]);
  });

  it("are fifty at most, and the first one past that says so", () => {
    const entries = Array.from(
      { length: maxSceneModels + 20 },
      (_, index) => `M${index}: "/m${index}.glb"`,
    );
    const code = `return <Visualizer.Scene models={{ ${entries.join(", ")} }} />;`;
    const { models, problems } = readSceneModels(lowerScene(code));

    expect(models.size).toBe(maxSceneModels);
    expect(
      problems.map(({ message, span }) => [
        message,
        code.slice(span.start, span.start + span.length),
      ]),
    ).toEqual([["A scene declares at most 50 models.", '"/m50.glb"']]);
  });

  it.each([
    "https://example.com/truck.glb",
    "http://localhost:6006/truck.glb",
    "/models/truck.glb",
    "./truck.glb",
    "data:model/gltf-binary;base64,Z2xURg==",
  ])("can be at %s", (url) => {
    expect(isSceneModelUrl(url)).toBe(true);
  });

  it.each([
    "",
    "https://[",
    "//example.com:invalid/truck.glb",
    " data:text/plain,not-a-model",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "blob:https://example.com/1",
    "data:text/html;base64,PGI+",
  ])("cannot be at %s", (url) => {
    expect(isSceneModelUrl(url)).toBe(false);
  });
});
