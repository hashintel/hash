import { describe, expect, test } from "vitest";
import { z } from "zod";

import { generateArcId } from "@hashintel/petrinaut-core";
import { petrinautAiTools } from "@hashintel/petrinaut-core/ai";

import { brunchTools } from "../constants";
import {
  createdIdsOf,
  elementIdPositionsIn,
  elementIdPositionsOf,
  heldIdRefusal,
  resolveElementReferences,
  resolvesElementReferences,
  storedIdIn,
} from "./element-references";

const placeId = "804f5a1e-0000-4000-8000-000000000001";
const transitionId = "622c0d3a-0000-4000-8000-000000000002";
const typeId = "aaaa0000-0000-4000-8000-000000000003";

const assigned: Record<string, string> = {
  "804f": placeId,
  "622c": transitionId,
  aaaa: typeId,
  "1000": "10000000-0000-4000-8000-000000000004",
};
const storedOf = storedIdIn(assigned);

describe("resolveElementReferences", () => {
  test("resolves addArc's transition and place", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "addArc",
      input: {
        transitionId: "622c",
        arcDirection: "input",
        placeId: "804f",
        weight: 1,
      },
      storedOf,
    });
    expect(input).toEqual({
      transitionId,
      arcDirection: "input",
      placeId,
      weight: 1,
    });
    expect(resolved).toEqual({ "622c": transitionId, "804f": placeId });
  });

  test("resolves an arc endpoint given as an object", () => {
    const { input } = resolveElementReferences({
      toolName: "addArc",
      input: {
        transitionId: "622c",
        arcDirection: "output",
        endpoint: { kind: "place", placeId: "804f" },
        weight: 2,
      },
      storedOf,
    });
    expect(input).toMatchObject({ endpoint: { kind: "place", placeId } });
  });

  test("resolves an update and a removal of an existing element, and leaves a name that equals a short ID", () => {
    expect(
      resolveElementReferences({
        toolName: "updatePlace",
        input: { placeId: "804f", update: { name: "1000", colorId: "aaaa" } },
        storedOf,
      }),
    ).toEqual({
      input: { placeId, update: { name: "1000", colorId: typeId } },
      resolved: { "804f": placeId, aaaa: typeId },
    });
    expect(
      resolveElementReferences({
        toolName: "removeTransition",
        input: { transitionId: "622c" },
        storedOf,
      }).input,
    ).toEqual({ transitionId });
  });

  test("resolves both IDs inside a generated arc ID", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "deleteItemsByIds",
      input: {
        items: [
          {
            type: "arc",
            id: generateArcId({ inputId: "place:804f", outputId: "622c" }),
          },
          { type: "place", id: "804f" },
        ],
      },
      storedOf,
    });
    expect(input).toEqual({
      items: [
        {
          type: "arc",
          id: generateArcId({
            inputId: `place:${placeId}`,
            outputId: transitionId,
          }),
        },
        { type: "place", id: placeId },
      ],
    });
    expect(resolved).toEqual({ "804f": placeId, "622c": transitionId });
  });

  test("leaves a create's own ID and resolves its references", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "addTransition",
      input: {
        id: "622c",
        name: "Ship",
        inputArcs: [{ placeId: "804f", weight: 1, type: "standard" }],
        outputArcs: [
          { endpoint: { kind: "place", placeId: "804f" }, weight: 1 },
        ],
        lambdaType: "predicate",
        lambdaCode: "export default Lambda(() => 1000 > 804);",
        transitionKernelCode: "",
      },
      storedOf,
    });
    expect(input).toMatchObject({
      id: "622c",
      inputArcs: [{ placeId }],
      outputArcs: [{ endpoint: { placeId } }],
      lambdaCode: "export default Lambda(() => 1000 > 804);",
    });
    expect(resolved).toEqual({ "804f": placeId });
  });

  test("leaves a four-character hex string in a name or an expression", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "addPlace",
      input: {
        id: "new-place",
        name: "1000",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
      storedOf,
    });
    expect(input).toMatchObject({ id: "new-place", name: "1000" });
    expect(resolved).toEqual({});
  });

  test("passes a full UUID or an invented ID as written", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "addArc",
      input: {
        transitionId,
        arcDirection: "input",
        placeId: "invented-place",
        weight: 1,
      },
      storedOf,
    });
    expect(input).toMatchObject({ transitionId, placeId: "invented-place" });
    expect(resolved).toEqual({});
  });

  test("resolves a reflection's net element addresses and nothing else in a commit", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "ledger_commit",
      input: {
        entries: [
          ["entity/create", { name: "804f" }],
          [
            "reflection/create",
            {
              text: "Shipping starts at 622c.",
              netElements: [{ id: "622c" }, { id: "804f", kind: "place" }],
            },
          ],
        ],
      },
      storedOf,
    });
    expect(input).toEqual({
      entries: [
        ["entity/create", { name: "804f" }],
        [
          "reflection/create",
          {
            text: "Shipping starts at 622c.",
            netElements: [{ id: transitionId }, { id: placeId, kind: "place" }],
          },
        ],
      ],
    });
    expect(resolved).toEqual({ "622c": transitionId, "804f": placeId });
  });

  test("refuses a tool whose reference positions it does not know", () => {
    expect(resolvesElementReferences("readNetOutline")).toBe(false);
    expect(resolvesElementReferences("addPlace")).toBe(true);
    expect(resolvesElementReferences("ledger_commit")).toBe(true);
    expect(() =>
      resolveElementReferences({
        toolName: "readNetOutline",
        input: {},
        storedOf,
      }),
    ).toThrow(
      "No element reference positions are known for the tool readNetOutline.",
    );
  });
});

/**
 * One create per shape of created ID, each written with invented IDs equal to
 * assigned short IDs: a create's own `id`, and the parts it adds with it.
 */
const createsWithShortIds: readonly {
  readonly toolName: string;
  readonly input: Record<string, unknown>;
  readonly created: readonly string[];
}[] = [
  {
    toolName: "addPlace",
    input: {
      id: "804f",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    created: ["804f"],
  },
  {
    toolName: "addType",
    input: {
      id: "aaaa",
      name: "Parcel",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ elementId: "622c", name: "weight", type: "real" }],
    },
    created: ["aaaa", "622c"],
  },
  {
    toolName: "addTypeElement",
    input: {
      typeId,
      element: { elementId: "622c", name: "weight", type: "real" },
    },
    created: ["622c"],
  },
  {
    toolName: "addComponent",
    input: {
      id: "aaaa",
      name: "Depot",
      places: [
        {
          id: "804f",
          name: "Dock",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "622c",
          name: "Load",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
      types: [
        {
          id: "1000",
          name: "Crate",
          iconSlug: "circle",
          displayColor: "#000000",
          elements: [{ elementId: "804f", name: "size", type: "real" }],
        },
      ],
      differentialEquations: [
        { id: "622c", name: "Decay", colorId: null, code: "", arity: 1 },
      ],
      parameters: [
        {
          id: "1000",
          name: "Rate",
          variableName: "rate",
          type: "real",
          defaultValue: "1",
        },
      ],
      componentInstances: [
        {
          id: "aaaa",
          name: "Inner",
          component: { id: "invented-component" },
          parameterValues: {},
          x: 0,
          y: 0,
        },
      ],
      fusions: [
        {
          id: "804f",
          name: "Shared",
          members: [
            { kind: "place", placeId: "invented-a" },
            { kind: "place", placeId: "invented-b" },
          ],
        },
      ],
    },
    created: [
      "aaaa",
      "804f",
      "622c",
      "1000",
      "804f",
      "622c",
      "1000",
      "aaaa",
      "804f",
    ],
  },
  {
    toolName: "addFusion",
    input: {
      id: "804f",
      members: [
        { kind: "place", placeId: "invented-a" },
        { kind: "place", placeId: "invented-b" },
      ],
    },
    created: ["804f"],
  },
  {
    toolName: "addScenario",
    input: {
      id: "804f",
      name: "Peak",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: { type: "per_place", content: {} },
    },
    created: ["804f"],
  },
];

describe("an ID a create gives an element it adds", () => {
  test.each(createsWithShortIds)(
    "$toolName passes as written though it equals a short ID, nested ones included",
    ({ toolName, input, created }) => {
      expect(resolveElementReferences({ toolName, input, storedOf })).toEqual({
        input,
        resolved: {},
      });
      expect(createdIdsOf(toolName, input)).toEqual(created);
    },
  );

  test("is never resolved where the same call references an element", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "addTypeElement",
      input: {
        typeId: "aaaa",
        element: { elementId: "622c", name: "weight", type: "real" },
      },
      storedOf,
    });
    expect(input).toEqual({
      typeId,
      element: { elementId: "622c", name: "weight", type: "real" },
    });
    expect(resolved).toEqual({ aaaa: typeId });
  });

  test("is none for a tool that creates nothing, including an update of a part", () => {
    expect(createdIdsOf("updatePlace", { placeId: "804f" })).toEqual([]);
    expect(
      createdIdsOf("updateTypeElement", {
        typeId: "aaaa",
        elementId: "622c",
        update: { name: "size" },
      }),
    ).toEqual([]);
    expect(createdIdsOf("ledger_commit", { entries: [] })).toEqual([]);
  });

  test("is read from a parsed call as from a written one", () => {
    const parsed = petrinautAiTools.addType.inputSchema.parse(
      createsWithShortIds[1]?.input,
    );
    expect(createdIdsOf("addType", parsed)).toEqual([
      parsed.id,
      parsed.elements[0]?.elementId,
    ]);
  });
});

describe("the refusal of an ID already held", () => {
  test("names the ID, and the kind and name of its holder as the net shows them", () => {
    const net = {
      places: [
        { id: placeId, name: "Queue", colorId: null, dynamicsEnabled: false },
      ],
      transitions: [],
      types: [],
      parameters: [],
      differentialEquations: [],
    };
    expect(heldIdRefusal({ id: "804f", storedId: placeId, net })).toBe(
      'The ID 804f is already held by the place "Queue". Give the new element an ID of its own.',
    );
    expect(
      heldIdRefusal({ id: "804f", storedId: placeId, net: undefined }),
    ).toBe(
      "The ID 804f is already held by the element. Give the new element an ID of its own.",
    );
  });
});

describe("reading a tool's ID positions", () => {
  test("knows the experiment draft's references", () => {
    expect(
      resolvesElementReferences(brunchTools.draftPetrinautExperiment),
    ).toBe(true);
    expect(
      resolveElementReferences({
        toolName: brunchTools.draftPetrinautExperiment,
        input: {
          experiment: { scenarioId: "804f", metricIds: ["622c"] },
          unsupported: [{ condition: "1000 max", reportedByMetricId: "622c" }],
        },
        storedOf,
      }),
    ).toEqual({
      input: {
        experiment: { scenarioId: placeId, metricIds: [transitionId] },
        unsupported: [
          { condition: "1000 max", reportedByMetricId: transitionId },
        ],
      },
      resolved: { "804f": placeId, "622c": transitionId },
    });
  });

  test("throws, naming the tool, for a schema that is not a Zod schema", () => {
    expect(() =>
      elementIdPositionsIn({
        toolName: "someTool",
        inputSchema: { type: "object" },
      }),
    ).toThrow(
      "The element reference walk can't read the input schema of the tool someTool: it is not a Zod schema.",
    );
  });

  test("throws, naming the tool, for a schema node it doesn't know", () => {
    expect(() =>
      elementIdPositionsIn({
        toolName: "someTool",
        inputSchema: z.strictObject({ items: z.set(z.string()) }),
      }),
    ).toThrow(
      "The element reference walk can't read the input schema of the tool someTool: it holds a set node.",
    );
  });

  test("throws, naming the tool, when the JSON Schema names an ID that no position converts", () => {
    expect(() =>
      elementIdPositionsIn({
        toolName: "someTool",
        inputSchema: z.strictObject({ placeId: z.string() }),
      }),
    ).toThrow(
      "The element reference walk can't read the input schema of the tool someTool: its JSON Schema names an ID property, but no position converts an ID.",
    );
  });

  test("reads every mounted tool, finding an ID position wherever its JSON Schema names one", () => {
    for (const toolName of [
      ...Object.keys(petrinautAiTools),
      brunchTools.draftPetrinautExperiment,
    ]) {
      expect(() => elementIdPositionsOf(toolName)).not.toThrow();
    }
    expect(elementIdPositionsOf("readPetrinautDoc")).toEqual([]);
  });
});

describe("storedIdIn", () => {
  test("reads only the map's own entries", () => {
    expect(storedIdIn({ "804f": placeId })("804f")).toBe(placeId);
    expect(storedIdIn({})("constructor")).toBeUndefined();
    expect(storedIdIn(undefined)("804f")).toBeUndefined();
  });
});
