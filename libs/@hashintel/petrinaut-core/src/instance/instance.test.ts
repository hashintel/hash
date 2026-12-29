import { describe, expect, it, vi } from "vitest";

import { toPetrinautId } from "../document/petrinaut-id";
import { createJsonDocHandle } from "../handle";
import { editNet } from "../patches";
import { createPetrinaut } from "./instance";

import type { PetrinautDocHandle } from "../handle";
import type { SDCPN } from "../types/sdcpn";

const idOf = toPetrinautId;

const empty = (): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
});

const colour: SDCPN["types"][number] = {
  id: idOf("t1"),
  name: "Color1",
  iconSlug: "circle",
  displayColor: "#FF0000",
  elements: [{ id: idOf("e1"), name: "x", type: "real" }],
};

const place = (
  key: string,
  fields: Partial<SDCPN["places"][number]> = {},
): SDCPN["places"][number] => ({
  id: idOf(key),
  name: key.toUpperCase(),
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...fields,
});

const coloured = (): SDCPN => ({
  ...empty(),
  places: [
    place("p1", {
      colorId: idOf("t1"),
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: idOf("d1") }],
      visualizerCode: "return <Visualizer.Svg />;",
    }),
  ],
  types: [colour],
  differentialEquations: [
    {
      arity: 1,
      id: idOf("d1"),
      name: "Dynamics1",
      colorId: idOf("t1"),
      code: "export default Dynamics(({ x }) => ({ x }));",
    },
  ],
  scenarios: [
    {
      id: idOf("s1"),
      name: "Scenario1",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: {
        type: "per_place",
        content: { [idOf("p1")]: [[1], [2]] },
      },
    },
  ],
});

describe("createPetrinaut", () => {
  it("observes its handle only while the definition has subscribers", () => {
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(() => unsubscribe);
    const handle: PetrinautDocHandle = {
      ...createJsonDocHandle({ initial: empty() }),
      subscribe,
    };

    const instance = createPetrinaut({ document: handle });
    expect(subscribe).not.toHaveBeenCalled();

    const stop = instance.definition.subscribe(() => {});
    expect(subscribe).toHaveBeenCalledOnce();
    stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("exposes the current definition through a ReadableStore", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({ initial: empty() }),
    });
    expect(instance.definition.get()).toEqual(empty());

    const seen: SDCPN[] = [];
    instance.definition.subscribe((value) => seen.push(value));
    instance.mutations.addType(colour);

    expect(instance.definition.get().types).toHaveLength(1);
    expect(seen.map(({ types }) => types.length)).toEqual([1]);
  });

  it("changes nothing and has no history when readonly", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({ initial: empty() }),
      readonly: true,
    });
    instance.mutations.addType(colour);

    expect(instance.definition.get().types).toHaveLength(0);
    expect(instance.history).toBeNull();
  });

  it("derives readonly and extension settings from handle capabilities", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: empty(),
        capabilities: {
          readonly: true,
          disabledExtensions: [
            "colors",
            "stochasticity",
            "dynamics",
            "parameters",
          ],
        },
      }),
    });

    expect(instance.readonly).toBe(true);
    expect(instance.extensions).toEqual({
      colors: false,
      stochasticity: false,
      dynamics: false,
      parameters: false,
      components: true,
    });
  });

  it("disables dynamics whenever colors are disabled", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: empty(),
        capabilities: { disabledExtensions: ["colors"] },
      }),
    });

    expect(instance.capabilities.disabledExtensions).toEqual([
      "colors",
      "dynamics",
    ]);
    expect(instance.extensions).toEqual({
      colors: false,
      stochasticity: true,
      dynamics: false,
      parameters: true,
      components: true,
    });
  });

  it("shows no data of an extension that is off, and leaves it in the handle through an edit", async () => {
    const handle = createJsonDocHandle({
      initial: coloured(),
      capabilities: { disabledExtensions: ["colors"] },
    });
    const instance = createPetrinaut({ document: handle });

    expect(instance.definition.get()).toMatchObject({
      types: [],
      differentialEquations: [],
      places: [{ colorId: null, dynamicsEnabled: false }],
    });
    expect(instance.definition.get().scenarios?.[0]?.initialState).toEqual({
      type: "per_place",
      content: { [idOf("p1")]: "2" },
    });

    instance.mutations.updatePlacePosition({
      placeId: "p1",
      position: { x: 40, y: 8 },
    });
    await instance.commands.applyAutoLayout();
    instance.history!.undo();

    expect(handle.doc()).toEqual({
      ...coloured(),
      places: [{ ...coloured().places[0]!, x: 40, y: 8 }],
    });
  });

  it("adds nothing an extension that is off would show", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: empty(),
        capabilities: { disabledExtensions: ["colors"] },
      }),
    });
    instance.mutations.addPlace(
      place("p1", { colorId: idOf("t1"), dynamicsEnabled: true }),
    );

    expect(instance.handle.doc().places[0]).toMatchObject({
      colorId: null,
      dynamicsEnabled: false,
    });
  });

  it("removes the code of a transition when its last coloured output leaves, and undo brings it back", () => {
    const kernel = "export default TransitionKernel(() => ({}));";
    const handle = createJsonDocHandle({
      initial: {
        ...coloured(),
        transitions: [
          {
            id: idOf("tr1"),
            name: "Transition1",
            inputArcs: [],
            outputArcs: [{ placeId: idOf("p1"), weight: 1 }],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: kernel,
            x: 0,
            y: 0,
          },
        ],
      },
    });
    const instance = createPetrinaut({ document: handle });
    const kernelNow = () =>
      instance.definition.get().transitions[0]!.transitionKernelCode;

    instance.mutations.updatePlace({
      placeId: "p1",
      update: { colorId: null, dynamicsEnabled: false, dynamics: [] },
    });
    expect(kernelNow()).toBe("");
    instance.history!.undo();
    expect(kernelNow()).toBe(kernel);
  });

  it("does not show code written past it on a transition that can have none", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const instance = createPetrinaut({ document: handle });
    handle.apply(
      editNet(handle.doc(), (net) => {
        net.places.push(place("p1"));
        net.transitions.push({
          id: idOf("tr1"),
          name: "Transition1",
          inputArcs: [],
          outputArcs: [{ placeId: idOf("p1"), weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "export default TransitionKernel(() => ({}));",
          x: 0,
          y: 0,
        });
      }),
    );

    expect(instance.definition.get().transitions[0]!.transitionKernelCode).toBe(
      "",
    );
  });
});
