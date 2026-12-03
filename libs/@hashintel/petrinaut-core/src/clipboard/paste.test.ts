import { describe, expect, it } from "vitest";

import { pastePayloadIntoSDCPN } from "./paste";
import { CLIPBOARD_FORMAT_VERSION } from "./types";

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
    version: CLIPBOARD_FORMAT_VERSION,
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
// IDs of the pasted entities
// ---------------------------------------------------------------------------

describe("paste — ids", () => {
  it("keeps the id of a pasted place the net does not have", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    const { newItemIds } = pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.places).toHaveLength(1);
    expect(sdcpn.places[0]!.id).toBe("Queue");
    expect(newItemIds).toEqual([{ type: "place", id: "Queue" }]);
  });

  it("gives a pasted entity an id of its kind where the payload's is not one", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "place__old",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "transition__old",
          inputArcs: [{ placeId: "place__old", weight: 1, type: "standard" }],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
      parameters: [
        { id: "Arrival Rate", name: "Rate", type: "real", defaultValue: "1" },
      ],
    });

    const { newItemIds } = pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.places[0]!.id).toBe("PlaceOld");
    expect(sdcpn.transitions[0]!.id).toBe("TransitionOld");
    expect(sdcpn.transitions[0]!.inputArcs[0]!.placeId).toBe("PlaceOld");
    expect(sdcpn.parameters[0]!.id).toBe("arrival_rate");
    expect(newItemIds).toEqual([
      { type: "parameter", id: "arrival_rate" },
      { type: "place", id: "PlaceOld" },
      { type: "transition", id: "TransitionOld" },
    ]);
  });

  it("keeps the id of a pasted transition the net does not have", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      transitions: [
        {
          id: "Serve",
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

    expect(sdcpn.transitions[0]!.id).toBe("Serve");
  });

  it("keeps the ids of a pasted type and of its elements", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      types: [
        {
          id: "Token",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [{ id: "value", type: "real" }],
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.types[0]!.id).toBe("Token");
    expect(sdcpn.types[0]!.elements).toEqual([{ id: "value", type: "real" }]);
    // The pasted elements are copies, not the payload's own objects.
    expect(sdcpn.types[0]!.elements[0]).not.toBe(
      payload.data.types[0]!.elements[0],
    );
  });

  it("keeps the id of a pasted differential equation the net does not have", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      differentialEquations: [
        {
          arity: 1,
          id: "Decay",
          colorId: "Token",
          code: "dx = 1;",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.differentialEquations[0]!.id).toBe("Decay");
  });

  it("remaps composed dynamics to the pasted equations", () => {
    const sdcpn = emptyNet();
    sdcpn.differentialEquations.push(
      { arity: 1, id: "Orbit", colorId: "Satellite", code: "" },
      { arity: 2, id: "Pull", colorId: "Satellite", code: "" },
    );
    const payload = makePayload({
      differentialEquations: [
        { arity: 1, id: "Orbit", colorId: "Satellite", code: "" },
        { id: "Pull", colorId: "Satellite", code: "", arity: 2 },
      ],
      places: [
        {
          id: "Space",
          colorId: "Satellite",
          dynamicsEnabled: true,
          dynamics: [
            { differentialEquationId: "Orbit" },
            { differentialEquationId: "Pull" },
            { differentialEquationId: "NotPasted" },
          ],
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.differentialEquations.map(({ id }) => id)).toEqual([
      "Orbit",
      "Pull",
      "Orbit2",
      "Pull2",
    ]);
    expect(sdcpn.places[0]).toMatchObject({
      dynamics: [
        { differentialEquationId: "Orbit2" },
        { differentialEquationId: "Pull2" },
        { differentialEquationId: "NotPasted" },
      ],
    });
  });

  it("keeps the id of a pasted parameter the net does not have", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      parameters: [
        {
          id: "rate",
          name: "Rate",
          type: "real",
          defaultValue: "1.0",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.parameters[0]!.id).toBe("rate");
  });
});

// ---------------------------------------------------------------------------
// IDs the net already has
// ---------------------------------------------------------------------------

describe("paste — ids the net already has", () => {
  it("keeps the original id when no conflict", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[0]!.id).toBe("Place1");
  });

  it("numbers a place when the id already exists", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "Place1",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });

    const payload = makePayload({
      places: [
        {
          id: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    const { newItemIds } = pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[1]!.id).toBe("Place2");
    expect(newItemIds).toEqual([{ type: "place", id: "Place2" }]);
  });

  it("numbers a transition when the id already exists", () => {
    const sdcpn = emptyNet();
    sdcpn.transitions.push({
      id: "Serve",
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
          id: "Serve",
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
    expect(sdcpn.transitions[1]!.id).toBe("Serve2");
  });

  it("numbers a type when the id already exists", () => {
    const sdcpn = emptyNet();
    sdcpn.types.push({
      id: "Token",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [],
    });

    const payload = makePayload({
      types: [
        {
          id: "Token",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [],
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.types[1]!.id).toBe("Token2");
  });

  it("numbers a differential equation when the id already exists", () => {
    const sdcpn = emptyNet();
    sdcpn.differentialEquations.push({
      arity: 1,
      id: "Decay",
      colorId: "Token",
      code: "",
    });

    const payload = makePayload({
      differentialEquations: [
        { arity: 1, id: "Decay", colorId: "Token", code: "" },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.differentialEquations[1]!.id).toBe("Decay2");
  });

  it("numbers a parameter's id and keeps its label", () => {
    const sdcpn = emptyNet();
    sdcpn.parameters.push({
      id: "rate",
      name: "Rate",
      type: "real",
      defaultValue: "1.0",
    });

    const payload = makePayload({
      parameters: [
        {
          id: "rate",
          name: "Rate",
          type: "real",
          defaultValue: "1.0",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.parameters[1]!.id).toBe("rate_2");
    expect(sdcpn.parameters[1]!.name).toBe("Rate");
  });

  it("numbers apart several pasted items that came with one id", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "Place1",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });

    const payload = makePayload({
      places: [
        {
          id: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
        {
          id: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 100,
          y: 100,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[1]!.id).toBe("Place2");
    expect(sdcpn.places[2]!.id).toBe("Place3");
  });

  it("numbers an id an entity of another kind has", () => {
    const sdcpn = emptyNet();
    sdcpn.types.push({
      id: "Queue",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [],
    });

    const payload = makePayload({
      places: [
        {
          id: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[0]!.id).toBe("Queue2");
  });

  it("leaves a pasted entity the id it came with when a numbered copy would take it", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });

    const payload = makePayload({
      places: [
        { id: "Queue", colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
        { id: "Queue2", colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places.map(({ id }) => id)).toEqual([
      "Queue",
      "Queue3",
      "Queue2",
    ]);
  });

  it("counts the metrics and the scenarios of the root net as taken", () => {
    const sdcpn: SDCPN = {
      ...emptyNet(),
      metrics: [{ id: "rate", code: "return 0;" }],
      scenarios: [
        {
          id: "baseline",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: { type: "per_place", content: {} },
        },
      ],
    };

    const payload = makePayload({
      parameters: [
        { id: "rate", name: "Rate", type: "real", defaultValue: "1.0" },
        { id: "baseline", name: "Baseline", type: "real", defaultValue: "0" },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.parameters.map(({ id }) => id)).toEqual([
      "rate_2",
      "baseline_2",
    ]);
  });

  it("carries a numbered id into the code of the pasted entities", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push(
      { id: "Queue", colorId: "Job", dynamicsEnabled: false, x: 0, y: 0 },
      { id: "Served", colorId: "Job", dynamicsEnabled: false, x: 0, y: 0 },
    );
    sdcpn.parameters.push({
      id: "threshold",
      name: "Threshold",
      type: "real",
      defaultValue: "1",
    });

    const payload = makePayload({
      places: [
        { id: "Queue", colorId: "Job", dynamicsEnabled: false, x: 0, y: 0 },
        { id: "Served", colorId: "Job", dynamicsEnabled: false, x: 0, y: 0 },
      ],
      parameters: [
        { id: "threshold", name: "Threshold", type: "real", defaultValue: "1" },
      ],
      transitions: [
        {
          id: "Serve",
          inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Served", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "return input.Queue[0].priority > parameters.threshold;",
          transitionKernelCode: "return { Served: [input.Queue[0]] };",
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.transitions[0]).toMatchObject({
      id: "Serve",
      inputArcs: [{ placeId: "Queue2", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Served2", weight: 1 }],
      lambdaCode: "return input.Queue2[0].priority > parameters.threshold_2;",
      transitionKernelCode: "return { Served2: [input.Queue2[0]] };",
    });
    // The payload is read, never written.
    expect(payload.data.transitions[0]!.lambdaCode).toBe(
      "return input.Queue[0].priority > parameters.threshold;",
    );
  });

  it("numbers within the net of a component, apart from the root net", () => {
    const sdcpn: SDCPN = {
      ...emptyNet(),
      places: [
        { id: "Queue", colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
      ],
      components: [
        {
          id: "Stage",
          places: [
            { id: "Buffer", colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
          ],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
        },
      ],
    };

    const payload = makePayload({
      places: [
        { id: "Queue", colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
        { id: "Buffer", colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn.components![0]!, payload);

    expect(sdcpn.components![0]!.places.map(({ id }) => id)).toEqual([
      "Buffer",
      "Queue",
      "Buffer2",
    ]);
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
          id: "Queue",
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
          id: "Serve",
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
  it("remaps arc placeIds to the ids the pasted places take", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    const payload = makePayload({
      places: [
        {
          id: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "Serve",
          inputArcs: [{ placeId: "Queue", weight: 3, type: "standard" }],
          outputArcs: [{ placeId: "Queue", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const newPlaceId = sdcpn.places[1]!.id;
    expect(newPlaceId).toBe("Queue2");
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
          id: "Serve",
          inputArcs: [{ placeId: "Missing", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Missing", weight: 1 }],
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

  it("drops an arc to a place of the target net that was not in the payload", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    const payload = makePayload({
      transitions: [
        {
          id: "Serve",
          inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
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

    expect(sdcpn.transitions[0]!.inputArcs).toHaveLength(0);
  });

  it("keeps arcs to included places and drops arcs to excluded places", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "Included",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "Serve",
          inputArcs: [
            { placeId: "Included", weight: 1, type: "standard" },
            { placeId: "Excluded", weight: 2, type: "standard" },
          ],
          outputArcs: [{ placeId: "Excluded", weight: 1 }],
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
  const existingToken = {
    id: "Token",
    iconSlug: "circle",
    displayColor: "#0000FF",
    elements: [],
  };

  it("remaps place.colorId when the type was also pasted", () => {
    const sdcpn = emptyNet();
    sdcpn.types.push(existingToken);
    const payload = makePayload({
      types: [
        {
          id: "Token",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [],
        },
      ],
      places: [
        {
          id: "Queue",
          colorId: "Token",
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const newTypeId = sdcpn.types[1]!.id;
    expect(newTypeId).toBe("Token2");
    expect(sdcpn.places[0]!.colorId).toBe(newTypeId);
  });

  it("preserves place.colorId when the type was NOT pasted", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "Queue",
          colorId: "ExternalType",
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[0]!.colorId).toBe("ExternalType");
  });

  it("preserves null colorId", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "Queue",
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
    sdcpn.differentialEquations.push({
      arity: 1,
      id: "Decay",
      colorId: "Token",
      code: "",
    });
    const payload = makePayload({
      differentialEquations: [
        { arity: 1, id: "Decay", colorId: "Token", code: "dx = 1;" },
      ],
      places: [
        {
          id: "Queue",
          colorId: null,
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "Decay" }],
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const newDeId = sdcpn.differentialEquations[1]!.id;
    expect(newDeId).toBe("Decay2");
    expect(sdcpn.places[0]!.dynamics).toEqual([
      { differentialEquationId: newDeId },
    ]);
  });

  it("preserves a place's dynamics term when the equation was NOT pasted", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "Queue",
          colorId: null,
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "ExternalDecay" }],
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.places[0]!.dynamics).toEqual([
      { differentialEquationId: "ExternalDecay" },
    ]);
  });

  it("remaps differentialEquation.colorId when the type was also pasted", () => {
    const sdcpn = emptyNet();
    sdcpn.types.push(existingToken);
    const payload = makePayload({
      types: [
        {
          id: "Token",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [],
        },
      ],
      differentialEquations: [
        { arity: 1, id: "Decay", colorId: "Token", code: "" },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const newTypeId = sdcpn.types[1]!.id;
    expect(newTypeId).toBe("Token2");
    expect(sdcpn.differentialEquations[0]!.colorId).toBe(newTypeId);
  });

  it("preserves differentialEquation.colorId when the type was NOT pasted", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      differentialEquations: [
        {
          arity: 1,
          id: "Decay",
          colorId: "ExternalType",
          code: "",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);
    expect(sdcpn.differentialEquations[0]!.colorId).toBe("ExternalType");
  });
});

// ---------------------------------------------------------------------------
// Empty payload
// ---------------------------------------------------------------------------

describe("paste — empty payload", () => {
  it("does nothing when the payload is empty", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push({
      id: "Queue",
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
  const fullPayload = () =>
    makePayload({
      places: [
        {
          id: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "Serve",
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
          id: "Token",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [],
        },
      ],
      differentialEquations: [
        { arity: 1, id: "Decay", colorId: "Token", code: "" },
      ],
      parameters: [
        {
          id: "rate",
          name: "Rate",
          type: "real",
          defaultValue: "1.0",
        },
      ],
    });

  it("returns one entry per pasted item with correct types", () => {
    const sdcpn = emptyNet();

    const { newItemIds } = pastePayloadIntoSDCPN(sdcpn, fullPayload());

    expect(newItemIds).toHaveLength(5);

    const types = new Set(newItemIds.map((item) => item.type));
    expect(types).toContain("place");
    expect(types).toContain("transition");
    expect(types).toContain("type");
    expect(types).toContain("differentialEquation");
    expect(types).toContain("parameter");
  });

  it("returns the ids the pasted items took, not the ones they came with", () => {
    const sdcpn = emptyNet();
    pastePayloadIntoSDCPN(sdcpn, fullPayload());

    // Every id is taken by now, so the second paste numbers each one.
    const { newItemIds } = pastePayloadIntoSDCPN(sdcpn, fullPayload());

    expect(newItemIds).toEqual([
      { type: "type", id: "Token2" },
      { type: "differentialEquation", id: "Decay2" },
      { type: "parameter", id: "rate_2" },
      { type: "place", id: "Queue2" },
      { type: "transition", id: "Serve2" },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Return value (renamedIds)
// ---------------------------------------------------------------------------

describe("paste — renamedIds return value", () => {
  const place = (id: string) => ({
    id,
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
  });

  it("is empty where every pasted entity keeps its id", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push(place("Arrivals"));

    const { renamedIds } = pastePayloadIntoSDCPN(
      sdcpn,
      makePayload({
        places: [place("Queue")],
        parameters: [
          { id: "rate", name: "Rate", type: "real", defaultValue: "1" },
        ],
      }),
    );

    expect(renamedIds).toEqual([]);
  });

  it("lists each entity that was numbered, with the id it came with and the id it took", () => {
    const sdcpn = emptyNet();
    sdcpn.places.push(place("Queue"));
    sdcpn.parameters.push({
      id: "rate",
      name: "Rate",
      type: "real",
      defaultValue: "1",
    });

    const { renamedIds } = pastePayloadIntoSDCPN(
      sdcpn,
      makePayload({
        places: [place("Queue"), place("Done")],
        parameters: [
          { id: "rate", name: "Rate", type: "real", defaultValue: "1" },
        ],
      }),
    );

    // `Done` kept its id, so it is not listed.
    expect(renamedIds).toEqual([
      { type: "parameter", from: "rate", to: "rate_2" },
      { type: "place", from: "Queue", to: "Queue2" },
    ]);
    expect(sdcpn.places.map(({ id }) => id)).toEqual([
      "Queue",
      "Queue2",
      "Done",
    ]);
  });

  it("lists an entity whose id was put in the form of its kind", () => {
    const sdcpn = emptyNet();

    const { renamedIds } = pastePayloadIntoSDCPN(
      sdcpn,
      makePayload({ places: [place("place__old")] }),
    );

    expect(renamedIds).toEqual([
      { type: "place", from: "place__old", to: "PlaceOld" },
    ]);
  });

  it("lists the second of two entities a payload gives one id", () => {
    const sdcpn = emptyNet();

    const { renamedIds } = pastePayloadIntoSDCPN(
      sdcpn,
      makePayload({ places: [place("Queue"), place("Queue")] }),
    );

    expect(renamedIds).toEqual([
      { type: "place", from: "Queue", to: "Queue2" },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Data preservation
// ---------------------------------------------------------------------------

describe("paste — data preservation", () => {
  it("preserves all place fields besides id and position", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "Queue",
          colorId: "ExternalColor",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "ExternalDecay" }],
          visualizerCode: "console.log('hi')",
          x: 10,
          y: 20,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const place = sdcpn.places[0]!;
    expect(place.colorId).toBe("ExternalColor");
    expect(place.dynamicsEnabled).toBe(true);
    expect(place.dynamics).toEqual([
      { differentialEquationId: "ExternalDecay" },
    ]);
    expect(place.visualizerCode).toBe("console.log('hi')");
  });

  it("preserves all transition fields besides id, position, and arcs", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      transitions: [
        {
          id: "Serve",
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

  it("preserves all type fields besides id", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      types: [
        {
          id: "Token",
          iconSlug: "square",
          displayColor: "#00FF00",
          elements: [
            { id: "count", type: "integer" },
            { id: "active", type: "boolean" },
          ],
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const type = sdcpn.types[0]!;
    expect(type.iconSlug).toBe("square");
    expect(type.displayColor).toBe("#00FF00");
    expect(type.elements).toHaveLength(2);
    expect(type.elements[0]!.id).toBe("count");
    expect(type.elements[0]!.type).toBe("integer");
    expect(type.elements[1]!.id).toBe("active");
    expect(type.elements[1]!.type).toBe("boolean");
  });

  it("preserves parameter fields besides id", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      parameters: [
        {
          id: "threshold",
          name: "Threshold",
          type: "integer",
          defaultValue: "42",
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    const param = sdcpn.parameters[0]!;
    expect(param.name).toBe("Threshold");
    expect(param.type).toBe("integer");
    expect(param.defaultValue).toBe("42");
  });

  it("preserves differential equation code", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      differentialEquations: [
        {
          arity: 1,
          id: "Decay",
          colorId: "Token",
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
      id: "ExistingPlace",
      colorId: null,
      dynamicsEnabled: false,
      x: 100,
      y: 100,
    });

    const payload = makePayload({
      places: [
        {
          id: "NewPlace",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    pastePayloadIntoSDCPN(sdcpn, payload);

    expect(sdcpn.places).toHaveLength(2);
    expect(sdcpn.places[0]!.id).toBe("ExistingPlace");
    expect(sdcpn.places[0]!.x).toBe(100);
  });

  it("handles pasting the same payload twice (double-paste)", () => {
    const sdcpn = emptyNet();
    const payload = makePayload({
      places: [
        {
          id: "Place1",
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
    expect(sdcpn.places[0]!.id).toBe("Place1");
    expect(sdcpn.places[1]!.id).toBe("Place2");

    // Second paste is offset from original payload position, not from first paste
    expect(sdcpn.places[0]!.x).toBe(50);
    expect(sdcpn.places[1]!.x).toBe(50);
  });
});
