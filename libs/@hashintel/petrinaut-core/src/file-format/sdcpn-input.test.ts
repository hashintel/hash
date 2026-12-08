import { describe, expect, it } from "vitest";

import { isSDCPNEqual } from "../document/deep-equal";
import { toPetrinautId } from "../document/petrinaut-id";
import { migrateSDCPN, normalizeSDCPN } from "./sdcpn-input";

import type { SDCPN } from "../types/sdcpn";
import type { SDCPNInput } from "./sdcpn-input";

const idOf = toPetrinautId;

// Compile-time invariant: every complete SDCPN is a valid SDCPNInput, so
// existing createJsonDocHandle callers that pass a full document keep working.
const _sdcpnIsAssignableToInput: (doc: SDCPN) => SDCPNInput = (doc) => doc;

describe("normalizeSDCPN", () => {
  it("fills plain-net defaults for omitted place and transition fields", () => {
    const result = normalizeSDCPN({
      places: [{ id: "p1", name: "P1", x: 1, y: 2 }],
      transitions: [
        {
          id: "t1",
          name: "T1",
          inputArcs: [{ placeId: "p1" }],
          outputArcs: [{ placeId: "p1" }],
          x: 3,
          y: 4,
        },
      ],
    });

    expect(result.places[0]).toEqual({
      id: idOf("p1"),
      name: "P1",
      colorId: null,
      dynamicsEnabled: false,
      x: 1,
      y: 2,
    });
    expect(result.transitions[0]).toEqual({
      id: idOf("t1"),
      name: "T1",
      inputArcs: [{ placeId: idOf("p1"), weight: 1, type: "standard" }],
      outputArcs: [{ placeId: idOf("p1"), weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 3,
      y: 4,
    });
    expect(result.types).toEqual([]);
    expect(result.parameters).toEqual([]);
    expect(result.differentialEquations).toEqual([]);
  });

  it("omits optional keys that are absent so structural equality is preserved", () => {
    const result = normalizeSDCPN({
      places: [{ id: "p1", name: "P1", x: 0, y: 0 }],
      transitions: [],
    });

    expect(Object.hasOwn(result.places[0]!, "visualizerCode")).toBe(false);
    expect(Object.hasOwn(result.places[0]!, "showAsInitialState")).toBe(false);
    expect(Object.hasOwn(result.places[0]!, "dynamics")).toBe(false);
    expect(Object.hasOwn(result, "scenarios")).toBe(false);
    expect(Object.hasOwn(result, "metrics")).toBe(false);
  });

  it.each([undefined, null, 0, 3])(
    "preserves capacity %s without inventing an absent capacity",
    (capacity) => {
      const input: SDCPNInput = {
        places: [{ id: "p1", name: "Capacity", x: 1, y: 2, capacity }],
        transitions: [],
      };
      const normalized = normalizeSDCPN(input);
      expect(normalized.places).toStrictEqual([
        {
          id: idOf("p1"),
          name: "Capacity",
          x: 1,
          y: 2,
          colorId: null,
          dynamicsEnabled: false,
          ...(capacity === undefined ? {} : { capacity }),
        },
      ]);
      expect(normalizeSDCPN(normalized)).toStrictEqual(normalized);
    },
  );

  it("preserves provided extension values instead of overwriting them", () => {
    const result = normalizeSDCPN({
      places: [
        {
          id: "p1",
          name: "P1",
          x: 0,
          y: 0,
          colorId: "c1",
          dynamicsEnabled: true,
          dynamics: [
            { differentialEquationId: "d1" },
            { differentialEquationId: "d2" },
          ],
          visualizerCode: "code",
          showAsInitialState: true,
        },
      ],
      transitions: [
        {
          id: "t1",
          name: "T1",
          inputArcs: [{ placeId: "p1", weight: 2, type: "inhibitor" }],
          outputArcs: [{ placeId: "p1", weight: 3 }],
          x: 0,
          y: 0,
          lambdaType: "stochastic",
          lambdaCode: "l",
          transitionKernelCode: "k",
        },
      ],
    });

    expect(result.places[0]).toMatchObject({
      colorId: idOf("c1"),
      dynamicsEnabled: true,
      dynamics: [
        { differentialEquationId: idOf("d1") },
        { differentialEquationId: idOf("d2") },
      ],
      visualizerCode: "code",
      showAsInitialState: true,
    });
    expect(result.transitions[0]).toMatchObject({
      inputArcs: [{ placeId: idOf("p1"), weight: 2, type: "inhibitor" }],
      outputArcs: [{ placeId: idOf("p1"), weight: 3 }],
      lambdaType: "stochastic",
      lambdaCode: "l",
      transitionKernelCode: "k",
    });
  });

  it("preserves explicit arc endpoints and passes through component fields", () => {
    const result = normalizeSDCPN({
      places: [{ id: "p1", name: "P1", x: 0, y: 0, isPort: true }],
      transitions: [
        {
          id: "t1",
          name: "T1",
          inputArcs: [
            {
              endpoint: {
                kind: "componentPort",
                componentInstanceId: "ci1",
                portPlaceId: "p9",
              },
            },
          ],
          outputArcs: [{ endpoint: { kind: "place", placeId: "p1" } }],
          x: 0,
          y: 0,
        },
      ],
      components: [
        {
          id: "s1",
          name: "S1",
          places: [],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
        },
      ],
      componentInstances: [
        {
          id: "ci1",
          name: "CI1",
          component: { id: "s1" },
          parameterValues: {},
          x: 0,
          y: 0,
        },
      ],
    });

    expect(result.places[0]!.isPort).toBe(true);
    expect(result.transitions[0]!.inputArcs[0]).toEqual({
      endpoint: {
        kind: "componentPort",
        componentInstanceId: idOf("ci1"),
        portPlaceId: idOf("p9"),
      },
      weight: 1,
      type: "standard",
    });
    expect(result.transitions[0]!.outputArcs[0]).toEqual({
      endpoint: { kind: "place", placeId: idOf("p1") },
      weight: 1,
    });
    expect(result.components?.map(({ id }) => id)).toEqual([
      toPetrinautId("s1"),
    ]);
    expect(
      result.componentInstances?.map(({ component }) => component),
    ).toEqual([{ id: toPetrinautId("s1") }]);
  });

  it("omits component fields and arc endpoints that are absent", () => {
    const result = normalizeSDCPN({
      places: [],
      transitions: [
        {
          id: "t1",
          name: "T1",
          inputArcs: [{ placeId: "p1" }],
          outputArcs: [],
          x: 0,
          y: 0,
        },
      ],
    });

    expect(Object.hasOwn(result, "components")).toBe(false);
    expect(Object.hasOwn(result, "componentInstances")).toBe(false);
    expect(Object.hasOwn(result.places, "isPort")).toBe(false);
    expect(
      Object.hasOwn(result.transitions[0]!.inputArcs[0]!, "endpoint"),
    ).toBe(false);
  });

  it("loads a net saved before equations composed with an arity", () => {
    // Stored JSON reaches the handle typed as the editor's own shape.
    const stored = {
      places: [
        {
          id: "p1",
          name: "P1",
          colorId: "c1",
          dynamicsEnabled: true,
          differentialEquationId: "de1",
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
      differentialEquations: [
        {
          id: "de1",
          colorId: "c1",
          name: "Drift",
          code: "return tokens.map(({ level }) => ({ level: -level }));",
        },
      ],
    } as unknown as SDCPNInput;
    const result = normalizeSDCPN(stored);
    expect(result.places[0]).toEqual({
      id: idOf("p1"),
      name: "P1",
      colorId: idOf("c1"),
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: idOf("de1") }],
      x: 0,
      y: 0,
    });
    expect(result.differentialEquations).toEqual([
      {
        id: idOf("de1"),
        colorId: idOf("c1"),
        name: "Drift",
        arity: 1,
        code: "const { level } = token;\nreturn { level: -level };",
      },
    ]);
  });

  it("is idempotent on an already-complete SDCPN", () => {
    const complete: SDCPN = {
      places: [
        {
          id: idOf("p1"),
          name: "P1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: idOf("t1"),
          name: "T1",
          inputArcs: [{ placeId: idOf("p1"), weight: 1, type: "standard" }],
          outputArcs: [{ placeId: idOf("p1"), weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
      types: [],
      parameters: [],
      differentialEquations: [],
    };

    expect(isSDCPNEqual(normalizeSDCPN(complete), complete)).toBe(true);
  });
});

describe("migrateSDCPN", () => {
  const older: SDCPNInput = {
    places: [
      { id: "p1", name: "Waiting line", x: 0, y: 0 },
      { id: "p2", name: "Served", x: 0, y: 0 },
    ],
    transitions: [
      {
        id: "t1",
        name: "Served",
        inputArcs: [{ placeId: "p1" }],
        outputArcs: [{ placeId: "p2" }],
        lambdaCode: 'return input["Waiting line"].length > 0;',
        x: 0,
        y: 0,
      },
    ],
  };

  it("brings the names of an older net to the rule under the ids it had", () => {
    const { sdcpn, nameChanges } = migrateSDCPN(older);

    expect(sdcpn.places).toMatchObject([
      { id: idOf("p1"), name: "WaitingLine", title: "Waiting line" },
      { id: idOf("p2"), name: "Served" },
    ]);
    expect(sdcpn.transitions[0]).toMatchObject({
      id: idOf("t1"),
      name: "Served2",
      title: "Served",
      inputArcs: [{ placeId: idOf("p1") }],
      lambdaCode: "return input.WaitingLine.length > 0;",
    });
    expect(nameChanges?.renamed.map(({ from, to }) => [from, to])).toEqual([
      ["Waiting line", "WaitingLine"],
      ["Served", "Served2"],
    ]);
    expect(isSDCPNEqual(normalizeSDCPN(older), sdcpn)).toBe(true);
  });

  it("reports no change for a net whose names stand", () => {
    const { sdcpn } = migrateSDCPN(older);

    expect(migrateSDCPN(sdcpn)).toEqual({ sdcpn, nameChanges: null });
  });
});

describe("normalizeSDCPN composition fields", () => {
  it("keeps fusions and port directions, canonicalizing the ids members name", () => {
    const result = normalizeSDCPN({
      places: [
        { id: "p", name: "P", x: 0, y: 0, isPort: true, portDirection: "in" },
      ],
      transitions: [],
      components: [],
      componentInstances: [],
      fusions: [{ id: "f", members: [{ kind: "place", placeId: "p" }] }],
      implementations: [
        { interface: { id: "stage" }, component: { id: "fast" } },
      ],
    });

    expect(result.implementations).toEqual([
      {
        interface: { id: toPetrinautId("stage") },
        component: { id: toPetrinautId("fast") },
      },
    ]);

    expect(result.places[0]?.portDirection).toBe("in");
    expect(result.fusions).toEqual([
      {
        id: toPetrinautId("f"),
        members: [{ kind: "place", placeId: toPetrinautId("p") }],
      },
    ]);
  });
});
