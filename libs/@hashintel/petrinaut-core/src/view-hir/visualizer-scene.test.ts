import { describe, expect, it } from "vitest";

import { createUserKeyedRecord } from "../validation/record-keys";
import { interpretViewHir, ViewElementValue } from "./interpret-view";
import { lowerVisualizerToHir } from "./visualizer";
import {
  isSceneModelUrl,
  readSceneModelsOfView,
  readSceneNodes,
  readVisualizerScene,
  sceneModelsOfView,
} from "./visualizer-scene";

import type { HirNetVisualizerContext } from "../hir/surface-context";
import type { ViewPlaces } from "./interpret-view";
import type { ViewHir } from "./view-hir";
import type { ViewLanguage } from "./view-language";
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
});

describe("the elements of a scene under another root", () => {
  /** A language that draws a scene's boxes and groups, each with a `glide`. */
  const language: ViewLanguage = {
    root: "Stage.Floor",
    elements: {
      "Stage.Floor": {
        attributes: { models: { map: "text" } },
        children: "elements",
      },
      group: { attributes: { position: "vector" }, children: "elements" },
      box: {
        attributes: { position: "vector", size: "size", glide: "number" },
      },
    },
  };

  const lowerInLanguage = (code: string): ViewHir => {
    const result = lowerVisualizerToHir(code, context, language);
    if (!result.ok) {
      throw new Error(
        result.diagnostics.map((diagnostic) => diagnostic.message).join("; "),
      );
    }
    return result.view;
  };

  const rootOf = (code: string): ViewElementValue => {
    const picture = interpretViewHir(lowerInLanguage(code), {
      places: placesOf({ Queue: [{ size: 2 }, { size: 4 }], Done: [] }),
      parameters: { spacing: 1.5 },
      width: 200,
      height: 124,
    });
    expect(picture).toBeInstanceOf(ViewElementValue);
    return picture as ViewElementValue;
  };

  const code = `return (
    <Stage.Floor>
      <group position={[0, 1, 0]}>
        {places.Queue.tokens.map((part, index) => (
          <box key={index} position={[index, 0, 0]} size={part.size} glide={0.5} />
        ))}
      </group>
    </Stage.Floor>
  );`;

  it("reads as the nodes of a scene, and says which element each came from", () => {
    const read: [kind: string, key: unknown, glide: unknown][] = [];
    const nodes = readSceneNodes(rootOf(code).children, {
      extraAttributes: new Set(["glide"]),
      onNode: (node, element) =>
        read.push([node.kind, element.key, element.attributes.get("glide")]),
    });

    expect(nodes).toEqual([
      expect.objectContaining({
        kind: "group",
        position: [0, 1, 0],
        children: [
          expect.objectContaining({ kind: "box", size: [2, 2, 2] }),
          expect.objectContaining({ kind: "box", size: [4, 4, 4] }),
        ],
      }),
    ]);
    // An element inside a group comes before the group.
    expect(read).toEqual([
      ["box", 0, 0.5],
      ["box", 1, 0.5],
      ["group", undefined, undefined],
    ]);
  });

  it("refuses an attribute that neither the element nor the language names", () => {
    expect(() => readSceneNodes(rootOf(code).children)).toThrow(
      "`glide` is not an attribute of `<box>`.",
    );
  });

  it("reads the models its root declares, and what is wrong with one", () => {
    const declared = lowerInLanguage(
      `return <Stage.Floor models={{ Crate: "/crate.glb" }} />;`,
    );
    expect(readSceneModelsOfView(declared, "Stage.Floor")).toEqual({
      models: new Map([["Crate", "/crate.glb"]]),
      problems: [],
    });
    // The root of another language declares nothing for this one.
    expect(readSceneModelsOfView(declared).models.size).toBe(0);

    const source = `return <Stage.Floor models={{ Crate: "javascript:alert(1)" }} />;`;
    const { models, problems } = readSceneModelsOfView(
      lowerInLanguage(source),
      "Stage.Floor",
    );
    expect(models.size).toBe(0);
    expect(
      problems.map(({ message, span }) => [
        message,
        source.slice(span.start, span.start + span.length),
      ]),
    ).toEqual([
      [expect.stringContaining("http(s) address"), '"javascript:alert(1)"'],
    ]);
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
