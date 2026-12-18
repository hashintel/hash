import { describe, expect, it } from "vitest";

import { isPetrinautId } from "../document/petrinaut-id";
import { pastePayloadIntoSDCPN } from "./paste";

import type { SDCPN } from "../types/sdcpn";
import type { ClipboardPayload } from "./types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function emptyNet(): SDCPN {
  return {
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
  };
}

function makePayload(
  data: Partial<ClipboardPayload["data"]>,
  documentId: string | null = null,
): ClipboardPayload {
  return {
    format: "petrinaut-sdcpn",
    version: 1,
    documentId,
    data: {
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
      ...data,
    },
  };
}

// ---------------------------------------------------------------------------
// ID generation
// ---------------------------------------------------------------------------

describe("paste — ID generation", () => {
  it("assigns new IDs to pasted places", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "place__old",
          name: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    const { newItemIds } = pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.places).toHaveLength(1);
    expect(sdcpn.places[0]!.id).not.toBe("place__old");
    expect(isPetrinautId(sdcpn.places[0]!.id)).toBe(true);
    expect(newItemIds).toHaveLength(1);
    expect(newItemIds[0]!.type).toBe("place");
    expect(newItemIds[0]!.id).toBe(sdcpn.places[0]!.id);
  });

  it("assigns new IDs to pasted transitions", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      transitions: [
        {
          id: "transition__old",
          name: "T1",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.transitions[0]!.id).not.toBe("transition__old");
    expect(isPetrinautId(sdcpn.transitions[0]!.id)).toBe(true);
  });

  it("assigns new IDs to pasted types and their elements", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      types: [
        {
          id: "old-type-id",
          name: "Token",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [{ id: "old-el-id", name: "val", type: "real" }],
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.types[0]!.id).not.toBe("old-type-id");
    expect(sdcpn.types[0]!.elements[0]!.id).not.toBe("old-el-id");
  });

  it("assigns new IDs to pasted differential equations", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      differentialEquations: [
        {
          arity: 1,
          id: "old-de",
          name: "Eq1",
          colorId: "some-color",
          code: "dx = 1;",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.differentialEquations[0]!.id).not.toBe("old-de");
  });

  it("remaps composed dynamics to the pasted equations", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      differentialEquations: [
        { arity: 1, id: "old-orbit", name: "Orbit", colorId: "c", code: "" },
        { id: "old-pull", name: "Pull", colorId: "c", code: "", arity: 2 },
      ],
      places: [
        {
          id: "old-place",
          name: "Space",
          colorId: "c",
          dynamicsEnabled: true,
          dynamics: [
            { differentialEquationId: "old-orbit" },
            { differentialEquationId: "old-pull" },
            { differentialEquationId: "not-pasted" },
          ],
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const [orbit, pull] = sdcpn.differentialEquations;
    expect(sdcpn.places[0]).toMatchObject({
      dynamics: [
        { differentialEquationId: orbit!.id },
        { differentialEquationId: pull!.id },
        { differentialEquationId: "not-pasted" },
      ],
    });
  });

  it("assigns new IDs to pasted parameters", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      parameters: [
        {
          id: "old-param",
          name: "rate",
          title: "Rate",
          type: "real",
          defaultValue: "1.0",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.parameters[0]!.id).not.toBe("old-param");
  });
});

// ---------------------------------------------------------------------------
// Name deduplication
// ---------------------------------------------------------------------------

describe("paste — name deduplication", () => {
  it("keeps original name when no conflict", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "p1",
          name: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[0]!.name).toBe("Place1");
  });

  it("renames a place when the name already exists", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "existing",
      name: "Place1",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });

    const payload = makePayload({
      places: [
        {
          id: "p1",
          name: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[1]!.name).toBe("Place2");
  });

  it("renames a transition when the name already exists", () => {
    const sdcpn = emptyNet();
    sdcpn.transitions.push({
      id: "existing",
      name: "T1",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    });

    const payload = makePayload({
      transitions: [
        {
          id: "t1",
          name: "T1",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.transitions[1]!.name).toBe("T2");
  });

  it("renames a type when the name already exists", () => {
    const sdcpn = emptyNet();
    sdcpn.types.push({
      id: "existing",
      name: "Token",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [],
    });

    const payload = makePayload({
      types: [
        {
          id: "c1",
          name: "Token",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [],
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.types[1]!.name).toBe("Token2");
  });

  it("renames a differential equation when the name already exists", () => {
    const sdcpn = emptyNet();
    sdcpn.differentialEquations.push({
      arity: 1,
      id: "existing",
      name: "Eq1",
      colorId: "c1",
      code: "",
    });

    const payload = makePayload({
      differentialEquations: [
        { arity: 1, id: "de1", name: "Eq1", colorId: "c1", code: "" },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.differentialEquations[1]!.name).toBe("Eq2");
  });

  it("gives a pasted parameter a free name and leaves its title alone", () => {
    const sdcpn = emptyNet();
    sdcpn.parameters.push({
      id: "existing",
      name: "rate",
      title: "Rate",
      type: "real",
      defaultValue: "1.0",
    });

    const payload = makePayload({
      parameters: [
        {
          id: "p1",
          name: "rate",
          title: "Rate",
          type: "real",
          defaultValue: "1.0",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.parameters[1]!.title).toBe("Rate");
    expect(sdcpn.parameters[1]!.name).toBe("rate_2");
  });

  it("renames a place when an entity of another kind has its name", () => {
    const sdcpn = emptyNet();
    sdcpn.transitions.push({
      id: "existing",
      name: "Serve",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    });

    const payload = makePayload({
      places: [
        {
          id: "p1",
          name: "Serve",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[0]!.name).toBe("Serve2");
  });

  it("deduplicates across multiple pasted items with the same name", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "existing",
      name: "Place1",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });

    const payload = makePayload({
      places: [
        {
          id: "p1",
          name: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
        {
          id: "p2",
          name: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 100,
          y: 100,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[1]!.name).toBe("Place2");
    expect(sdcpn.places[2]!.name).toBe("Place3");
  });

  it("rewrites the pasted code that reads a name the paste changed", () => {
    const queue = {
      id: "queue",
      name: "Queue",
      colorId: "customer",
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    };
    const customer = {
      id: "customer",
      name: "Customer",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ id: "wait", name: "wait", type: "real" as const }],
    };
    const rate = {
      id: "rate",
      name: "rate",
      type: "real" as const,
      defaultValue: "1",
    };
    const serve = {
      id: "serve",
      name: "Serve",
      inputArcs: [
        { placeId: "queue", weight: 1, type: "standard" as const },
        { placeId: "elsewhere", weight: 1, type: "standard" as const },
      ],
      outputArcs: [],
      lambdaType: "stochastic" as const,
      lambdaCode:
        "return input.Queue[0].wait > input.Elsewhere.length ? parameters.rate : 0;",
      transitionKernelCode: "return {};",
      x: 0,
      y: 0,
    };
    const sdcpn: SDCPN = {
      ...emptyNet(),
      places: [queue],
      transitions: [serve],
      types: [customer],
      parameters: [rate],
    };

    pastePayloadIntoSDCPN(
      sdcpn,
      makePayload({
        places: [queue],
        transitions: [serve],
        types: [customer],
        parameters: [rate],
      }),
    );

    expect(sdcpn.transitions[1]).toMatchObject({
      name: "Serve2",
      // `Elsewhere` was not copied, so the copy reads it as the original does.
      lambdaCode:
        "return input.Queue2[0].wait > input.Elsewhere.length ? parameters.rate_2 : 0;",
    });
    // The transition that was there reads what it read.
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(serve.lambdaCode);
    expect(sdcpn.places[1]).not.toHaveProperty("title");
  });

  it("brings a name copied by an older build to the rule and keeps it as the title", () => {
    const sdcpn = emptyNet();

    pastePayloadIntoSDCPN(
      sdcpn,
      makePayload({
        places: [
          {
            id: "queue",
            name: "Waiting line",
            colorId: "customer",
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "serve",
            name: "Serve",
            inputArcs: [{ placeId: "queue", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaType: "predicate",
            lambdaCode: 'return input["Waiting line"][0].waitTime > 2;',
            transitionKernelCode: "return {};",
            x: 0,
            y: 0,
          },
        ],
        types: [
          {
            id: "customer",
            name: "Customer",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [{ id: "wait", name: "waitTime", type: "real" }],
          },
        ],
      }),
    );

    expect(sdcpn.places[0]).toMatchObject({
      name: "WaitingLine",
      title: "Waiting line",
    });
    expect(sdcpn.types[0]!.elements[0]).toMatchObject({ name: "wait_time" });
    expect(sdcpn.types[0]!.elements[0]).not.toHaveProperty("title");
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      "return input.WaitingLine[0].wait_time > 2;",
    );
  });

  it("leaves the payload as it was copied", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "existing",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    const payload = makePayload({
      places: [
        {
          id: "queue",
          name: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });
    const before = JSON.stringify(payload);

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(JSON.stringify(payload)).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// Position offset
// ---------------------------------------------------------------------------

describe("paste — position offset", () => {
  it("offsets pasted places by 50px", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "p1",
          name: "P",
          colorId: null,
          dynamicsEnabled: false,
          x: 100,
          y: 200,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[0]!.x).toBe(150);
    expect(sdcpn.places[0]!.y).toBe(250);
  });

  it("offsets pasted transitions by 50px", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      transitions: [
        {
          id: "t1",
          name: "T",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.transitions[0]!.x).toBe(50);
    expect(sdcpn.transitions[0]!.y).toBe(50);
  });
});

// ---------------------------------------------------------------------------
// Arc remapping
// ---------------------------------------------------------------------------

describe("paste — arc remapping", () => {
  it("remaps arc placeIds to the new place IDs", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "place__old-p1",
          name: "P1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "transition__old-t1",
          name: "T1",
          inputArcs: [
            { placeId: "place__old-p1", weight: 3, type: "standard" },
          ],
          outputArcs: [{ placeId: "place__old-p1", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const newPlaceId = sdcpn.places[0]!.id;
    const transition = sdcpn.transitions[0]!;
    expect(transition.inputArcs[0]!.placeId).toBe(newPlaceId);
    expect(transition.outputArcs[0]!.placeId).toBe(newPlaceId);
    // Weight is preserved
    expect(transition.inputArcs[0]!.weight).toBe(3);
    expect(transition.outputArcs[0]!.weight).toBe(1);
  });

  it("drops arcs whose target place was not in the payload", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      transitions: [
        {
          id: "transition__old",
          name: "T1",
          inputArcs: [
            { placeId: "place__missing", weight: 1, type: "standard" },
          ],
          outputArcs: [{ placeId: "place__missing", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.transitions[0]!.inputArcs).toHaveLength(0);
    expect(sdcpn.transitions[0]!.outputArcs).toHaveLength(0);
  });

  it("keeps arcs to included places and drops arcs to excluded places", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "place__included",
          name: "P1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "transition__t1",
          name: "T1",
          inputArcs: [
            { placeId: "place__included", weight: 1, type: "standard" },
            { placeId: "place__excluded", weight: 2, type: "standard" },
          ],
          outputArcs: [{ placeId: "place__excluded", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const transition = sdcpn.transitions[0]!;
    expect(transition.inputArcs).toHaveLength(1);
    expect(transition.outputArcs).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Reference remapping (colorId, differentialEquationId)
// ---------------------------------------------------------------------------

describe("paste — reference remapping", () => {
  it("remaps place.colorId when the type was also pasted", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      types: [
        {
          id: "old-type",
          name: "Token",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [],
        },
      ],
      places: [
        {
          id: "place__p1",
          name: "P1",
          colorId: "old-type",
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const newTypeId = sdcpn.types[0]!.id;
    expect(sdcpn.places[0]!.colorId).toBe(newTypeId);
  });

  it("preserves place.colorId when the type was NOT pasted", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "place__p1",
          name: "P1",
          colorId: "external-type-id",
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[0]!.colorId).toBe("external-type-id");
  });

  it("preserves null colorId", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "place__p1",
          name: "P1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[0]!.colorId).toBeNull();
  });

  it("remaps a place's dynamics term when the equation was also pasted", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      differentialEquations: [
        { arity: 1, id: "old-de", name: "Eq1", colorId: "c1", code: "dx = 1;" },
      ],
      places: [
        {
          id: "place__p1",
          name: "P1",
          colorId: null,
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "old-de" }],
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const newDeId = sdcpn.differentialEquations[0]!.id;
    expect(sdcpn.places[0]!.dynamics).toEqual([
      { differentialEquationId: newDeId },
    ]);
  });

  it("preserves a place's dynamics term when the equation was NOT pasted", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "place__p1",
          name: "P1",
          colorId: null,
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "external-de-id" }],
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[0]!.dynamics).toEqual([
      { differentialEquationId: "external-de-id" },
    ]);
  });

  it("remaps differentialEquation.colorId when the type was also pasted", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      types: [
        {
          id: "old-type",
          name: "Token",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [],
        },
      ],
      differentialEquations: [
        { arity: 1, id: "old-de", name: "Eq1", colorId: "old-type", code: "" },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const newTypeId = sdcpn.types[0]!.id;
    expect(sdcpn.differentialEquations[0]!.colorId).toBe(newTypeId);
  });

  it("preserves differentialEquation.colorId when the type was NOT pasted", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      differentialEquations: [
        {
          arity: 1,
          id: "old-de",
          name: "Eq1",
          colorId: "external-type",
          code: "",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.differentialEquations[0]!.colorId).toBe("external-type");
  });
});

// ---------------------------------------------------------------------------
// Empty payload
// ---------------------------------------------------------------------------

describe("paste — empty payload", () => {
  it("does nothing when the payload is empty", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "existing",
      name: "P1",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });

    const { newItemIds } = pastePayloadIntoSDCPN(sdcpn, makePayload({}));

    expect(newItemIds).toHaveLength(0);
    expect(sdcpn.places).toHaveLength(1); // unchanged
  });
});

// ---------------------------------------------------------------------------
// Return value (newItemIds)
// ---------------------------------------------------------------------------

describe("paste — newItemIds return value", () => {
  it("returns one entry per pasted item with correct types", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "p1",
          name: "P1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "t1",
          name: "T1",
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
          id: "c1",
          name: "Token",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [],
        },
      ],
      differentialEquations: [
        { arity: 1, id: "de1", name: "Eq1", colorId: "c1", code: "" },
      ],
      parameters: [
        {
          id: "param1",
          name: "rate",
          title: "Rate",
          type: "real",
          defaultValue: "1.0",
        },
      ],
    });

    const { newItemIds } = pastePayloadIntoSDCPN(sdcpn, payload);

    expect(newItemIds).toHaveLength(5);

    const types = new Set(newItemIds.map((item) => item.type));
    expect(types).toContain("place");
    expect(types).toContain("transition");
    expect(types).toContain("type");
    expect(types).toContain("differentialEquation");
    expect(types).toContain("parameter");

    // All IDs should be the new IDs, not the old ones
    const returnedIds = new Set(newItemIds.map((item) => item.id));
    expect(returnedIds.has("p1")).toBe(false);
    expect(returnedIds.has("t1")).toBe(false);
    expect(returnedIds.has("c1")).toBe(false);
    expect(returnedIds.has("de1")).toBe(false);
    expect(returnedIds.has("param1")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Data preservation
// ---------------------------------------------------------------------------

describe("paste — data preservation", () => {
  it("preserves all place fields besides id, name, and position", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "p1",
          name: "P1",
          colorId: "external-color",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "external-de" }],
          visualizerCode: "console.log('hi')",
          x: 10,
          y: 20,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const place = sdcpn.places[0]!;
    expect(place.colorId).toBe("external-color");
    expect(place.dynamicsEnabled).toBe(true);
    expect(place.dynamics).toEqual([{ differentialEquationId: "external-de" }]);
    expect(place.visualizerCode).toBe("console.log('hi')");
  });

  it("preserves all transition fields besides id, name, position, and arcs", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      transitions: [
        {
          id: "t1",
          name: "T1",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "stochastic",
          lambdaCode: "return 0.5;",
          transitionKernelCode: "return output;",
          x: 10,
          y: 20,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const transition = sdcpn.transitions[0]!;
    expect(transition.lambdaType).toBe("stochastic");
    expect(transition.lambdaCode).toBe("return 0.5;");
    expect(transition.transitionKernelCode).toBe("return output;");
  });

  it("preserves all type fields besides id and name", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      types: [
        {
          id: "c1",
          name: "Token",
          iconSlug: "square",
          displayColor: "#00FF00",
          elements: [
            { id: "e1", name: "count", type: "integer" },
            { id: "e2", name: "active", type: "boolean" },
          ],
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const type = sdcpn.types[0]!;
    expect(type.iconSlug).toBe("square");
    expect(type.displayColor).toBe("#00FF00");
    expect(type.elements).toHaveLength(2);
    expect(type.elements[0]!.name).toBe("count");
    expect(type.elements[0]!.type).toBe("integer");
    expect(type.elements[1]!.name).toBe("active");
    expect(type.elements[1]!.type).toBe("boolean");
  });

  it("preserves parameter fields besides id and name", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      parameters: [
        {
          id: "param1",
          name: "threshold",
          title: "Threshold",
          type: "integer",
          defaultValue: "42",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const param = sdcpn.parameters[0]!;
    expect(param.type).toBe("integer");
    expect(param.defaultValue).toBe("42");
  });

  it("preserves differential equation code", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      differentialEquations: [
        {
          arity: 1,
          id: "de1",
          name: "Eq1",
          colorId: "c1",
          code: "dx = -k * x;",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.differentialEquations[0]!.code).toBe("dx = -k * x;");
  });
});

// ---------------------------------------------------------------------------
// Paste into non-empty net (integration)
// ---------------------------------------------------------------------------

describe("paste — integration with existing data", () => {
  it("does not modify existing items in the SDCPN", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "existing-place",
      name: "ExistingPlace",
      colorId: null,
      dynamicsEnabled: false,
      x: 100,
      y: 100,
    });

    const payload = makePayload({
      places: [
        {
          id: "p1",
          name: "NewPlace",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.places).toHaveLength(2);
    expect(sdcpn.places[0]!.id).toBe("existing-place");
    expect(sdcpn.places[0]!.name).toBe("ExistingPlace");
    expect(sdcpn.places[0]!.x).toBe(100);
  });

  it("handles pasting the same payload twice (double-paste)", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "p1",
          name: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.places).toHaveLength(2);
    expect(sdcpn.places[0]!.name).toBe("Place1");
    expect(sdcpn.places[1]!.name).toBe("Place2");
    expect(sdcpn.places[0]!.id).not.toBe(sdcpn.places[1]!.id);

    // Second paste is offset from original payload position, not from first paste
    expect(sdcpn.places[0]!.x).toBe(50);
    expect(sdcpn.places[1]!.x).toBe(50);
  });
});

// ---------------------------------------------------------------------------
// Return value (renamedItems)
// ---------------------------------------------------------------------------

describe("paste — renamedItems return value", () => {
  const place = (id: string, name: string) => ({
    id,
    name,
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
  });
  const parameter = (id: string, name: string) => ({
    id,
    name,
    type: "real" as const,
    defaultValue: "1",
  });

  it("is empty where every pasted item keeps its name", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push(place("place-arrivals", "Arrivals"));

    const { renamedItems } = pastePayloadIntoSDCPN(
      sdcpn,
      makePayload({
        places: [place("place-queue", "Queue")],
        parameters: [parameter("parameter-rate", "rate")],
      }),
    );

    expect(renamedItems).toEqual([]);
  });

  it("lists each item that was numbered, with the name it came with, the name it took and its id in the net", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push(place("place-queue", "Queue"));
    sdcpn.parameters.push(parameter("parameter-rate", "rate"));

    const { renamedItems } = pastePayloadIntoSDCPN(
      sdcpn,
      makePayload({
        places: [place("place-queue", "Queue"), place("place-done", "Done")],
        parameters: [parameter("parameter-rate", "rate")],
      }),
    );

    // `Done` kept its name, so it is not listed.
    expect(renamedItems).toEqual([
      { type: "place", id: sdcpn.places[1]!.id, from: "Queue", to: "Queue2" },
      {
        type: "parameter",
        id: sdcpn.parameters[1]!.id,
        from: "rate",
        to: "rate_2",
      },
    ]);
    expect(sdcpn.places.map(({ name }) => name)).toEqual([
      "Queue",
      "Queue2",
      "Done",
    ]);
  });

  it("lists an item whose name was put in the form of its kind", () => {
    const sdcpn = emptyNet();

    const { renamedItems } = pastePayloadIntoSDCPN(
      sdcpn,
      makePayload({ places: [place("place-1", "waiting room")] }),
    );

    expect(renamedItems).toEqual([
      {
        type: "place",
        id: sdcpn.places[0]!.id,
        from: "waiting room",
        to: "WaitingRoom",
      },
    ]);
  });

  it("lists the second of two items a payload gives one name", () => {
    const sdcpn = emptyNet();

    const { renamedItems } = pastePayloadIntoSDCPN(
      sdcpn,
      makePayload({
        places: [place("place-1", "Queue"), place("place-2", "Queue")],
      }),
    );

    expect(renamedItems).toEqual([
      { type: "place", id: sdcpn.places[1]!.id, from: "Queue", to: "Queue2" },
    ]);
  });
});
