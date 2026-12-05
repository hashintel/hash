import { describe, expect, test } from "vitest";

import {
  CLIPBOARD_FORMAT_VERSION,
  type ClipboardPayload,
} from "../clipboard/types";
import { createJsonDocHandle } from "../handle";
import { createPetrinaut } from "../instance/instance";

import type { SDCPN } from "../types/sdcpn";

const emptySDCPN: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const createInstance = (initial: SDCPN = emptySDCPN) =>
  createPetrinaut({
    document: createJsonDocHandle({
      initial: JSON.parse(JSON.stringify(initial)) as SDCPN,
    }),
  });

const buildClipboardPayload = (
  data: Partial<ClipboardPayload["data"]> = {},
): ClipboardPayload => ({
  format: "petrinaut-sdcpn",
  version: CLIPBOARD_FORMAT_VERSION,
  documentId: null,
  data: {
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    ...data,
  },
});

describe("applyClipboardPaste", () => {
  test("returns new IDs for pasted places", () => {
    const instance = createInstance();

    const payload = buildClipboardPayload({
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

    const { newItemIds } = instance.commands.applyClipboardPaste({ payload });
    const pastedPlace = newItemIds.find((item) => item.type === "place");

    expect(pastedPlace).toEqual({ type: "place", id: "Queue" });
    expect(instance.definition.get().places).toHaveLength(1);
    expect(instance.definition.get().places[0]!.id).toBe(pastedPlace!.id);
  });

  test("pastes a payload whose ids are not ones of their kind with its arcs intact", () => {
    const instance = createInstance();

    const payload = buildClipboardPayload({
      places: [
        {
          id: "place__queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "transition__serve",
          inputArcs: [{ placeId: "place__queue", weight: 2, type: "standard" }],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
    });

    instance.commands.applyClipboardPaste({ payload });

    const [place] = instance.definition.get().places;
    const [transition] = instance.definition.get().transitions;
    expect(place?.id).toBe("PlaceQueue");
    expect(transition?.id).toBe("TransitionServe");
    expect(transition?.inputArcs).toEqual([
      { placeId: place?.id, weight: 2, type: "standard" },
    ]);
  });

  test("strips pasted items for disabled extensions", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: JSON.parse(JSON.stringify(emptySDCPN)) as SDCPN,
        capabilities: {
          disabledExtensions: ["colors", "dynamics", "parameters"],
        },
      }),
    });

    const payload = buildClipboardPayload({
      places: [
        {
          id: "Dynamic",
          colorId: "Particle",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "Motion" }],
          x: 0,
          y: 0,
        },
      ],
      types: [
        {
          id: "Particle",
          iconSlug: "circle",
          displayColor: "#34a0fa",
          elements: [],
        },
      ],
      differentialEquations: [
        {
          id: "Motion",
          colorId: "Particle",
          code: "export default Dynamics((token) => ({}));",
          arity: 1,
        },
      ],
      parameters: [
        {
          id: "rate",
          name: "Rate",
          type: "real",
          defaultValue: "1",
        },
      ],
    });

    const { newItemIds } = instance.commands.applyClipboardPaste({ payload });
    const definition = instance.definition.get();

    expect(newItemIds.map((item) => item.type)).toEqual(["place"]);
    expect(definition.types).toEqual([]);
    expect(definition.differentialEquations).toEqual([]);
    expect(definition.parameters).toEqual([]);
    expect(definition.places[0]).toMatchObject({
      colorId: null,
      dynamicsEnabled: false,
    });
  });

  test("reports the ids a paste changed", () => {
    const place = {
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    };
    const instance = createInstance({ ...emptySDCPN, places: [place] });

    const { renamedIds } = instance.commands.applyClipboardPaste({
      payload: buildClipboardPayload({
        places: [place, { ...place, id: "Done" }],
      }),
    });

    expect(renamedIds).toEqual([
      { type: "place", from: "Queue", to: "Queue2" },
    ]);
    expect(instance.definition.get().places.map(({ id }) => id)).toEqual([
      "Queue",
      "Queue2",
      "Done",
    ]);
  });

  test("does not report the id of an item a disabled extension strips", () => {
    const place = {
      id: "Particle",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    };
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: { ...emptySDCPN, places: [place] },
        capabilities: { disabledExtensions: ["colors"] },
      }),
    });

    // The token type would be numbered, since a place has its id.
    const result = instance.commands.applyClipboardPaste({
      payload: buildClipboardPayload({
        types: [
          {
            id: "Particle",
            iconSlug: "circle",
            displayColor: "#34a0fa",
            elements: [],
          },
        ],
      }),
    });

    expect(result).toEqual({ newItemIds: [], renamedIds: [] });
    expect(instance.definition.get().types).toEqual([]);
  });

  test("throws when the payload fails schema validation", () => {
    const instance = createInstance();

    expect(() =>
      instance.commands.applyClipboardPaste({
        payload: {
          format: "not-petrinaut",
          version: CLIPBOARD_FORMAT_VERSION,
          documentId: null,
          data: {
            places: [],
            transitions: [],
            types: [],
            differentialEquations: [],
            parameters: [],
          },
        } as unknown as ClipboardPayload,
      }),
    ).toThrow();

    expect(instance.definition.get().places).toEqual([]);
  });

  test("can paste into a component target", () => {
    const instance = createInstance({
      ...emptySDCPN,
      components: [
        {
          id: "Reusable",
          places: [],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
          componentInstances: [],
        },
      ],
    });

    const payload = buildClipboardPayload({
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

    const { newItemIds } = instance.commands.applyClipboardPaste({
      payload,
      targetComponentId: "Reusable",
    });
    const pastedPlace = newItemIds.find((item) => item.type === "place");

    expect(pastedPlace).toEqual({ type: "place", id: "Queue" });
    expect(instance.definition.get().places).toHaveLength(0);
    expect(instance.definition.get().components?.[0]?.places).toHaveLength(1);
    expect(instance.definition.get().components?.[0]?.places[0]?.id).toBe(
      pastedPlace!.id,
    );
  });
});

describe("applyAutoLayout", () => {
  test("no-ops for an empty net", async () => {
    const instance = createInstance();

    const { commitCount } = await instance.commands.applyAutoLayout();

    expect(commitCount).toBe(0);
  });

  test("repositions places when they have non-zero deltas", async () => {
    const instance = createInstance({
      ...emptySDCPN,
      places: [
        {
          id: "Input",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
        {
          id: "Output",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "Move",
          inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Output", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "export default Lambda(() => true);",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
    });

    const { commitCount } = await instance.commands.applyAutoLayout();

    expect(commitCount).toBeGreaterThan(0);
    const places = instance.definition.get().places;
    expect(places.map((place) => place.id).sort()).toEqual(["Input", "Output"]);
    expect(places.some((place) => place.x !== 0 || place.y !== 0)).toBe(true);
  });

  test("repositions component nodes when targetComponentId is provided", async () => {
    const instance = createInstance({
      ...emptySDCPN,
      components: [
        {
          id: "Reusable",
          places: [
            {
              id: "Input",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
            {
              id: "Output",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
          ],
          transitions: [
            {
              id: "Move",
              inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
              outputArcs: [{ placeId: "Output", weight: 1 }],
              lambdaType: "predicate",
              lambdaCode: "export default Lambda(() => true);",
              transitionKernelCode: "",
              x: 0,
              y: 0,
            },
          ],
          types: [],
          differentialEquations: [],
          parameters: [],
          componentInstances: [],
        },
      ],
    });

    const { commitCount } = await instance.commands.applyAutoLayout({
      targetComponentId: "Reusable",
    });

    expect(commitCount).toBeGreaterThan(0);
    expect(instance.definition.get().places).toEqual([]);
    expect(
      instance.definition
        .get()
        .components?.[0]?.places.some(
          (place) => place.x !== 0 || place.y !== 0,
        ),
    ).toBe(true);
  });
});
