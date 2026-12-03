import { describe, expect, it } from "vitest";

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
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 100,
      y: 200,
    },
  ],
  transitions: [
    {
      id: "Serve",
      inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "true",
      transitionKernelCode:
        "const tokens = input.Queue;\nreturn { Queue: tokens };",
      x: 300,
      y: 200,
    },
  ],
  components: [
    {
      id: "Stage",
      description: "A component",
      metadata: { origin: "test" },
      places: [
        {
          id: "Done",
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
      id: "Line",
      places: [
        {
          id: "Buffer",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
      componentInstances: [
        {
          id: "Nested",
          component: { id: "Stage" },
          x: 0,
          y: 0,
        },
      ],
      fusions: [
        {
          id: "Join",
          members: [
            { kind: "place", placeId: "Buffer" },
            {
              kind: "componentPort",
              componentInstanceId: "Nested",
              portPlaceId: "Done",
            },
          ],
        },
      ],
    },
  ],
  componentInstances: [
    {
      id: "Stage1",
      component: { id: "Stage" },
      x: 0,
      y: 0,
    },
  ],
  fusions: [
    {
      id: "Handover",
      members: [
        { kind: "place", placeId: "Queue" },
        {
          kind: "componentPort",
          componentInstanceId: "Stage1",
          portPlaceId: "Done",
        },
      ],
    },
  ],
};

/**
 * A document as a build before readable ids saved it: every entity has an
 * opaque id and a name, and code reads by name.
 */
const olderDocument = {
  version: 1,
  meta: { generator: "Petrinaut" },
  title: "Test Net",
  description: "A test net",
  metadata: { source: "test" },
  parameters: [
    {
      id: "x1",
      name: "Service rate",
      variableName: "service_rate",
      type: "real",
      defaultValue: "2",
    },
  ],
  types: [
    {
      id: "c1",
      name: "Customer",
      iconSlug: "circle",
      displayColor: "#808080",
      elements: [{ elementId: "e1", name: "waitTime", type: "real" }],
    },
  ],
  places: [
    {
      id: "p1",
      name: "Place 1",
      colorId: "c1",
      dynamicsEnabled: false,
      x: 100,
      y: 200,
    },
  ],
  transitions: [
    {
      id: "t1",
      name: "Transition 1",
      inputArcs: [{ placeId: "p1", weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "true",
      transitionKernelCode:
        'const tokens = input["Place 1"];\nreturn { "Place 1": tokens };',
      x: 300,
      y: 200,
    },
  ],
  components: [
    {
      id: "component1",
      name: "Component 1",
      description: "A component",
      metadata: { origin: "test" },
      places: [
        {
          id: "port1",
          name: "Port 1",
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
      name: "Component 2",
      places: [
        {
          id: "inner1",
          name: "Inner 1",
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
          name: "Nested 1",
          component: { id: "component1" },
          x: 0,
          y: 0,
        },
      ],
      fusions: [
        {
          id: "fusion2",
          name: "Fusion 2",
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
      name: "Instance 1",
      component: { id: "component1" },
      x: 0,
      y: 0,
    },
  ],
  fusions: [
    {
      id: "fusion1",
      name: "Fusion 1",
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
  metrics: [
    {
      id: "m1",
      name: "Queue length",
      code: 'return state.places["Place 1"].count;',
    },
  ],
  scenarios: [
    {
      id: "s1",
      name: "Busy day",
      scenarioParameters: [
        { type: "integer", identifier: "arrivals", default: 20 },
      ],
      parameterOverrides: { x1: "scenario.arrivals / 10" },
      initialState: { type: "per_place", content: { p1: [[0]] } },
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

/** Every key of `value` and of what it holds, at any depth. */
const keysWithin = (value: unknown, keys = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) {
    for (const item of value) {
      keysWithin(item, keys);
    }
  } else if (typeof value === "object" && value !== null) {
    for (const [key, nested] of Object.entries(value)) {
      keys.add(key);
      keysWithin(nested, keys);
    }
  }
  return keys;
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
    expect(reimported.sdcpn).toEqual(sdcpn);
    expect(reimported.hadMissingPositions).toBe(false);
    expect(reimported.idMigration).toBeNull();
  });

  it("serializes to JSON on request and round-trips through parseSDCPNDocument", () => {
    const sdcpn = parseFixture();

    const text = serializeSDCPN({
      petriNetDefinition: sdcpn,
      title: "Test Net",
      format: "json",
    });

    expect(JSON.parse(text)).toMatchObject({ version: 1, title: "Test Net" });

    const reimported = parseSDCPNDocument(text);
    expect(reimported.ok).toBe(true);
    if (!reimported.ok) return;
    expect(reimported.sdcpn).toEqual(sdcpn);
    expect(reimported.idMigration).toBeNull();
  });

  it("writes the ids of a document as they are, and reads them back as written", () => {
    const sdcpn = parseFixture();

    const document = JSON.parse(
      serializeSDCPN({
        petriNetDefinition: sdcpn,
        title: "Test Net",
        format: "json",
      }),
    ) as typeof sourceDocument;

    expect(document.places.map(({ id }) => id)).toEqual(["Queue"]);
    expect(document.transitions[0]).toMatchObject({
      id: "Serve",
      inputArcs: [{ placeId: "Queue" }],
    });
    expect(document.components.map(({ id }) => id)).toEqual(["Stage", "Line"]);
    expect(document.componentInstances).toMatchObject([
      { id: "Stage1", component: { id: "Stage" } },
    ]);
    expect(document.fusions).toEqual(sourceDocument.fusions);
  });

  it.each(["yaml", "json"] as const)(
    "round-trips a document brought to readable ids through %s: the file it writes needs no id migration",
    (format) => {
      const migrated = parseSDCPNFile(olderDocument);
      if (!migrated.ok) {
        throw new Error(migrated.error);
      }
      expect(migrated.idMigration).not.toBeNull();
      expect(migrated.idMigration?.unrewritten).toEqual([]);

      const { title, ...petriNetDefinition } = migrated.sdcpn;
      const text = serializeSDCPN({ petriNetDefinition, title, format });

      expect(parseSDCPNDocument(text)).toEqual({
        ok: true,
        sdcpn: migrated.sdcpn,
        hadMissingPositions: false,
        idMigration: null,
      });
    },
  );

  it("writes a document brought to readable ids with the names it had as ids, and no key of the older shape", () => {
    const migrated = parseSDCPNFile(olderDocument);
    if (!migrated.ok) {
      throw new Error(migrated.error);
    }
    const { title, ...petriNetDefinition } = migrated.sdcpn;

    const { parameters, ...written } = JSON.parse(
      serializeSDCPN({ petriNetDefinition, title, format: "json" }),
    ) as Record<string, unknown>;

    expect(written).toMatchObject({
      types: [{ id: "Customer", elements: [{ id: "wait_time" }] }],
      places: [{ id: "Place1", colorId: "Customer" }],
      transitions: [
        {
          id: "Transition1",
          inputArcs: [{ placeId: "Place1" }],
          transitionKernelCode:
            "const tokens = input.Place1;\nreturn { Place1: tokens };",
        },
      ],
      components: [
        { id: "Component1", places: [{ id: "Port1" }] },
        {
          id: "Component2",
          places: [{ id: "Inner1" }],
          componentInstances: [
            { id: "Nested1", component: { id: "Component1" } },
          ],
          fusions: [
            {
              id: "Fusion2",
              members: [
                { kind: "place", placeId: "Inner1" },
                {
                  kind: "componentPort",
                  componentInstanceId: "Nested1",
                  portPlaceId: "Port1",
                },
              ],
            },
          ],
        },
      ],
      componentInstances: [
        { id: "Instance1", component: { id: "Component1" } },
      ],
      fusions: [
        {
          id: "Fusion1",
          members: [
            { kind: "place", placeId: "Place1" },
            {
              kind: "componentPort",
              componentInstanceId: "Instance1",
              portPlaceId: "Port1",
            },
          ],
        },
      ],
      metrics: [
        { id: "queue_length", code: "return state.places.Place1.count;" },
      ],
      scenarios: [
        {
          id: "busy_day",
          scenarioParameters: [{ type: "integer", id: "arrivals" }],
          parameterOverrides: { service_rate: "scenario.arrivals / 10" },
          initialState: { type: "per_place", content: { Place1: [[0]] } },
        },
      ],
    });
    // A parameter is the one entity that keeps a name: it is its label.
    expect(parameters).toEqual([
      {
        id: "service_rate",
        name: "Service rate",
        type: "real",
        defaultValue: "2",
      },
    ]);
    const keys = keysWithin(written);
    for (const olderKey of [
      "name",
      "variableName",
      "elementId",
      "identifier",
    ]) {
      expect(keys).not.toContain(olderKey);
    }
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
      "id",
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
      "id",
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

  it("reads a fusion without a name: its id is all that names it", () => {
    const parsed = parseSDCPNFile(sourceDocument);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sdcpn.fusions).toEqual(sourceDocument.fusions);
    expect(parsed.sdcpn.fusions?.[0]).not.toHaveProperty("name");
    expect(parsed.idMigration).toBeNull();
  });

  it("takes the name of a fusion saved before ids were readable as its id", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      fusions: sourceDocument.fusions.map((fusion) => ({
        ...fusion,
        id: "fusion1",
        name: "Hand over",
      })),
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sdcpn.fusions).toEqual([
      { id: "HandOver", members: sourceDocument.fusions[0]!.members },
    ]);
    expect(parsed.idMigration).not.toBeNull();
  });

  it("refuses a fusion without an id", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      fusions: sourceDocument.fusions.map(({ id: _id, ...unnamed }) => unnamed),
    });

    expect(parsed).toEqual({
      ok: false,
      error:
        "Invalid SDCPN file: fusions.0.id: Invalid input: expected string, received undefined",
    });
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
          { ...iface, id: "FastStage", implements: [iface.id] },
        ],
        implementations: [
          { interface: { id: iface.id }, component: { id: "FastStage" } },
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
      { interface: { id: iface.id }, component: { id: "FastStage" } },
    ]);
    expect(Object.keys(document.components[0]!).slice(0, 4)).toEqual([
      "id",
      "description",
      "metadata",
      "interface",
    ]);
    expect(Object.keys(document.components[1]!).slice(0, 4)).toEqual([
      "id",
      "description",
      "metadata",
      "implements",
    ]);
  });

  it("reads the document's bindings and an instance's choice as references, with their ids as written", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      implementations: [
        // No component has the id `fast-stage`, nor could one: a reference
        // is kept as written all the same, for the checks to report.
        { interface: { id: "Stage" }, component: { id: "fast-stage" } },
      ],
      componentInstances: [
        {
          id: "Drill",
          component: { id: "Stage" },
          implementation: { id: "SlowStage" },
        },
      ],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sdcpn.implementations).toEqual([
      { interface: { id: "Stage" }, component: { id: "fast-stage" } },
    ]);
    expect(parsed.sdcpn.componentInstances?.[0]).toMatchObject({
      id: "Drill",
      component: { id: "Stage" },
      implementation: { id: "SlowStage" },
    });
    expect(parsed.idMigration).toBeNull();
  });

  it("carries the ids an older document's components take into its bindings and an instance's choice", () => {
    const parsed = parseSDCPNFile({
      ...olderDocument,
      components: [
        { ...olderDocument.components[0]!, interface: true },
        {
          ...olderDocument.components[1]!,
          implements: ["component1"],
        },
      ],
      implementations: [
        { interface: { id: "component1" }, component: { id: "component2" } },
      ],
      componentInstances: [
        {
          ...olderDocument.componentInstances[0]!,
          implementation: { id: "component2" },
        },
      ],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sdcpn.implementations).toEqual([
      { interface: { id: "Component1" }, component: { id: "Component2" } },
    ]);
    expect(parsed.sdcpn.components?.[1]?.implements).toEqual(["Component1"]);
    expect(parsed.sdcpn.componentInstances?.[0]).toMatchObject({
      id: "Instance1",
      component: { id: "Component1" },
      implementation: { id: "Component2" },
    });
  });

  it("refuses bindings keyed by interface id, and an instance's choice given as a bare id", () => {
    const keyed = parseSDCPNFile({
      ...sourceDocument,
      implementations: { Stage: "FastStage" },
    });
    expect(keyed.ok).toBe(false);
    if (!keyed.ok) {
      expect(keyed.error).toContain("implementations");
    }

    const bare = parseSDCPNFile({
      ...sourceDocument,
      componentInstances: [
        {
          id: "Drill",
          component: { id: "Stage" },
          implementation: "SlowStage",
        },
      ],
    });
    expect(bare.ok).toBe(false);
    if (!bare.ok) {
      expect(bare.error).toContain("implementation");
    }
  });

  it("refuses an instance's choice given as null: an update clears a choice that way, a file holds none", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      componentInstances: [
        {
          id: "Drill",
          component: { id: "Stage" },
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
    const scale = { from: "@hashintel/logistics", id: "Scale" };
    const importing = {
      ...sdcpn,
      imports: [{ id: "@hashintel/logistics" }],
      componentInstances: [
        {
          id: "ScaleA",
          component: scale,
          parameterValues: {},
          implementation: { from: "@hashintel/logistics", id: "Belt" },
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
    expect(parsed.sdcpn.componentInstances).toEqual(
      importing.componentInstances,
    );
    expect(parsed.sdcpn.implementations).toEqual(importing.implementations);
  });

  it("reads a port of a component of an import as a document reads any id", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      imports: [{ id: "@hashintel/logistics" }],
      componentInstances: [
        {
          id: "ScaleA",
          component: { from: "@hashintel/logistics", id: "Scale" },
        },
      ],
      fusions: [
        {
          id: "Feed",
          members: [
            { kind: "place", placeId: "Queue" },
            {
              kind: "componentPort",
              componentInstanceId: "ScaleA",
              portPlaceId: "In",
            },
          ],
        },
      ],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    // As written: the import is not at hand to say whether it has the port.
    expect(parsed.sdcpn.fusions?.[0]?.members[1]).toEqual({
      kind: "componentPort",
      componentInstanceId: "ScaleA",
      portPlaceId: "In",
    });
  });

  it("leaves what an older document names of an import as written", () => {
    const parsed = parseSDCPNFile({
      ...olderDocument,
      imports: [{ id: "@hashintel/logistics" }],
      componentInstances: [
        {
          id: "scale-1",
          name: "Scale A",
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
    // The instance and the place are of this document and take their ids;
    // the component and its port are of the import, which is not at hand.
    expect(parsed.sdcpn.componentInstances?.[0]).toMatchObject({
      id: "ScaleA",
      component: { from: "@hashintel/logistics", id: "scale" },
    });
    expect(parsed.sdcpn.fusions).toEqual([
      {
        id: "Feed",
        members: [
          { kind: "place", placeId: "Place1" },
          {
            kind: "componentPort",
            componentInstanceId: "ScaleA",
            portPlaceId: "in",
          },
        ],
      },
    ]);
  });

  it("refuses an instance that names no component", () => {
    const parsed = parseSDCPNFile({
      ...sourceDocument,
      componentInstances: [{ id: "Drill" }],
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
