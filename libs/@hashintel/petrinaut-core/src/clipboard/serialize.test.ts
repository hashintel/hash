import { describe, expect, it } from "vitest";

import { parseClipboardPayload, serializeSelection } from "./serialize";
import { CLIPBOARD_FORMAT_VERSION } from "./types";

import type { SelectionItem, SelectionMap } from "../document/selection";
import type { SDCPN } from "../types/sdcpn";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sel(...items: SelectionItem[]): SelectionMap {
  return new Map(items.map((item) => [item.id, item]));
}

const emptyNet: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const fullNet: SDCPN = {
  places: [
    {
      id: "Queue",
      colorId: "Token",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "Decay" }],
      x: 10,
      y: 20,
    },
    {
      id: "Served",
      colorId: null,
      dynamicsEnabled: false,
      x: 30,
      y: 40,
    },
  ],
  transitions: [
    {
      id: "Serve",
      inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Served", weight: 2 }],
      lambdaType: "predicate",
      lambdaCode: "return true;",
      transitionKernelCode: "return input;",
      x: 50,
      y: 60,
    },
  ],
  types: [
    {
      id: "Token",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [{ id: "value", type: "real" }],
    },
  ],
  differentialEquations: [
    { arity: 1, id: "Decay", colorId: "Token", code: "dx = -x;" },
  ],
  parameters: [
    {
      id: "rate",
      name: "Rate",
      type: "real",
      defaultValue: "1.0",
    },
  ],
};

// ---------------------------------------------------------------------------
// serializeSelection
// ---------------------------------------------------------------------------

describe("serializeSelection", () => {
  it("produces an empty payload when nothing is selected", () => {
    const payload = serializeSelection(fullNet, new Map(), "doc-1");

    expect(payload.format).toBe("petrinaut-sdcpn");
    expect(payload.version).toBe(CLIPBOARD_FORMAT_VERSION);
    expect(payload.documentId).toBe("doc-1");
    expect(payload.data.places).toHaveLength(0);
    expect(payload.data.transitions).toHaveLength(0);
    expect(payload.data.types).toHaveLength(0);
    expect(payload.data.differentialEquations).toHaveLength(0);
    expect(payload.data.parameters).toHaveLength(0);
  });

  it("includes the document ID (or null) in the payload", () => {
    const withId = serializeSelection(emptyNet, new Map(), "doc-1");
    expect(withId.documentId).toBe("doc-1");

    const withNull = serializeSelection(emptyNet, new Map(), null);
    expect(withNull.documentId).toBeNull();
  });

  it("copies only the selected place", () => {
    const payload = serializeSelection(
      fullNet,
      sel({ type: "place", id: "Queue" }),
      null,
    );

    expect(payload.data.places).toHaveLength(1);
    expect(payload.data.places[0]!.id).toBe("Queue");
    expect(payload.data.transitions).toHaveLength(0);
  });

  it("copies a transition and strips arcs to non-selected places", () => {
    // Select transition Serve but only place Queue (not Served)
    const payload = serializeSelection(
      fullNet,
      sel({ type: "transition", id: "Serve" }, { type: "place", id: "Queue" }),
      null,
    );

    const transition = payload.data.transitions[0]!;
    expect(transition.inputArcs).toHaveLength(1);
    expect(transition.inputArcs[0]!.placeId).toBe("Queue");
    // outputArc references Served, which is not selected → stripped
    expect(transition.outputArcs).toHaveLength(0);
  });

  it("keeps all arcs when both connected places are selected", () => {
    const payload = serializeSelection(
      fullNet,
      sel(
        { type: "transition", id: "Serve" },
        { type: "place", id: "Queue" },
        { type: "place", id: "Served" },
      ),
      null,
    );

    const transition = payload.data.transitions[0]!;
    expect(transition.inputArcs).toHaveLength(1);
    expect(transition.outputArcs).toHaveLength(1);
  });

  it("strips all arcs when a transition is selected alone", () => {
    const payload = serializeSelection(
      fullNet,
      sel({ type: "transition", id: "Serve" }),
      null,
    );

    const transition = payload.data.transitions[0]!;
    expect(transition.inputArcs).toHaveLength(0);
    expect(transition.outputArcs).toHaveLength(0);
  });

  it("copies a token type", () => {
    const payload = serializeSelection(
      fullNet,
      sel({ type: "type", id: "Token" }),
      null,
    );

    expect(payload.data.types).toHaveLength(1);
    expect(payload.data.types[0]!.id).toBe("Token");
  });

  it("copies a differential equation", () => {
    const payload = serializeSelection(
      fullNet,
      sel({ type: "differentialEquation", id: "Decay" }),
      null,
    );

    expect(payload.data.differentialEquations).toHaveLength(1);
    expect(payload.data.differentialEquations[0]!.id).toBe("Decay");
  });

  it("copies a parameter", () => {
    const payload = serializeSelection(
      fullNet,
      sel({ type: "parameter", id: "rate" }),
      null,
    );

    expect(payload.data.parameters).toHaveLength(1);
    expect(payload.data.parameters[0]!.id).toBe("rate");
  });

  it("copies a mixed selection of all item types", () => {
    const payload = serializeSelection(
      fullNet,
      sel(
        { type: "place", id: "Queue" },
        { type: "place", id: "Served" },
        { type: "transition", id: "Serve" },
        { type: "type", id: "Token" },
        { type: "differentialEquation", id: "Decay" },
        { type: "parameter", id: "rate" },
      ),
      "doc-1",
    );

    expect(payload.data.places).toHaveLength(2);
    expect(payload.data.transitions).toHaveLength(1);
    expect(payload.data.types).toHaveLength(1);
    expect(payload.data.differentialEquations).toHaveLength(1);
    expect(payload.data.parameters).toHaveLength(1);
  });

  it("ignores arc selections (arcs come with transitions)", () => {
    const payload = serializeSelection(
      fullNet,
      sel({ type: "arc", id: "$A_Queue___Serve" }),
      null,
    );

    expect(payload.data.places).toHaveLength(0);
    expect(payload.data.transitions).toHaveLength(0);
  });

  it("ignores selection IDs that don't match any item in the net", () => {
    const payload = serializeSelection(
      fullNet,
      sel({ type: "place", id: "Nonexistent" }),
      null,
    );

    expect(payload.data.places).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// parseClipboardPayload
// ---------------------------------------------------------------------------

describe("parseClipboardPayload", () => {
  it("parses a valid payload", () => {
    const payload = serializeSelection(fullNet, new Map(), "doc-1");
    const json = JSON.stringify(payload);

    const parsed = parseClipboardPayload(json);
    expect(parsed).not.toBeNull();
    expect(parsed!.format).toBe("petrinaut-sdcpn");
    expect(parsed!.documentId).toBe("doc-1");
  });

  it("parses what a whole selection serialises to, ids as written", () => {
    const payload = serializeSelection(
      fullNet,
      sel(
        { type: "place", id: "Queue" },
        { type: "place", id: "Served" },
        { type: "transition", id: "Serve" },
        { type: "type", id: "Token" },
        { type: "differentialEquation", id: "Decay" },
        { type: "parameter", id: "rate" },
      ),
      "doc-1",
    );

    expect(parseClipboardPayload(JSON.stringify(payload))).toEqual(payload);
  });

  it("returns null for empty string", () => {
    expect(parseClipboardPayload("")).toBeNull();
  });

  it("returns null for plain text", () => {
    expect(parseClipboardPayload("hello world")).toBeNull();
  });

  it("returns null for valid JSON that is not our format", () => {
    expect(parseClipboardPayload('{"key": "value"}')).toBeNull();
  });

  it("returns null for wrong format field", () => {
    const json = JSON.stringify({
      format: "something-else",
      version: CLIPBOARD_FORMAT_VERSION,
      data: {},
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null when version is higher than supported", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION + 1,
      data: {},
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null for a payload of an earlier version", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION - 1,
      documentId: null,
      data: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("accepts a payload with version equal to current", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
      documentId: null,
      data: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    });
    expect(parseClipboardPayload(json)).not.toBeNull();
  });

  it("keeps clipboard-specific relaxed ids and input arc defaults", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
      documentId: null,
      data: {
        places: [
          {
            id: "place-1",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "transition-1",
            inputArcs: [{ placeId: "place-1", weight: 1 }],
            outputArcs: [],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 0,
            y: 0,
          },
        ],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    });

    const parsed = parseClipboardPayload(json);
    expect(parsed).not.toBeNull();
    expect(parsed?.data.places[0]?.id).toBe("place-1");
    expect(parsed?.data.transitions[0]?.id).toBe("transition-1");
    expect(parsed?.data.transitions[0]?.inputArcs[0]?.type).toBe("standard");
  });

  it("preserves read arc types in clipboard payloads", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
      documentId: null,
      data: {
        places: [
          {
            id: "place-1",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "transition-1",
            inputArcs: [{ placeId: "place-1", weight: 1, type: "read" }],
            outputArcs: [],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 0,
            y: 0,
          },
        ],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    });

    const parsed = parseClipboardPayload(json);
    expect(parsed).not.toBeNull();
    expect(parsed?.data.transitions[0]?.inputArcs[0]?.type).toBe("read");
  });

  it("returns null when version is not a number", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: "1",
      data: {},
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null when data field is missing", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null for a JSON array", () => {
    expect(parseClipboardPayload("[1,2,3]")).toBeNull();
  });

  it("returns null for JSON null", () => {
    expect(parseClipboardPayload("null")).toBeNull();
  });

  it("returns null when version is zero", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: 0,
      documentId: null,
      data: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null when version is a float", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: 1.5,
      documentId: null,
      data: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null when data.places contains an invalid place", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
      documentId: null,
      data: {
        places: [{ id: "Queue" }], // missing required fields
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null when a transition has an invalid lambdaType", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
      documentId: null,
      data: {
        places: [],
        transitions: [
          {
            id: "Serve",
            inputArcs: [],
            outputArcs: [],
            lambdaType: "invalid",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 0,
            y: 0,
          },
        ],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null when a color element has an invalid type", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
      documentId: null,
      data: {
        places: [],
        transitions: [],
        types: [
          {
            id: "Token",
            iconSlug: "circle",
            displayColor: "#FF0000",
            elements: [{ id: "value", type: "complex" }],
          },
        ],
        differentialEquations: [],
        parameters: [],
      },
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null when a parameter has an invalid type", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
      documentId: null,
      data: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [
          {
            id: "rate",
            name: "Rate",
            type: "float",
            defaultValue: "1.0",
          },
        ],
      },
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null when data arrays are missing", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
      documentId: null,
      data: {},
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("returns null when an arc has a non-numeric weight", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
      documentId: null,
      data: {
        places: [],
        transitions: [
          {
            id: "Serve",
            inputArcs: [
              { placeId: "Queue", weight: "heavy", type: "standard" },
            ],
            outputArcs: [],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 0,
            y: 0,
          },
        ],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    });
    expect(parseClipboardPayload(json)).toBeNull();
  });

  it("strips unknown fields from a valid payload", () => {
    const json = JSON.stringify({
      format: "petrinaut-sdcpn",
      version: CLIPBOARD_FORMAT_VERSION,
      documentId: null,
      extraField: "should be stripped",
      data: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    });
    const parsed = parseClipboardPayload(json);
    expect(parsed).not.toBeNull();
    expect((parsed as Record<string, unknown>).extraField).toBeUndefined();
  });
});
