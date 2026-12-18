import { describe, expect, it } from "vitest";

import { toPetrinautId } from "../document/petrinaut-id";
import { parseSDCPNDocument, parseSDCPNFile } from "./parse-sdcpn-file";
import { serializeSDCPN } from "./serialize-sdcpn";

const sourceDocument = {
  version: 1,
  meta: { generator: "Petrinaut" },
  title: "Test Net",
  description: "A test net",
  metadata: { source: "test" },
  places: [
    {
      id: "p1",
      name: "Place1",
      colorId: null,
      dynamicsEnabled: false,
      x: 100,
      y: 200,
    },
  ],
  transitions: [
    {
      id: "t1",
      name: "Transition1",
      inputArcs: [{ placeId: "p1", weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "true",
      transitionKernelCode: "const tokens = input.p1;\nreturn { p1: tokens };",
      x: 300,
      y: 200,
    },
  ],
  components: [
    {
      id: "component1",
      name: "Component1",
      description: "A component",
      metadata: { origin: "test" },
      places: [
        {
          id: "port1",
          name: "Port1",
          colorId: null,
          dynamicsEnabled: false,
          isPort: true,
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
    },
    {
      id: "component2",
      name: "Component2",
      places: [
        {
          id: "inner1",
          name: "Inner1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
      componentInstances: [
        {
          id: "nested1",
          name: "Nested1",
          component: { id: "component1" },
          x: 0,
          y: 0,
        },
      ],
      fusions: [
        {
          id: "fusion2",
          members: [
            { kind: "place", placeId: "inner1" },
            {
              kind: "componentPort",
              componentInstanceId: "nested1",
              portPlaceId: "port1",
            },
          ],
        },
      ],
    },
  ],
  componentInstances: [
    {
      id: "instance1",
      name: "Instance1",
      component: { id: "component1" },
      x: 0,
      y: 0,
    },
  ],
  fusions: [
    {
      id: "fusion1",
      members: [
        { kind: "place", placeId: "p1" },
        {
          kind: "componentPort",
          componentInstanceId: "instance1",
          portPlaceId: "port1",
        },
      ],
    },
  ],
};

const parseFixture = () => {
  const parsed = parseSDCPNFile(sourceDocument);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.sdcpn;
};

/** The file of what `text` reads as: the same text where nothing was lost. */
const writtenAgain = (text: string, format: "yaml" | "json" = "yaml") => {
  const parsed = parseSDCPNDocument(text);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  const { title, ...petriNetDefinition } = parsed.sdcpn;
  return serializeSDCPN({ petriNetDefinition, title, format });
};

describe("serializeSDCPN", () => {
  it("serializes to YAML by default and round-trips through parseSDCPNDocument", () => {
    const sdcpn = parseFixture();

    const text = serializeSDCPN({
      petriNetDefinition: sdcpn,
      title: "Test Net",
    });

    expect(text).toContain("version: 1");
    expect(text).toContain("transitionKernelCode: |-");
    expect(() => JSON.parse(text) as unknown).toThrow();

    const reimported = parseSDCPNDocument(text);
    expect(reimported.ok).toBe(true);
    if (!reimported.ok) return;
    expect(writtenAgain(text)).toBe(text);
    expect(reimported.hadMissingPositions).toBe(false);
  });

  it("names each object where another refers to it, and writes no id", () => {
    const text = serializeSDCPN({
      petriNetDefinition: parseFixture(),
      title: "Test Net",
    });

    expect(text).not.toMatch(/^\s*(- )?id:/m);
    expect(text).toContain("- place: Place1\n");
    expect(text).toContain("component: Component1\n");
    expect(text).toContain("instance: Instance1\n");
    expect(text).toContain("port: Port1\n");
  });

  it("gives what it reads from a file without ids the same ids each time", () => {
    const text = serializeSDCPN({
      petriNetDefinition: parseFixture(),
      title: "Test Net",
    });

    const first = parseSDCPNDocument(text);
    expect(first.ok && first.sdcpn.places[0]?.id).toBe(
      toPetrinautId("entity:/place/Place1"),
    );
    expect(parseSDCPNDocument(text)).toEqual(first);
  });

  it("writes the ids of a net in which two objects share a name", () => {
    const sdcpn = parseFixture();
    const [place] = sdcpn.places;
    const text = serializeSDCPN({
      petriNetDefinition: {
        ...sdcpn,
        places: [place!, { ...place!, id: toPetrinautId("p2") }],
      },
      title: "Test Net",
    });

    expect(text).toContain(`- id: ${place!.id}\n`);
    expect(text).toContain(`placeId: ${place!.id}\n`);
    expect(writtenAgain(text)).not.toBe(text);
    expect(parseSDCPNDocument(text)).toMatchObject({
      sdcpn: { places: [{ name: "Place1" }, { name: "Place2" }] },
    });
  });

  it("writes the ids of a net whose names all stand when asked to keep them", () => {
    const sdcpn = parseFixture();
    const text = serializeSDCPN({
      petriNetDefinition: sdcpn,
      title: "Test Net",
      keepIds: true,
    });

    expect(text).toContain(`- id: ${sdcpn.places[0]!.id}\n`);
    expect(text).toContain(`placeId: ${sdcpn.places[0]!.id}\n`);
    const reimported = parseSDCPNDocument(text);
    expect(reimported.ok && reimported.sdcpn.places[0]?.id).toBe(
      sdcpn.places[0]!.id,
    );
    expect(reimported.ok && reimported.sdcpn.transitions[0]?.id).toBe(
      sdcpn.transitions[0]!.id,
    );
  });

  it("keeps the title of each kind of object through a file", () => {
    const titled = <Item extends object>(item: Item, title: string) => ({
      ...item,
      title,
    });
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      places: sourceDocument.places.map((place) => titled(place, "A place")),
      transitions: sourceDocument.transitions.map((transition) =>
        titled(transition, "A transition"),
      ),
      types: [
        titled(
          {
            id: "type1",
            name: "Part",
            iconSlug: "circle",
            displayColor: "#FF0000",
            elements: [{ id: "element1", name: "mass", type: "real" }],
          },
          "A type",
        ),
      ],
      differentialEquations: [
        titled(
          { id: "equation1", name: "Cooling", colorId: "type1", code: "" },
          "An equation",
        ),
      ],
      parameters: [
        titled(
          { id: "parameter1", name: "rate", type: "real", defaultValue: "1" },
          "A parameter",
        ),
      ],
      components: sourceDocument.components.map((component) =>
        titled(component, "A component"),
      ),
      componentInstances: sourceDocument.componentInstances.map((instance) =>
        titled(instance, "An instance"),
      ),
      scenarios: [
        titled(
          {
            id: "scenario1",
            name: "Baseline",
            scenarioParameters: [],
            parameterOverrides: {},
            initialState: { type: "per_place", content: {} },
          },
          "A scenario",
        ),
      ],
      metrics: [
        titled({ id: "metric1", name: "Stock", code: "return 1;" }, "A metric"),
      ],
    });
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }

    const text = serializeSDCPN({
      petriNetDefinition: parsed.sdcpn,
      title: "Test Net",
    });
    const reimported = parseSDCPNDocument(text);
    if (!reimported.ok) {
      throw new Error(reimported.error);
    }

    expect(writtenAgain(text)).toBe(text);
    expect(
      [
        reimported.sdcpn.places,
        reimported.sdcpn.transitions,
        reimported.sdcpn.types,
        reimported.sdcpn.differentialEquations,
        reimported.sdcpn.parameters,
        reimported.sdcpn.components ?? [],
        reimported.sdcpn.componentInstances ?? [],
        reimported.sdcpn.scenarios ?? [],
        reimported.sdcpn.metrics ?? [],
      ].map((items) => items[0]?.title),
    ).toEqual([
      "A place",
      "A transition",
      "A type",
      "An equation",
      "A parameter",
      "A component",
      "An instance",
      "A scenario",
      "A metric",
    ]);
  });

  it("serializes to JSON on request and round-trips through parseSDCPNDocument", () => {
    const sdcpn = parseFixture();

    const text = serializeSDCPN({
      petriNetDefinition: sdcpn,
      title: "Test Net",
      format: "json",
    });

    expect(JSON.parse(text)).toMatchObject({ version: 1, title: "Test Net" });
    expect(writtenAgain(text, "json")).toBe(text);
  });

  it("round-trips a visual-info-free YAML export, flagging missing positions", () => {
    const sdcpn = parseFixture();

    const text = serializeSDCPN({
      petriNetDefinition: sdcpn,
      title: "Test Net",
      removeVisualInfo: true,
    });

    expect(text).not.toMatch(/^\s*'?x'?:/m);
    expect(text).not.toMatch(/^\s*'?y'?:/m);

    const reimported = parseSDCPNDocument(text);
    expect(reimported.ok).toBe(true);
    if (!reimported.ok) return;
    expect(reimported.hadMissingPositions).toBe(true);
  });

  it("writes format metadata first, then the sections in dependency order", () => {
    const sdcpn = parseFixture();

    const yamlText = serializeSDCPN({
      petriNetDefinition: sdcpn,
      title: "Test Net",
    });
    expect(yamlText.startsWith("version: 1\n")).toBe(true);

    const jsonText = serializeSDCPN({
      petriNetDefinition: sdcpn,
      title: "Test Net",
      format: "json",
    });
    const document = JSON.parse(jsonText) as Record<
      string,
      Record<string, unknown>[]
    >;
    expect(Object.keys(document)).toEqual([
      "version",
      "meta",
      "title",
      "description",
      "metadata",
      "parameters",
      "types",
      "differentialEquations",
      "components",
      "places",
      "componentInstances",
      "fusions",
      "transitions",
      "metrics",
      "scenarios",
    ]);
    expect(Object.keys(document.components![0]!)).toEqual([
      "name",
      "description",
      "metadata",
      "parameters",
      "types",
      "differentialEquations",
      "places",
      "componentInstances",
      "transitions",
    ]);
    expect(Object.keys(document.components![1]!)).toEqual([
      "name",
      "parameters",
      "types",
      "differentialEquations",
      "places",
      "componentInstances",
      "fusions",
      "transitions",
    ]);
  });

  it("writes no `fusions` key for a net that has none", () => {
    const { fusions: _fusions, ...withoutFusions } = sourceDocument;
    const parsed = parseSDCPNFile(withoutFusions);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    expect(parsed.sdcpn).not.toHaveProperty("fusions");

    const text = serializeSDCPN({
      petriNetDefinition: parsed.sdcpn,
      title: "Test Net",
      format: "json",
    });
    expect(JSON.parse(text)).not.toHaveProperty("fusions");
  });

  it("reads a fusion that carries a key this build does not know", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      fusions: sourceDocument.fusions.map((fusion) => ({
        ...fusion,
        addedLater: true,
      })),
    });

    expect(parsed.ok).toBe(true);
  });

  it("reads a fusion an older build wrote with a name, and drops the name", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      fusions: sourceDocument.fusions.map((fusion) => ({
        ...fusion,
        name: "Belt",
        description: "Carries parts between stages",
      })),
    });

    expect(parsed).toEqual(parseSDCPNFile(sourceDocument));
  });

  it("reads a fusion the editor would refuse, for the checks to report", () => {
    const [first] = sourceDocument.fusions;
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      fusions: [{ ...first!, members: first!.members.slice(0, 1) }],
    });

    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    expect(parsed.sdcpn.fusions?.[0]?.members).toHaveLength(1);
  });

  it("reads `interface: false` as a component that is no interface", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      components: sourceDocument.components.map((component) => ({
        ...component,
        interface: false,
      })),
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sdcpn.components?.[0]).not.toHaveProperty("interface");
  });

  it("writes an interface flag, an implements list and the document's bindings in their places", () => {
    const sdcpn = parseFixture();
    const iface = sdcpn.components![0]!;

    const text = serializeSDCPN({
      petriNetDefinition: {
        ...sdcpn,
        components: [
          { ...iface, interface: true },
          { ...iface, id: "fast", name: "Fast", implements: [iface.id] },
        ],
        implementations: [
          { interface: { id: iface.id }, component: { id: "fast" } },
        ],
      },
      title: "Test Net",
      format: "json",
    });
    const document = JSON.parse(text) as {
      implementations: unknown;
      components: Record<string, unknown>[];
    };

    const keys = Object.keys(document);
    expect(keys.indexOf("implementations")).toBe(
      keys.indexOf("components") + 1,
    );
    expect(document.implementations).toEqual([
      { interface: "Component1", component: "Fast" },
    ]);
    expect(Object.keys(document.components[0]!).slice(0, 4)).toEqual([
      "name",
      "description",
      "metadata",
      "interface",
    ]);
    expect(Object.keys(document.components[1]!).slice(0, 4)).toEqual([
      "name",
      "description",
      "metadata",
      "implements",
    ]);
    expect(document.components[1]!.implements).toEqual(["Component1"]);
  });

  it("writes and reads the visualizers of the root net and of a component", () => {
    const sdcpn = parseFixture();
    const component = sdcpn.components![0]!;
    const rootVisualizers = [
      {
        id: toPetrinautId("overview"),
        name: "Overview",
        title: "The whole line",
        code: "return <Visualizer.Svg />;",
      },
      {
        id: toPetrinautId("queues"),
        name: "Queues",
        code: "return <Visualizer.Svg>2</Visualizer.Svg>;",
      },
      {
        id: toPetrinautId("floor"),
        name: "Floor",
        // Drawn by a plugin, in that plugin's language.
        plugin: "example.floor",
        code: "return <Floor.Plan />;",
      },
    ];
    const componentVisualizers = [
      {
        id: toPetrinautId("detail"),
        name: "Detail",
        code: "return <Visualizer.Svg>1</Visualizer.Svg>;",
      },
    ];

    const text = serializeSDCPN({
      petriNetDefinition: {
        ...sdcpn,
        visualizers: rootVisualizers,
        components: [{ ...component, visualizers: componentVisualizers }],
      },
      title: "Test Net",
      format: "json",
    });
    const document = JSON.parse(text) as {
      visualizers: Record<string, unknown>[];
      components: Record<string, unknown>[];
    };

    // After the places they read, with the rest of the net's code.
    const keys = Object.keys(document);
    expect(keys.indexOf("visualizers")).toBe(keys.indexOf("transitions") + 1);
    const componentKeys = Object.keys(document.components[0]!);
    expect(componentKeys.indexOf("visualizers")).toBe(
      componentKeys.indexOf("transitions") + 1,
    );
    // In the order the net lists them: the first is the one a card draws.
    expect(document.visualizers.map(({ name }) => name)).toEqual([
      "Overview",
      "Queues",
      "Floor",
    ]);
    // Only a visualizer a plugin draws names one.
    expect(document.visualizers.map(({ plugin }) => plugin)).toEqual([
      undefined,
      undefined,
      "example.floor",
    ]);

    const parsed = parseSDCPNDocument(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(
      parsed.sdcpn.visualizers?.map(({ id: _id, ...visualizer }) => visualizer),
    ).toEqual(rootVisualizers.map(({ id: _id, ...visualizer }) => visualizer));
    expect(
      parsed.sdcpn.components?.[0]?.visualizers?.map(({ name, code }) => ({
        name,
        code,
      })),
    ).toEqual(componentVisualizers.map(({ name, code }) => ({ name, code })));
    // A net that has none carries no key for the list.
    expect(parseFixture()).not.toHaveProperty("visualizers");
  });

  it("reads the document's bindings and an instance's choice as references, converting their ids", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      implementations: [
        { interface: { id: "stage" }, component: { id: "fast-stage" } },
      ],
      componentInstances: [
        {
          id: "drill",
          name: "Drill",
          component: { id: "stage" },
          implementation: { id: "slow-stage" },
        },
      ],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sdcpn.implementations).toEqual([
      {
        interface: { id: toPetrinautId("stage") },
        component: { id: toPetrinautId("fast-stage") },
      },
    ]);
    expect(parsed.sdcpn.componentInstances?.[0]?.implementation).toEqual({
      id: toPetrinautId("slow-stage"),
    });
  });

  it("reads a component an instance, its choice or a binding gives by name", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      implementations: [{ interface: "Component1", component: "Component2" }],
      componentInstances: [
        {
          name: "Drill",
          component: "Component1",
          implementation: "Component2",
        },
      ],
      fusions: [],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sdcpn.implementations).toEqual([
      {
        interface: { id: toPetrinautId("component1") },
        component: { id: toPetrinautId("component2") },
      },
    ]);
    expect(parsed.sdcpn.componentInstances?.[0]).toMatchObject({
      id: toPetrinautId("entity:/componentInstance/Drill"),
      component: { id: toPetrinautId("component1") },
      implementation: { id: toPetrinautId("component2") },
    });
  });

  it("refuses bindings keyed by interface id, and an instance's choice that names no component", () => {
    const keyed = parseSDCPNFile({
      ...sourceDocument,
      implementations: { stage: "fast-stage" },
    });
    expect(keyed.ok).toBe(false);
    if (!keyed.ok) {
      expect(keyed.error).toContain("implementations");
    }

    const bare = parseSDCPNFile({
      ...sourceDocument,
      componentInstances: [
        {
          id: "drill",
          name: "Drill",
          component: { id: "stage" },
          implementation: "slow-stage",
        },
      ],
    });
    expect(bare).toEqual({
      ok: false,
      error:
        "Invalid SDCPN file: these references name nothing in the file: `implementation: slow-stage`",
    });
  });

  it("refuses an instance's choice given as null: an update clears a choice that way, a file holds none", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      componentInstances: [
        {
          id: "drill",
          name: "Drill",
          component: { id: "stage" },
          implementation: null,
        },
      ],
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("implementation");
    }
  });

  it("writes imports before the components, and reads them back with what names their components as written", () => {
    const sdcpn = parseFixture();
    const scale = { from: "@hashintel/logistics", id: "scale" };
    const importing = {
      ...sdcpn,
      imports: [{ id: "@hashintel/logistics" }],
      componentInstances: [
        {
          id: toPetrinautId("scale-1"),
          name: "ScaleA",
          component: scale,
          parameterValues: {},
          implementation: { from: "@hashintel/logistics", id: "belt" },
          x: 0,
          y: 0,
        },
      ],
      implementations: [{ interface: scale, component: scale }],
    };

    const text = serializeSDCPN({
      petriNetDefinition: importing,
      title: "Test Net",
      format: "json",
    });
    const keys = Object.keys(JSON.parse(text) as object);
    const parsed = parseSDCPNDocument(text);

    expect(keys.indexOf("imports")).toBe(keys.indexOf("components") - 1);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sdcpn.imports).toEqual(importing.imports);
    expect(parsed.sdcpn.componentInstances).toEqual([
      {
        ...importing.componentInstances[0],
        id: toPetrinautId("entity:/componentInstance/ScaleA"),
      },
    ]);
    expect(parsed.sdcpn.implementations).toEqual(importing.implementations);
  });

  it("reads a port of a component of an import as a document reads any id", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      imports: [{ id: "@hashintel/logistics" }],
      componentInstances: [
        {
          id: "scale-1",
          name: "ScaleA",
          component: { from: "@hashintel/logistics", id: "scale" },
        },
      ],
      fusions: [
        {
          id: "feed",
          name: "Feed",
          members: [
            { kind: "place", placeId: "p1" },
            {
              kind: "componentPort",
              componentInstanceId: "scale-1",
              portPlaceId: "in",
            },
          ],
        },
      ],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sdcpn.fusions?.[0]?.members[1]).toMatchObject({
      portPlaceId: toPetrinautId("in"),
    });
  });

  it("refuses an instance that names no component", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      componentInstances: [{ id: "drill", name: "Drill" }],
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("componentInstances.0.component");
    }
  });

  it("writes a component's colour and icon last, and leaves them out without visual info", () => {
    const sdcpn = parseFixture();
    const iconSvg = '<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/></svg>';
    const styled = {
      ...sdcpn,
      components: [
        { ...sdcpn.components![0]!, iconSvg, displayColor: "#3b82f6" },
      ],
    };

    const text = serializeSDCPN({
      petriNetDefinition: styled,
      title: "Test Net",
      format: "json",
    });
    const document = JSON.parse(text) as {
      components: Record<string, unknown>[];
    };
    expect(Object.keys(document.components[0]!).slice(-2)).toEqual([
      "displayColor",
      "iconSvg",
    ]);

    const reimported = parseSDCPNDocument(text);
    expect(reimported.ok).toBe(true);
    if (!reimported.ok) return;
    expect(reimported.sdcpn.components?.[0]).toMatchObject({
      iconSvg,
      displayColor: "#3b82f6",
    });

    const bare = serializeSDCPN({
      petriNetDefinition: styled,
      title: "Test Net",
      removeVisualInfo: true,
    });
    expect(bare).not.toContain("iconSvg");
    expect(bare).not.toContain("displayColor");
  });

  it("refuses a file whose component icon holds anything but shapes, naming the element", () => {
    const [component] = sourceDocument.components;
    const withIcon = (iconSvg: string) =>
      parseSDCPNFile({
        ...sourceDocument,
        components: [{ ...component, iconSvg }],
      });

    expect(withIcon('<svg viewBox="0 0 8 8"><rect/></svg>').ok).toBe(true);

    const refused = withIcon(
      '<svg viewBox="0 0 8 8"><g id="a"/><use href="#a"/></svg>',
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error).toContain("`use`");
    }
    expect(withIcon("<svg><title>Stage</title><rect/></svg>").ok).toBe(false);
  });

  it("rejects text that is neither YAML nor JSON via parseSDCPNDocument", () => {
    const result = parseSDCPNDocument("places: [");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Invalid SDCPN file");
    }
  });
});
