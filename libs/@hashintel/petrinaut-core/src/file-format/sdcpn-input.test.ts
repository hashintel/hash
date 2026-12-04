import { describe, expect, it } from "vitest";

import { isSDCPNEqual } from "../document/deep-equal";
import { toPetrinautId } from "../document/petrinaut-id";
import { migrateSDCPN, normalizeSDCPN } from "./sdcpn-input";

import type { SDCPN } from "../types/sdcpn";
import type { SDCPNInput } from "./sdcpn-input";

// Compile-time invariant: every complete SDCPN is a valid SDCPNInput, so
// existing createJsonDocHandle callers that pass a full document keep working.
const _sdcpnIsAssignableToInput: (doc: SDCPN) => SDCPNInput = (doc) => doc;

/**
 * A document as a build before readable ids stored it: every entity has an
 * opaque id and a name, and code reads a place, a parameter and a token
 * attribute by name.
 */
const storedBefore = (): SDCPNInput => ({
  places: [
    { id: "p1", name: "Waiting room", colorId: "c1", x: 0, y: 0 },
    { id: "p2", name: "Served", colorId: "c1", x: 10, y: 0 },
  ],
  transitions: [
    {
      id: "t1",
      name: "Serve customer",
      inputArcs: [{ placeId: "p1" }],
      outputArcs: [{ placeId: "p2" }],
      lambdaType: "stochastic",
      lambdaCode:
        'return input["Waiting room"].length * parameters.service_rate;',
      transitionKernelCode:
        'return { Served: [{ waitTime: input["Waiting room"][0].waitTime }] };',
      x: 5,
      y: 0,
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
  parameters: [
    {
      id: "x1",
      name: "Service rate",
      variableName: "service_rate",
      type: "real",
      defaultValue: "2",
    },
  ],
});

/** What `storedBefore` is with readable ids. */
const storedNow: SDCPN = {
  places: [
    {
      id: "WaitingRoom",
      colorId: "Customer",
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    { id: "Served", colorId: "Customer", dynamicsEnabled: false, x: 10, y: 0 },
  ],
  transitions: [
    {
      id: "ServeCustomer",
      inputArcs: [{ placeId: "WaitingRoom", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Served", weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return input.WaitingRoom.length * parameters.service_rate;",
      transitionKernelCode:
        "return { Served: [{ wait_time: input.WaitingRoom[0].wait_time }] };",
      x: 5,
      y: 0,
    },
  ],
  types: [
    {
      id: "Customer",
      iconSlug: "circle",
      displayColor: "#808080",
      elements: [{ id: "wait_time", type: "real" }],
    },
  ],
  parameters: [
    {
      id: "service_rate",
      name: "Service rate",
      type: "real",
      defaultValue: "2",
    },
  ],
  differentialEquations: [],
};

describe("normalizeSDCPN", () => {
  it("fills plain-net defaults for omitted place and transition fields", () => {
    const result = normalizeSDCPN({
      places: [{ id: "Queue", x: 1, y: 2 }],
      transitions: [
        {
          id: "Serve",
          inputArcs: [{ placeId: "Queue" }],
          outputArcs: [{ placeId: "Queue" }],
          x: 3,
          y: 4,
        },
      ],
    });

    expect(result.places[0]).toEqual({
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 1,
      y: 2,
    });
    expect(result.transitions[0]).toEqual({
      id: "Serve",
      inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Queue", weight: 1 }],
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
      places: [{ id: "Queue", x: 0, y: 0 }],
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
        places: [{ id: "Queue", x: 1, y: 2, capacity }],
        transitions: [],
      };
      const normalized = normalizeSDCPN(input);
      expect(normalized.places).toStrictEqual([
        {
          id: "Queue",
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
          id: "Queue",
          x: 0,
          y: 0,
          colorId: "Customer",
          dynamicsEnabled: true,
          dynamics: [
            { differentialEquationId: "Wait" },
            { differentialEquationId: "Tire" },
          ],
          visualizerCode: "code",
          showAsInitialState: true,
        },
      ],
      transitions: [
        {
          id: "Serve",
          inputArcs: [{ placeId: "Queue", weight: 2, type: "inhibitor" }],
          outputArcs: [{ placeId: "Queue", weight: 3 }],
          x: 0,
          y: 0,
          lambdaType: "stochastic",
          lambdaCode: "l",
          transitionKernelCode: "k",
        },
      ],
    });

    expect(result.places[0]).toMatchObject({
      colorId: "Customer",
      dynamicsEnabled: true,
      dynamics: [
        { differentialEquationId: "Wait" },
        { differentialEquationId: "Tire" },
      ],
      visualizerCode: "code",
      showAsInitialState: true,
    });
    expect(result.transitions[0]).toMatchObject({
      inputArcs: [{ placeId: "Queue", weight: 2, type: "inhibitor" }],
      outputArcs: [{ placeId: "Queue", weight: 3 }],
      lambdaType: "stochastic",
      lambdaCode: "l",
      transitionKernelCode: "k",
    });
  });

  it("preserves explicit arc endpoints and passes through component fields", () => {
    const result = normalizeSDCPN({
      places: [{ id: "Queue", x: 0, y: 0, isPort: true }],
      transitions: [
        {
          id: "Serve",
          inputArcs: [
            {
              endpoint: {
                kind: "componentPort",
                componentInstanceId: "Stage1",
                portPlaceId: "Done",
              },
            },
          ],
          outputArcs: [{ endpoint: { kind: "place", placeId: "Queue" } }],
          x: 0,
          y: 0,
        },
      ],
      components: [
        {
          id: "Stage",
          places: [],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
        },
      ],
      componentInstances: [
        {
          id: "Stage1",
          component: { id: "Stage" },
          parameterValues: {},
          x: 0,
          y: 0,
        },
      ],
    });

    expect(result.places[0]!.isPort).toBe(true);
    // A reference is kept as written, whether or not an entity answers to it.
    expect(result.transitions[0]!.inputArcs[0]).toEqual({
      endpoint: {
        kind: "componentPort",
        componentInstanceId: "Stage1",
        portPlaceId: "Done",
      },
      weight: 1,
      type: "standard",
    });
    expect(result.transitions[0]!.outputArcs[0]).toEqual({
      endpoint: { kind: "place", placeId: "Queue" },
      weight: 1,
    });
    expect(result.components?.map(({ id }) => id)).toEqual(["Stage"]);
    expect(
      result.componentInstances?.map(({ id, component }) => [id, component]),
    ).toEqual([["Stage1", { id: "Stage" }]]);
  });

  it("omits component fields and arc endpoints that are absent", () => {
    const result = normalizeSDCPN({
      places: [],
      transitions: [
        {
          id: "Serve",
          inputArcs: [{ placeId: "Queue" }],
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
    // Stored JSON reaches the handle typed as the editor's own shape. Such a
    // net was also saved before ids were readable, so its names become ids.
    const stored = {
      places: [
        {
          id: "p1",
          name: "Tank",
          colorId: "c1",
          dynamicsEnabled: true,
          differentialEquationId: "de1",
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
      types: [
        {
          id: "c1",
          name: "Fluid",
          iconSlug: "circle",
          displayColor: "#808080",
          elements: [{ elementId: "e1", name: "level", type: "real" }],
        },
      ],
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
      id: "Tank",
      colorId: "Fluid",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "Drift" }],
      x: 0,
      y: 0,
    });
    expect(result.differentialEquations).toEqual([
      {
        id: "Drift",
        colorId: "Fluid",
        arity: 1,
        code: "const { level } = token;\nreturn { level: -level };",
      },
    ]);
  });

  it("is idempotent on an already-complete SDCPN", () => {
    const complete: SDCPN = {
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
          inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Queue", weight: 1 }],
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

  it("is idempotent on its own output for a document saved before ids were readable", () => {
    const once = normalizeSDCPN(storedBefore());

    expect(once).toStrictEqual(storedNow);
    expect(normalizeSDCPN(once)).toStrictEqual(once);
    expect(isSDCPNEqual(normalizeSDCPN(once), once)).toBe(true);
  });

  it("keeps an id that is not in the case of its kind as written", () => {
    // Nothing converts an id: the checks of the net report this one.
    const result = normalizeSDCPN({
      places: [{ id: "waiting room", x: 0, y: 0 }],
      transitions: [
        {
          id: "0a1f6f0e-3a55-4c0f-8a66-0d3f6c0d1a01",
          inputArcs: [{ placeId: "waiting room" }],
          outputArcs: [],
          x: 0,
          y: 0,
        },
      ],
    });

    expect(result.places[0]!.id).toBe("waiting room");
    expect(result.transitions[0]!.id).toBe(
      "0a1f6f0e-3a55-4c0f-8a66-0d3f6c0d1a01",
    );
    expect(result.transitions[0]!.inputArcs[0]!.placeId).toBe("waiting room");
  });
});

describe("normalizeSDCPN composition fields", () => {
  it("keeps fusions, port directions and bindings, with the ids they name as written", () => {
    const result = normalizeSDCPN({
      places: [{ id: "Queue", x: 0, y: 0, isPort: true, portDirection: "in" }],
      transitions: [],
      components: [],
      componentInstances: [],
      fusions: [{ members: [{ kind: "place", placeId: "Queue" }] }],
      implementations: [
        { interface: { id: "Stage" }, component: { id: "FastStage" } },
      ],
    });

    expect(result.implementations).toEqual([
      { interface: { id: "Stage" }, component: { id: "FastStage" } },
    ]);

    expect(result.places[0]?.portDirection).toBe("in");
    expect(result.fusions).toEqual([
      { members: [{ kind: "place", placeId: "Queue" }] },
    ]);
  });

  it("takes the name of an instance and a component saved before ids were readable as their ids, and drops the id and the name of a fusion", () => {
    const result = normalizeSDCPN({
      places: [{ id: "p1", name: "Buffer", x: 0, y: 0 }],
      transitions: [],
      components: [
        {
          id: "s1",
          name: "Packing stage",
          places: [
            {
              id: "p9",
              name: "Done",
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
      componentInstances: [
        {
          id: "ci1",
          name: "Stage 1",
          component: { id: "s1" },
          parameterValues: {},
          x: 0,
          y: 0,
        },
      ],
      fusions: [
        {
          id: "f1",
          name: "Hand over",
          description: "Between the buffer and the stage",
          members: [
            { kind: "place", placeId: "p1" },
            {
              kind: "componentPort",
              componentInstanceId: "ci1",
              portPlaceId: "p9",
            },
          ],
        },
      ],
      implementations: [{ interface: { id: "s1" }, component: { id: "s1" } }],
    });

    expect(result.components?.map(({ id }) => id)).toEqual(["PackingStage"]);
    expect(result.components?.[0]?.places.map(({ id }) => id)).toEqual([
      "Done",
    ]);
    expect(result.componentInstances).toEqual([
      {
        id: "Stage1",
        component: { id: "PackingStage" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ]);
    expect(result.fusions).toEqual([
      {
        members: [
          { kind: "place", placeId: "Buffer" },
          {
            kind: "componentPort",
            componentInstanceId: "Stage1",
            portPlaceId: "Done",
          },
        ],
      },
    ]);
    expect(result.implementations).toEqual([
      { interface: { id: "PackingStage" }, component: { id: "PackingStage" } },
    ]);
  });
});

describe("migrateSDCPN", () => {
  it("returns what normalizeSDCPN returns, with what happened to the ids", () => {
    const { sdcpn, idMigration } = migrateSDCPN(storedBefore());

    expect(sdcpn).toStrictEqual(storedNow);
    expect(sdcpn).toStrictEqual(normalizeSDCPN(storedBefore()));
    expect(idMigration).not.toBeNull();
  });

  it("lists the id each entity of an older document had and has", () => {
    const { idMigration } = migrateSDCPN(storedBefore());

    // The id an entity had is listed as the Petrinaut id a host knew it by.
    expect(idMigration!.ids).toHaveLength(6);
    expect(idMigration!.ids).toContainEqual({
      kind: "place",
      componentId: null,
      from: toPetrinautId("p1"),
      to: "WaitingRoom",
      formerName: "Waiting room",
    });
    expect(idMigration!.ids).toContainEqual({
      kind: "place",
      componentId: null,
      from: toPetrinautId("p2"),
      to: "Served",
      formerName: "Served",
    });
    expect(idMigration!.ids).toContainEqual({
      kind: "transition",
      componentId: null,
      from: toPetrinautId("t1"),
      to: "ServeCustomer",
      formerName: "Serve customer",
    });
    expect(idMigration!.ids).toContainEqual({
      kind: "type",
      componentId: null,
      from: toPetrinautId("c1"),
      to: "Customer",
      formerName: "Customer",
    });
    expect(idMigration!.ids).toContainEqual({
      kind: "typeElement",
      componentId: null,
      ownerId: "Customer",
      from: toPetrinautId("e1"),
      to: "wait_time",
      formerName: "waitTime",
    });
    expect(idMigration!.ids).toContainEqual({
      kind: "parameter",
      componentId: null,
      from: toPetrinautId("x1"),
      to: "service_rate",
      formerName: "service_rate",
    });
  });

  it("lists apart the entities whose id is not the name they had, and no code where all of it was rewritten", () => {
    const { idMigration } = migrateSDCPN(storedBefore());

    expect(
      idMigration!.adjusted.map((entry) => [
        entry.kind,
        entry.formerName,
        entry.to,
      ]),
    ).toEqual([
      ["typeElement", "waitTime", "wait_time"],
      ["place", "Waiting room", "WaitingRoom"],
      ["transition", "Serve customer", "ServeCustomer"],
    ]);
    expect(idMigration!.unrewritten).toEqual([]);
  });

  it("numbers a name two entities of an older document share, and lists the one that changed", () => {
    const { sdcpn, idMigration } = migrateSDCPN({
      places: [
        { id: "p1", name: "Queue", x: 0, y: 0 },
        { id: "p2", name: "Queue", x: 0, y: 0 },
      ],
      transitions: [
        {
          id: "t1",
          name: "Queue",
          inputArcs: [{ placeId: "p2" }],
          outputArcs: [{ placeId: "p1" }],
          x: 0,
          y: 0,
        },
      ],
    });

    expect(sdcpn.places.map(({ id }) => id)).toEqual(["Queue", "Queue2"]);
    expect(sdcpn.transitions[0]).toMatchObject({
      id: "Queue3",
      inputArcs: [{ placeId: "Queue2" }],
      outputArcs: [{ placeId: "Queue" }],
    });
    expect(
      idMigration!.adjusted.map((entry) => [entry.kind, entry.from, entry.to]),
    ).toEqual([
      ["place", toPetrinautId("p2"), "Queue2"],
      ["transition", toPetrinautId("t1"), "Queue3"],
    ]);
  });

  it("lists the code it could not rewrite, and leaves that code as it is", () => {
    const { sdcpn, idMigration } = migrateSDCPN({
      places: [{ id: "p1", name: "Waiting room", x: 0, y: 0 }],
      transitions: [
        {
          id: "t1",
          name: "Serve",
          inputArcs: [{ placeId: "p1" }],
          outputArcs: [],
          // The string never ends, so the code cannot be read to its end.
          lambdaCode: 'return input["Waiting room',
          x: 0,
          y: 0,
        },
      ],
    });

    expect(sdcpn.transitions[0]!.lambdaCode).toBe('return input["Waiting room');
    expect(idMigration!.unrewritten).toEqual([
      {
        itemId: "Serve",
        part: "lambda",
        reason:
          "The code could not be read to its end, so it was left as it is.",
        renames: [{ from: "Waiting room", to: "WaitingRoom" }],
      },
    ]);
  });

  it("keeps the ids of a current document as written, with no id migration", () => {
    const { sdcpn, idMigration } = migrateSDCPN(storedNow);

    expect(idMigration).toBeNull();
    expect(sdcpn).toStrictEqual(storedNow);
  });

  it("fills defaults into a current document without an id migration", () => {
    const { sdcpn, idMigration } = migrateSDCPN({
      places: [{ id: "Queue", x: 0, y: 0 }],
      transitions: [
        {
          id: "Serve",
          inputArcs: [{ placeId: "Queue" }],
          outputArcs: [],
          x: 0,
          y: 0,
        },
      ],
      parameters: [
        {
          id: "arrival_rate",
          name: "Arrival rate",
          type: "real",
          defaultValue: "1",
        },
      ],
    });

    expect(idMigration).toBeNull();
    expect(sdcpn.places[0]!.id).toBe("Queue");
    expect(sdcpn.transitions[0]).toMatchObject({
      id: "Serve",
      inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
    });
    // A parameter keeps its name in a current document: it is its label.
    expect(sdcpn.parameters).toEqual([
      {
        id: "arrival_rate",
        name: "Arrival rate",
        type: "real",
        defaultValue: "1",
      },
    ]);
  });
});
