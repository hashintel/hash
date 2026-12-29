import { describe, expect, it } from "vitest";

import { MAX_DIFFERENTIAL_EQUATION_ARITY } from "../document/equation-arity";
import { toPetrinautId } from "../document/petrinaut-id";
import {
  parseSDCPNDocument,
  parseSDCPNFile,
  parseSDCPNSnapshot,
} from "./parse-sdcpn-file";

const idOf = toPetrinautId;

const minimalPlace = {
  id: "p1",
  name: "Place 1",
  colorId: null,
  dynamicsEnabled: false,
  x: 100,
  y: 200,
};

const minimalTransition = {
  id: "t1",
  name: "Transition 1",
  inputArcs: [{ placeId: "p1", weight: 1 }],
  outputArcs: [],
  lambdaType: "predicate" as const,
  lambdaCode: "true",
  transitionKernelCode: "",
  x: 300,
  y: 200,
};

const minimalSDCPN = {
  title: "Test Net",
  places: [minimalPlace],
  transitions: [minimalTransition],
};

describe("parseSDCPNFile", () => {
  describe("versioned format (v1)", () => {
    it("parses a valid versioned file", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.title).toBe("Test Net");
      expect(result.sdcpn.places).toHaveLength(1);
      expect(result.sdcpn.transitions).toHaveLength(1);
      expect(result.hadMissingPositions).toBe(false);
    });

    it("parses a versioned file without meta", () => {
      const result = parseSDCPNFile({
        version: 1,
        ...minimalSDCPN,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.title).toBe("Test Net");
    });

    it("refuses two visualizers of one id, in one net or in two", () => {
      const visualizer = (name: string, id: string) => ({ id, name, code: "" });
      const component = {
        id: "desk",
        name: "Desk",
        places: [],
        transitions: [],
        visualizers: [visualizer("Beta", "view")],
      };
      const parse = (parts: object) =>
        parseSDCPNFile({ version: 1, ...minimalSDCPN, ...parts });
      const refusal = {
        ok: false,
        error:
          "Invalid SDCPN file: the ID of the visualizer `Beta` is the ID of another visualizer. Every visualizer has its own ID.",
      };

      expect(
        parse({
          visualizers: [
            visualizer("Alpha", "view"),
            visualizer("Beta", "view"),
          ],
        }),
      ).toEqual(refusal);
      expect(
        parse({
          visualizers: [visualizer("Alpha", "view")],
          components: [component],
        }),
      ).toEqual(refusal);
      expect(
        parse({
          visualizers: [visualizer("Alpha", "own")],
          components: [component],
        }).ok,
      ).toBe(true);
    });

    it("defaults optional arrays (types, parameters, differentialEquations)", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.types).toEqual([]);
      expect(result.sdcpn.parameters).toEqual([]);
      expect(result.sdcpn.differentialEquations).toEqual([]);
    });

    it.each([
      ["real", "not-a-number", "Default value must be a finite number"],
      ["integer", "1.5", "Default value must be an integer"],
      ["boolean", "1", 'Default value must be "true" or "false"'],
    ] as const)(
      "rejects an invalid %s parameter default",
      (type, defaultValue, message) => {
        const result = parseSDCPNFile({
          version: 1,
          meta: { generator: "Petrinaut" },
          ...minimalSDCPN,
          parameters: [
            {
              id: "parameter",
              name: "parameter",
              title: "Parameter",
              type,
              defaultValue,
            },
          ],
        });

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain(message);
        }
      },
    );

    it("preserves read arc types during import", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        transitions: [
          {
            ...minimalTransition,
            inputArcs: [{ placeId: "p1", weight: 1, type: "read" }],
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.transitions[0]?.inputArcs[0]?.type).toBe("read");
    });

    it("parses components and component instances", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        componentInstances: [
          {
            id: "instance-1",
            name: "Reusable instance",
            component: { id: "component-1" },
            parameterValues: {},
            x: 500,
            y: 600,
          },
        ],
        components: [
          {
            id: "component-1",
            name: "Reusable component",
            places: [
              {
                id: "component-place-1",
                name: "Port",
                colorId: null,
                dynamicsEnabled: false,
                isPort: true,
                x: 0,
                y: 0,
              },
            ],
            transitions: [],
            types: [],
            differentialEquations: [],
            parameters: [],
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.componentInstances?.[0]).toMatchObject({
        id: idOf("instance-1"),
        component: { id: toPetrinautId("component-1") },
      });
      expect(result.sdcpn.components?.[0]?.id).toBe(
        toPetrinautId("component-1"),
      );
      expect(result.sdcpn.components?.[0]?.places[0]?.isPort).toBe(true);
    });

    it("preserves component-port arc endpoints during import", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        transitions: [
          {
            ...minimalTransition,
            outputArcs: [
              {
                endpoint: {
                  kind: "componentPort",
                  componentInstanceId: "instance-1",
                  portPlaceId: "component-place-1",
                },
                weight: 1,
              },
            ],
          },
        ],
        componentInstances: [
          {
            id: "instance-1",
            name: "Reusable instance",
            component: { id: "component-1" },
            parameterValues: {},
            x: 500,
            y: 600,
          },
        ],
        components: [
          {
            id: "component-1",
            name: "Reusable component",
            places: [
              {
                id: "component-place-1",
                name: "Port",
                colorId: null,
                dynamicsEnabled: false,
                isPort: true,
                x: 0,
                y: 0,
              },
            ],
            transitions: [],
            types: [],
            differentialEquations: [],
            parameters: [],
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.transitions[0]?.outputArcs[0]).toEqual({
        endpoint: {
          kind: "componentPort",
          componentInstanceId: idOf("instance-1"),
          portPlaceId: idOf("component-place-1"),
        },
        weight: 1,
      });
    });

    it("preserves relaxed scenario and metric import defaults", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        scenarios: [{ id: "scenario-1", name: "Scenario One" }],
        metrics: [{ id: "metric-1", name: "Metric One" }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.scenarios?.[0]).toMatchObject({
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      });
      expect(result.sdcpn.metrics?.[0]?.expression).toBe("");
      expect(result.sdcpn.metrics?.[0]).not.toHaveProperty("code");
    });

    it("reads a metric as its expression, or as the TypeScript of an older file", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        metrics: [
          { id: "metric-1", name: "Written", expression: "1 + 1" },
          { id: "metric-2", name: "Older", code: "return 2;" },
          { id: "metric-3", name: "Both", expression: "3", code: "return 3;" },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(
        result.sdcpn.metrics?.map(({ expression, code }) => ({
          expression,
          code,
        })),
      ).toEqual([
        { expression: "1 + 1", code: undefined },
        { expression: undefined, code: "return 2;" },
        { expression: "3", code: undefined },
      ]);
    });

    it("defaults optional transition lambda and kernel fields", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        transitions: [
          {
            id: "t1",
            name: "Transition 1",
            inputArcs: [{ placeId: "p1", weight: 1 }],
            outputArcs: [],
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.transitions[0]).toMatchObject({
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
      });
    });

    it("defaults optional place colour and dynamics fields", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        places: [{ id: "p1", name: "Place 1" }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places[0]).toMatchObject({
        colorId: null,
        dynamicsEnabled: false,
      });
    });

    it("defaults optional input and output arc weights", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        transitions: [
          {
            ...minimalTransition,
            inputArcs: [{ placeId: "p1" }],
            outputArcs: [{ placeId: "p1" }],
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.transitions[0]?.inputArcs[0]).toMatchObject({
        weight: 1,
        type: "standard",
      });
      expect(result.sdcpn.transitions[0]?.outputArcs[0]).toMatchObject({
        weight: 1,
      });
    });

    it("preserves explicit place colour and arc weights, migrating a legacy equation reference", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        places: [
          {
            id: "p1",
            name: "Place 1",
            colorId: "c1",
            dynamicsEnabled: true,
            differentialEquationId: "de1",
            dynamics: [{ differentialEquationId: "de2" }],
            x: 100,
            y: 200,
          },
        ],
        transitions: [
          {
            ...minimalTransition,
            inputArcs: [{ placeId: "p1", weight: 3, type: "read" }],
            outputArcs: [{ placeId: "p1", weight: 3 }],
          },
        ],
        types: [{ id: "c1", name: "Colour 1", elements: [] }],
        differentialEquations: [
          { id: "de1", name: "Equation 1", colorId: "c1", code: "" },
          { id: "de2", name: "Pairwise", colorId: "c1", code: "", arity: 2 },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places[0]).toMatchObject({
        colorId: idOf("c1"),
        dynamicsEnabled: true,
        dynamics: [
          { differentialEquationId: idOf("de1") },
          { differentialEquationId: idOf("de2") },
        ],
      });
      expect(result.sdcpn.places[0]).not.toHaveProperty(
        "differentialEquationId",
      );
      expect(result.sdcpn.differentialEquations).toMatchObject([
        { id: idOf("de1"), arity: 1 },
        { id: idOf("de2"), arity: 2 },
      ]);
      expect(result.sdcpn.transitions[0]?.inputArcs[0]).toMatchObject({
        weight: 3,
        type: "read",
      });
      expect(result.sdcpn.transitions[0]?.outputArcs[0]).toMatchObject({
        weight: 3,
      });
    });

    it("rejects an equation that couples more tokens than the bound", () => {
      const withArity = (arity: number) =>
        parseSDCPNFile({
          version: 1,
          meta: { generator: "Petrinaut" },
          ...minimalSDCPN,
          types: [{ id: "c1", name: "Colour 1", elements: [] }],
          differentialEquations: [
            { id: "de1", name: "Equation 1", colorId: "c1", code: "", arity },
          ],
        });
      expect(withArity(MAX_DIFFERENTIAL_EQUATION_ARITY).ok).toBe(true);
      const result = withArity(MAX_DIFFERENTIAL_EQUATION_ARITY + 1);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("arity");
    });

    it("strips version and meta from the returned sdcpn", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect("version" in result.sdcpn).toBe(false);
      expect("meta" in result.sdcpn).toBe(false);
    });
  });

  describe("a file that names its objects", () => {
    const written = (inputPlace: string) => `
version: 1
title: Support queue
types:
  - name: Ticket
    elements:
      - name: age
        type: real
places:
  - name: Inbox
    type: Ticket
  - name: Done
transitions:
  - name: Serve
    inputArcs:
      - place: ${inputPlace}
    outputArcs:
      - place: Done
`;

    it("reads a file written by hand without an id, each reference by name", () => {
      const result = parseSDCPNDocument(written("Inbox"));

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { places, transitions, types } = result.sdcpn;
      expect(places.map(({ id }) => id)).toEqual([
        idOf("entity:/place/Inbox"),
        idOf("entity:/place/Done"),
      ]);
      expect(places[0]?.colorId).toBe(types[0]?.id);
      expect(places[1]?.colorId).toBeNull();
      expect(types[0]?.elements[0]?.id).toBe(idOf("attribute:/Ticket/age"));
      expect(transitions[0]?.inputArcs).toEqual([
        { placeId: places[0]?.id, weight: 1, type: "standard" },
      ]);
      expect(transitions[0]?.outputArcs).toEqual([
        { placeId: places[1]?.id, weight: 1 },
      ]);
      expect(result.nameChanges).toBeNull();
    });

    it("finds what a reference names before the name is brought to its rule", () => {
      const result = parseSDCPNDocument(
        written("Inbox").replaceAll("Inbox", "In box"),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const [inbox] = result.sdcpn.places;
      expect(inbox).toMatchObject({ name: "InBox", title: "In box" });
      expect(result.sdcpn.transitions[0]?.inputArcs[0]?.placeId).toBe(
        inbox?.id,
      );
    });

    it("refuses a reference that names nothing in the file, and says which", () => {
      expect(parseSDCPNDocument(written("Inbx"))).toEqual({
        ok: false,
        error:
          "Invalid SDCPN file: these references name nothing in the file: `place: Inbx`",
      });
    });
  });

  describe("names", () => {
    it("brings each name to the rule of its kind and says what changed", () => {
      const result = parseSDCPNFile({
        version: 1,
        ...minimalSDCPN,
        transitions: [
          {
            ...minimalTransition,
            lambdaCode: 'return input["Place 1"].length > 0;',
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places[0]).toMatchObject({
        id: idOf("p1"),
        name: "Place1",
        title: "Place 1",
      });
      expect(result.sdcpn.transitions[0]).toMatchObject({
        name: "Transition1",
        title: "Transition 1",
        lambdaCode: "return input.Place1.length > 0;",
      });
      expect(result.nameChanges).toEqual({
        renamed: [
          {
            kind: "place",
            componentId: null,
            id: idOf("p1"),
            from: "Place 1",
            to: "Place1",
          },
          {
            kind: "transition",
            componentId: null,
            id: idOf("t1"),
            from: "Transition 1",
            to: "Transition1",
          },
        ],
        unrewritten: [],
      });
    });

    it("reports no change where every name of the file stands", () => {
      const result = parseSDCPNFile({
        version: 1,
        title: "Test Net",
        places: [{ ...minimalPlace, name: "Queue" }],
        transitions: [{ ...minimalTransition, name: "Serve" }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.nameChanges).toBeNull();
    });
  });

  describe("a snapshot", () => {
    it("is read like a file, with every name left as written", () => {
      const result = parseSDCPNSnapshot({ version: 1, ...minimalSDCPN });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places[0]).toEqual({
        ...minimalPlace,
        id: idOf("p1"),
      });
      expect(result.nameChanges).toBeNull();
    });
  });

  describe("description and metadata", () => {
    it("preserves description and metadata on every element that carries them", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        description: "A test net",
        metadata: { source: "flow-1", tags: ["a", "b"], nested: { n: 1 } },
        places: [{ ...minimalPlace, description: "A place" }],
        transitions: [
          {
            ...minimalTransition,
            description: "A transition",
            metadata: { stepKind: "action" },
          },
        ],
        types: [
          {
            id: "c1",
            name: "Colour 1",
            description: "A colour",
            iconSlug: "circle",
            displayColor: "#FF0000",
            elements: [],
          },
        ],
        componentInstances: [
          {
            id: "instance-1",
            name: "Instance1",
            description: "An instance",
            metadata: { origin: "imported" },
            component: { id: "component-1" },
            parameterValues: {},
            x: 0,
            y: 0,
          },
        ],
        components: [
          {
            id: "component-1",
            name: "Component 1",
            description: "A component",
            metadata: { origin: "imported" },
            places: [],
            transitions: [],
            types: [],
            differentialEquations: [],
            parameters: [],
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.description).toBe("A test net");
      expect(result.sdcpn.metadata).toEqual({
        source: "flow-1",
        tags: ["a", "b"],
        nested: { n: 1 },
      });
      expect(result.sdcpn.places[0]?.description).toBe("A place");
      expect(result.sdcpn.transitions[0]?.description).toBe("A transition");
      expect(result.sdcpn.transitions[0]?.metadata).toEqual({
        stepKind: "action",
      });
      expect(result.sdcpn.types[0]?.description).toBe("A colour");
      expect(result.sdcpn.componentInstances?.[0]).toMatchObject({
        description: "An instance",
        metadata: { origin: "imported" },
      });
      expect(result.sdcpn.components?.[0]).toMatchObject({
        description: "A component",
        metadata: { origin: "imported" },
      });
    });

    it("parses files without description or metadata", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.description).toBeUndefined();
      expect(result.sdcpn.metadata).toBeUndefined();
      expect(result.sdcpn.places[0]?.description).toBeUndefined();
      expect(result.sdcpn.transitions[0]?.metadata).toBeUndefined();
    });

    it("preserves description and metadata in the legacy format", () => {
      const result = parseSDCPNFile({
        ...minimalSDCPN,
        description: "A test net",
        metadata: { source: "flow-1" },
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.description).toBe("A test net");
      expect(result.sdcpn.metadata).toEqual({ source: "flow-1" });
    });
  });

  describe("legacy format (no version)", () => {
    it("parses a valid legacy file", () => {
      const result = parseSDCPNFile(minimalSDCPN);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.title).toBe("Test Net");
      expect(result.sdcpn.places).toHaveLength(1);
    });

    it("defaults optional arrays", () => {
      const result = parseSDCPNFile(minimalSDCPN);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.types).toEqual([]);
      expect(result.sdcpn.parameters).toEqual([]);
      expect(result.sdcpn.differentialEquations).toEqual([]);
    });
  });

  describe("missing positions", () => {
    it("reports hadMissingPositions when places lack x/y", () => {
      const result = parseSDCPNFile({
        ...minimalSDCPN,
        places: [{ ...minimalPlace, x: undefined, y: undefined }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.hadMissingPositions).toBe(true);
    });

    it("reports hadMissingPositions when transitions lack x/y", () => {
      const result = parseSDCPNFile({
        ...minimalSDCPN,
        transitions: [{ ...minimalTransition, x: undefined, y: undefined }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.hadMissingPositions).toBe(true);
    });

    it("reports hadMissingPositions when component instances lack x/y", () => {
      const result = parseSDCPNFile({
        ...minimalSDCPN,
        componentInstances: [
          {
            id: "instance-1",
            name: "Reusable instance",
            component: { id: "component-1" },
            parameterValues: {},
            x: undefined,
            y: undefined,
          },
        ],
        components: [
          {
            id: "component-1",
            name: "Reusable component",
            places: [],
            transitions: [],
            types: [],
            differentialEquations: [],
            parameters: [],
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.hadMissingPositions).toBe(true);
      expect(result.sdcpn.componentInstances?.[0]?.x).toBe(0);
      expect(result.sdcpn.componentInstances?.[0]?.y).toBe(0);
    });

    it("fills missing positions with 0", () => {
      const result = parseSDCPNFile({
        ...minimalSDCPN,
        places: [{ ...minimalPlace, x: undefined, y: undefined }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places[0]!.x).toBe(0);
      expect(result.sdcpn.places[0]!.y).toBe(0);
    });

    it("does not report missing positions when only type visual info is absent", () => {
      const result = parseSDCPNFile({
        ...minimalSDCPN,
        types: [
          {
            id: "c1",
            name: "Color",
            elements: [{ id: "e1", name: "val", type: "real" }],
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.hadMissingPositions).toBe(false);
    });

    it("fills missing type visual info with defaults", () => {
      const result = parseSDCPNFile({
        ...minimalSDCPN,
        types: [
          {
            id: "c1",
            name: "Color",
            elements: [{ id: "e1", name: "val", type: "real" }],
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.types[0]!.iconSlug).toBe("circle");
      expect(result.sdcpn.types[0]!.displayColor).toBe("#808080");
    });

    it("preserves existing positions", () => {
      const result = parseSDCPNFile(minimalSDCPN);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.hadMissingPositions).toBe(false);
      expect(result.sdcpn.places[0]!.x).toBe(100);
      expect(result.sdcpn.places[0]!.y).toBe(200);
    });
  });

  describe("version handling", () => {
    it("rejects unsupported future versions", () => {
      const result = parseSDCPNFile({
        version: 999,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toBe("Unsupported SDCPN file format version");
    });

    it("shows Zod errors for supported version with invalid structure", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        title: "Test",
        // missing places and transitions
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("Invalid SDCPN file");
      expect(result.error).not.toContain("Unsupported");
    });

    it("rejects version: 0", () => {
      const result = parseSDCPNFile({
        version: 0,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
      });

      expect(result.ok).toBe(false);
    });
  });

  describe("invalid input", () => {
    it("rejects null", () => {
      const result = parseSDCPNFile(null);
      expect(result.ok).toBe(false);
    });

    it("rejects a string", () => {
      const result = parseSDCPNFile("not a json object");
      expect(result.ok).toBe(false);
    });

    it("rejects an empty object", () => {
      const result = parseSDCPNFile({});
      expect(result.ok).toBe(false);
    });

    it("rejects a file missing required fields", () => {
      const result = parseSDCPNFile({
        title: "Test",
        places: [],
        // missing transitions
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("Invalid SDCPN file");
    });

    it("includes error details for invalid files", () => {
      const result = parseSDCPNFile({ title: "Test" });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.length).toBeGreaterThan(0);
    });
  });

  describe("reserved property names", () => {
    it("converts ids colliding with Object.prototype members", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        places: [{ ...minimalPlace, id: "__proto__" }],
        transitions: [],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places[0]?.id).toBe(toPetrinautId("__proto__"));
    });

    it("rejects colour element names colliding with Object.prototype members", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        types: [
          {
            id: "c1",
            name: "Colour 1",
            elements: [{ id: "e1", name: "constructor", type: "real" }],
          },
        ],
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain('colour element name "constructor"');
    });

    it("rejects reserved names in the legacy format too", () => {
      const result = parseSDCPNFile({
        ...minimalSDCPN,
        types: [
          {
            id: "c1",
            name: "Colour 1",
            elements: [{ id: "e1", name: "constructor", type: "real" }],
          },
        ],
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain('colour element name "constructor"');
    });
  });
});
