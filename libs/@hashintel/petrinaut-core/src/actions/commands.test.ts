import { describe, expect, test } from "vitest";

import {
  CLIPBOARD_FORMAT_VERSION,
  type ClipboardPayload,
} from "../clipboard/types";
import { toPetrinautId } from "../document/petrinaut-id";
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
          id: "place-1",
          name: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    const { newItemIds } = instance.commands.applyClipboardPaste({ payload });
    const pastedPlace = newItemIds.find((item) => item.type === "place");

    expect(pastedPlace).toBeDefined();
    expect(instance.definition.get().places).toHaveLength(1);
    expect(instance.definition.get().places[0]!.id).toBe(pastedPlace!.id);
  });

  test("pastes a payload written with legacy ids with its arcs intact", () => {
    const instance = createInstance();

    const payload = buildClipboardPayload({
      places: [
        {
          id: "place__queue",
          name: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "transition__serve",
          name: "Serve",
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
    expect(transition?.inputArcs).toEqual([
      { placeId: place?.id, weight: 2, type: "standard" },
    ]);
  });

  test("reports the items a paste gave another name", () => {
    const place = {
      id: "place-1",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    };
    const instance = createInstance({ ...emptySDCPN, places: [place] });

    const { renamedItems } = instance.commands.applyClipboardPaste({
      payload: buildClipboardPayload({
        places: [place, { ...place, id: "place-2", name: "Done" }],
      }),
    });

    const places = instance.definition.get().places;
    expect(places.map(({ name }) => name)).toEqual(["Queue", "Queue2", "Done"]);
    expect(renamedItems).toEqual([
      { type: "place", id: places[1]!.id, from: "Queue", to: "Queue2" },
    ]);
  });

  test("does not report an item a disabled extension strips", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: {
          ...emptySDCPN,
          places: [
            {
              id: "place-1",
              name: "Particle",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
          ],
        },
        capabilities: { disabledExtensions: ["colors"] },
      }),
    });

    // The token type would be numbered, since a place has its name.
    const result = instance.commands.applyClipboardPaste({
      payload: buildClipboardPayload({
        types: [
          {
            id: "type-1",
            name: "Particle",
            iconSlug: "circle",
            displayColor: "#34a0fa",
            elements: [],
          },
        ],
      }),
    });

    expect(result).toEqual({ newItemIds: [], renamedItems: [] });
    expect(instance.definition.get().types).toEqual([]);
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
          id: "place-1",
          name: "Dynamic",
          colorId: "type-1",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "equation-1" }],
          x: 0,
          y: 0,
        },
      ],
      types: [
        {
          id: "type-1",
          name: "Particle",
          iconSlug: "circle",
          displayColor: "#34a0fa",
          elements: [],
        },
      ],
      differentialEquations: [
        {
          id: "equation-1",
          name: "Motion",
          colorId: "type-1",
          code: "export default Dynamics((token) => ({}));",
          arity: 1,
        },
      ],
      parameters: [
        {
          id: "parameter-1",
          name: "rate",
          title: "Rate",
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
          id: "component-1",
          name: "Reusable component",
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
          id: "place-1",
          name: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    const { newItemIds } = instance.commands.applyClipboardPaste({
      payload,
      targetComponentId: "component-1",
    });
    const pastedPlace = newItemIds.find((item) => item.type === "place");

    expect(pastedPlace).toBeDefined();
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
          id: "place-1",
          name: "Input",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
        {
          id: "place-2",
          name: "Output",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "transition-1",
          name: "Move",
          inputArcs: [{ placeId: "place-1", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "place-2", weight: 1 }],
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
    expect(places.map((place) => place.id).sort()).toEqual(
      [toPetrinautId("place-1"), toPetrinautId("place-2")].sort(),
    );
    expect(places.some((place) => place.x !== 0 || place.y !== 0)).toBe(true);
  });

  test("repositions component nodes when targetComponentId is provided", async () => {
    const instance = createInstance({
      ...emptySDCPN,
      components: [
        {
          id: "component-1",
          name: "Reusable component",
          places: [
            {
              id: "place-1",
              name: "Input",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
            {
              id: "place-2",
              name: "Output",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
          ],
          transitions: [
            {
              id: "transition-1",
              name: "Move",
              inputArcs: [{ placeId: "place-1", weight: 1, type: "standard" }],
              outputArcs: [{ placeId: "place-2", weight: 1 }],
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
      targetComponentId: "component-1",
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
