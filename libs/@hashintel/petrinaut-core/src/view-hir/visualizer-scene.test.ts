import { describe, expect, it } from "vitest";

import { createUserKeyedRecord } from "../validation/record-keys";
import { interpretViewHir, ViewElementValue } from "./interpret-view";
import { lowerVisualizerToHir } from "./visualizer";
import {
  isSceneModelUrl,
  readVisualizerScene,
  sceneModelsOfView,
} from "./visualizer-scene";

import type { HirNetVisualizerContext } from "../hir/surface-context";
import type { ViewPlaces } from "./interpret-view";
import type { ViewHir } from "./view-hir";
import type { VisualizerScene } from "./visualizer-scene";

const context: HirNetVisualizerContext = {
  surface: "visualizer",
  subject: "net",
  parameters: [{ name: "spacing", type: "real" }],
  places: [
    { name: "Queue", elements: [{ name: "size", type: "real" }] },
    { name: "Done", elements: null },
  ],
};

const placesOf = (
  entries: Record<string, Record<string, number>[]>,
): ViewPlaces => {
  const places: Record<string, ViewPlaces[string]> = createUserKeyedRecord();
  for (const [name, tokens] of Object.entries(entries)) {
    places[name] = { count: tokens.length, tokens };
  }
  return places;
};

const lower = (code: string): ViewHir => {
  const result = lowerVisualizerToHir(code, context);
  if (!result.ok) {
    throw new Error(
      result.diagnostics.map((diagnostic) => diagnostic.message).join("; "),
    );
  }
  return result.view;
};

/** One frame of `code` over two parts in the queue and three done. */
const sceneOf = (code: string): VisualizerScene => {
  const picture = interpretViewHir(lower(code), {
    places: placesOf({ Queue: [{ size: 2 }, { size: 4 }], Done: [{}, {}, {}] }),
    parameters: { spacing: 1.5 },
    width: 200,
    height: 124,
  });
  expect(picture).toBeInstanceOf(ViewElementValue);
  return readVisualizerScene(picture as ViewElementValue);
};

const diagnosticsOf = (code: string): string[] => {
  const result = lowerVisualizerToHir(code, context);
  return result.ok ? [] : result.diagnostics.map(({ message }) => message);
};

describe("a visualizer that returns a scene", () => {
  it("reads as a tree of solids, one per token, with every default filled in", () => {
    const scene = sceneOf(
      `return (
        <Visualizer.Scene>
          <box size={[6, 0.2, 2]} color="#e5e7eb" />
          <group position={[-2, 0.5, 0]}>
            {places.Queue.tokens.map((part, index) => (
              <sphere key={index} position={[index * parameters.spacing, 0, 0]} radius={part.size / 10} color="#2563eb" />
            ))}
          </group>
          <cylinder radius={0.3} height={places.Done.count} opacity={0.5} />
        </Visualizer.Scene>
      );`,
    );

    expect(scene.options).toEqual({
      navigation: "none",
      projection: "perspective",
    });
    expect(scene.nodes).toEqual([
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
          expect.objectContaining({
            kind: "sphere",
            position: [0, 0, 0],
            radius: 0.2,
            color: "#2563eb",
          }),
          expect.objectContaining({
            kind: "sphere",
            position: [1.5, 0, 0],
            radius: 0.4,
          }),
        ],
      },
      expect.objectContaining({
        kind: "cylinder",
        radius: 0.3,
        height: 3,
        opacity: 0.5,
      }),
    ]);
  });

  it("reads the root's options: the viewer, the projection and the navigation", () => {
    const { options } = sceneOf(
      `return <Visualizer.Scene camera={[4, 3, 6]} target={[0, places.Done.count, 0]} projection="orthographic" navigation="orbit" backgroundColor="#f8fafc" />;`,
    );

    expect(options).toEqual({
      camera: [4, 3, 6],
      target: [0, 3, 0],
      projection: "orthographic",
      navigation: "orbit",
      backgroundColor: "#f8fafc",
    });
  });

  it("writes a label's children as its text", () => {
    const [label] = sceneOf(
      `return (
        <Visualizer.Scene>
          <label position={[0, 2, 0]} fontSize={10}>{places.Queue.count} waiting</label>
        </Visualizer.Scene>
      );`,
    ).nodes;

    expect(label).toEqual({
      kind: "label",
      position: [0, 2, 0],
      text: "2 waiting",
      color: "#111827",
      fontSize: 10,
    });
  });

  it("draws a model by the name the root declares it under", () => {
    const code = `return (
      <Visualizer.Scene models={{ Machine: "/models/machine.glb", Crate: "https://example.com/crate.glb" }}>
        <model name="Machine" size={2} rotation={[0, Math.PI / 2, 0]} />
        {places.Queue.tokens.map((part, index) => (
          <model key={index} name={part.size > 3 ? "Crate" : "Machine"} position={[index, 0, 2]} />
        ))}
      </Visualizer.Scene>
    );`;

    expect([...sceneModelsOfView(lower(code))]).toEqual([
      ["Machine", "/models/machine.glb"],
      ["Crate", "https://example.com/crate.glb"],
    ]);
    expect(sceneOf(code).nodes).toEqual([
      expect.objectContaining({ kind: "model", name: "Machine", size: 2 }),
      expect.objectContaining({ kind: "model", name: "Machine", size: null }),
      expect.objectContaining({ kind: "model", name: "Crate", size: null }),
    ]);
  });

  it("keeps a model's URL out of reach of a value", () => {
    expect(
      diagnosticsOf(
        `const host = "https://example.com/";
        return <Visualizer.Scene models={{ Crate: host + places.Queue.count }} />;`,
      ),
    ).toEqual([expect.stringContaining("written out as a string")]);
    expect(
      diagnosticsOf(
        `const models = { Crate: "/crate.glb" };
        return <Visualizer.Scene models={models} />;`,
      ),
    ).toEqual([expect.stringContaining("`models` lists each model")]);
    expect(
      diagnosticsOf(
        `return <Visualizer.Scene models={{ Crate: "javascript:alert(1)" }} />;`,
      ),
    ).toEqual([expect.stringContaining("http(s) address")]);
  });

  it("reports a model the root does not declare", () => {
    expect(
      diagnosticsOf(
        `return (
          <Visualizer.Scene models={{ Machine: "/machine.glb" }}>
            <model name="Truck" />
          </Visualizer.Scene>
        );`,
      ),
    ).toEqual(["No model is named `Truck`. The scene declares `Machine`."]);
    expect(
      diagnosticsOf(`return <Visualizer.Scene><model /></Visualizer.Scene>;`),
    ).toEqual([expect.stringContaining("needs a `name`")]);
  });

  it("types an attribute by the kind of value it holds", () => {
    expect(
      diagnosticsOf(
        `return <Visualizer.Scene><box position={[0, 1]} /></Visualizer.Scene>;`,
      ),
    ).toEqual([expect.stringContaining("`position` takes three numbers")]);
    expect(
      diagnosticsOf(
        `return <Visualizer.Scene><sphere radius="big" /></Visualizer.Scene>;`,
      ),
    ).toEqual([expect.stringContaining("`radius` takes a number")]);
    expect(
      diagnosticsOf(
        `return <Visualizer.Scene><box size={2} scale={[1, 2, 1]} color="#fff" /></Visualizer.Scene>;`,
      ),
    ).toEqual([]);
    expect(
      diagnosticsOf(
        `return <Visualizer.Scene><box radius={2} /></Visualizer.Scene>;`,
      ),
    ).toEqual([expect.stringContaining("`radius` is not an attribute")]);
    expect(
      diagnosticsOf(`return <Visualizer.Scene navigation="pan-zoom" />;`),
    ).toEqual(['Navigation must be "none" or "orbit".']);
  });

  it("keeps SVG elements and solids under their own root", () => {
    expect(
      diagnosticsOf(
        `return <Visualizer.Scene><circle r="4" /></Visualizer.Scene>;`,
      ),
    ).toEqual([expect.stringContaining("`<circle>` is an SVG element")]);
    expect(
      diagnosticsOf(
        `return <Visualizer.Svg><box size={2} /></Visualizer.Svg>;`,
      ),
    ).toEqual([expect.stringContaining("`<box>` is a 3D element")]);
    expect(
      diagnosticsOf(
        `return <Visualizer.Svg><Visualizer.Scene /></Visualizer.Svg>;`,
      ),
    ).toEqual(["Visualizer.Scene can only be the root, not a child."]);
  });

  it("holds text only in a label, and elements only in a group", () => {
    expect(
      diagnosticsOf(
        `return <Visualizer.Scene>{places.Queue.count}</Visualizer.Scene>;`,
      ),
    ).toEqual(["A scene draws elements. Write text inside a `<label>`."]);
    expect(
      diagnosticsOf(
        `return <Visualizer.Scene><box><sphere /></box></Visualizer.Scene>;`,
      ),
    ).toEqual([expect.stringContaining("`<box>` holds nothing")]);
    expect(
      diagnosticsOf(
        `return <Visualizer.Scene><label><box /></label></Visualizer.Scene>;`,
      ),
    ).toEqual(["A `<label>` holds text, not elements."]);
  });

  it("refuses at run time a value the code could not be checked for", () => {
    // The length of a mapped array is not known until it is drawn.
    const code = `return (
      <Visualizer.Scene>
        <box position={places.Queue.tokens.map((part) => part.size)} />
      </Visualizer.Scene>
    );`;

    expect(diagnosticsOf(code)).toEqual([]);
    expect(() => sceneOf(code)).toThrow(
      "`position` of `<box>` takes three numbers",
    );
  });

  it("carries an element's key as text, and none where the code gives none", () => {
    const lowered = lowerVisualizerToHir(
      `return (
        <Visualizer.Scene>
          <box />
          {places.Boxes.tokens.map((box) => (
            <group key={box.id}>
              <box key="body" />
              <label key={1}>{box.weight}</label>
            </group>
          ))}
        </Visualizer.Scene>
      );`,
      {
        surface: "visualizer",
        subject: "net",
        parameters: [],
        places: [
          {
            name: "Boxes",
            elements: [
              { name: "id", type: "uuid" },
              { name: "weight", type: "real" },
            ],
          },
        ],
      },
    );
    if (!lowered.ok) {
      throw new Error(lowered.diagnostics.map((item) => item.message).join());
    }
    const places: Record<string, ViewPlaces[string]> = createUserKeyedRecord();
    // A UUID is a `bigint` in a visualizer's code.
    places.Boxes = { count: 1, tokens: [{ id: 2n ** 100n + 7n, weight: 3 }] };
    const picture = interpretViewHir(lowered.view, {
      places,
      parameters: {},
      width: 200,
      height: 124,
    });
    const { nodes } = readVisualizerScene(picture as ViewElementValue);

    expect(nodes[0]).not.toHaveProperty("key");
    expect(nodes[1]).toMatchObject({
      kind: "group",
      key: "1267650600228229401496703205383",
      children: [
        { kind: "box", key: "body" },
        { kind: "label", key: "1", text: "3" },
      ],
    });
  });
});

describe("isSceneModelUrl", () => {
  it.each([
    "https://example.com/truck.glb",
    "http://localhost:6006/truck.glb",
    "/models/truck.glb",
    "./truck.glb",
    "models/truck.glb",
    "data:model/gltf-binary;base64,Z2xURg==",
  ])("accepts %s", (url) => {
    expect(isSceneModelUrl(url)).toBe(true);
  });

  it.each([
    "",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "blob:https://example.com/1",
    "data:text/html;base64,PGI+",
  ])("refuses %s", (url) => {
    expect(isSceneModelUrl(url)).toBe(false);
  });
});
