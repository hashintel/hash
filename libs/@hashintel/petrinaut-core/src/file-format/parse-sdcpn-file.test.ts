import { describe, expect, it } from "vitest";

import { MAX_DIFFERENTIAL_EQUATION_ARITY } from "../document/equation-arity";
import { toPetrinautId } from "../document/petrinaut-id";
import { parseSDCPNDocument, parseSDCPNFile } from "./parse-sdcpn-file";
import { serializeSDCPN } from "./serialize-sdcpn";

const minimalPlace = {
  id: "Queue",
  colorId: null,
  dynamicsEnabled: false,
  x: 100,
  y: 200,
};

const minimalTransition = {
  id: "Serve",
  inputArcs: [{ placeId: "Queue", weight: 1 }],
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

/**
 * The same net as a build before readable ids saved it: each entity has an
 * opaque id and a name.
 */
const olderPlace = {
  id: "p1",
  name: "Place 1",
  colorId: null,
  dynamicsEnabled: false,
  x: 100,
  y: 200,
};

const olderTransition = {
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

const olderSDCPN = {
  title: "Test Net",
  places: [olderPlace],
  transitions: [olderTransition],
};

const waitingRoomId = "0a1f6f0e-3a55-4c0f-8a66-0d3f6c0d1a01";

/** A whole net as a build before readable ids saved it. */
const olderClinic = {
  title: "Clinic",
  places: [
    {
      id: waitingRoomId,
      name: "Waiting room",
      colorId: "c1",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "de1" }],
      x: 0,
      y: 0,
    },
    {
      id: "p2",
      name: "Treated",
      colorId: "c1",
      dynamicsEnabled: false,
      x: 200,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "t1",
      name: "Treat patient",
      inputArcs: [{ placeId: waitingRoomId, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "p2", weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode:
        'return input["Waiting room"].length * parameters.treatment_rate;',
      transitionKernelCode: "return { Treated: [{ painLevel: 0 }] };",
      x: 100,
      y: 0,
    },
  ],
  types: [
    {
      id: "c1",
      name: "Patient",
      elements: [{ elementId: "e1", name: "painLevel", type: "real" }],
    },
  ],
  differentialEquations: [
    {
      id: "de1",
      name: "Pain relief",
      colorId: "c1",
      arity: 1,
      code: "return { painLevel: -parameters.treatment_rate };",
    },
  ],
  parameters: [
    {
      id: "x1",
      name: "Treatment rate",
      variableName: "treatment_rate",
      type: "real",
      defaultValue: "0.5",
    },
  ],
  metrics: [
    {
      id: "m1",
      name: "Patients waiting",
      code: 'return state.places["Waiting room"].count;',
    },
  ],
  scenarios: [
    {
      id: "s1",
      name: "Busy day",
      scenarioParameters: [
        { type: "integer", identifier: "arrivals", default: 20 },
      ],
      parameterOverrides: { x1: "scenario.arrivals / 40" },
      initialState: {
        type: "per_place",
        content: { [waitingRoomId]: "scenario.arrivals" },
      },
    },
  ],
};

/** `olderClinic` as it is with readable ids, and as a build of today saves it. */
const clinic = {
  title: "Clinic",
  places: [
    {
      id: "WaitingRoom",
      colorId: "Patient",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "PainRelief" }],
      x: 0,
      y: 0,
    },
    {
      id: "Treated",
      colorId: "Patient",
      dynamicsEnabled: false,
      x: 200,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "TreatPatient",
      inputArcs: [{ placeId: "WaitingRoom", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Treated", weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode:
        "return input.WaitingRoom.length * parameters.treatment_rate;",
      transitionKernelCode: "return { Treated: [{ pain_level: 0 }] };",
      x: 100,
      y: 0,
    },
  ],
  types: [
    {
      id: "Patient",
      iconSlug: "circle",
      displayColor: "#808080",
      elements: [{ id: "pain_level", type: "real" }],
    },
  ],
  differentialEquations: [
    {
      id: "PainRelief",
      colorId: "Patient",
      arity: 1,
      code: "return { pain_level: -parameters.treatment_rate };",
    },
  ],
  parameters: [
    {
      id: "treatment_rate",
      name: "Treatment rate",
      type: "real",
      defaultValue: "0.5",
    },
  ],
  metrics: [
    {
      id: "PatientsWaiting",
      code: "return state.places.WaitingRoom.count;",
    },
  ],
  scenarios: [
    {
      id: "BusyDay",
      name: "Busy day",
      scenarioParameters: [{ type: "integer", id: "arrivals", default: 20 }],
      parameterOverrides: { treatment_rate: "scenario.arrivals / 40" },
      initialState: {
        type: "per_place",
        content: { WaitingRoom: "scenario.arrivals" },
      },
    },
  ],
  components: [],
  componentInstances: [],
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
              id: "arrival_rate",
              name: "Arrival rate",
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

    it("rejects an invalid parameter default in a file saved before ids were readable", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...olderSDCPN,
        parameters: [
          {
            id: "x1",
            name: "Arrival rate",
            variableName: "arrival_rate",
            type: "integer",
            defaultValue: "1.5",
          },
        ],
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain("Default value must be an integer");
      }
    });

    it("labels a parameter that has no name with its id", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        parameters: [{ id: "arrival_rate", type: "real", defaultValue: "1" }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.parameters).toEqual([
        {
          id: "arrival_rate",
          name: "arrival_rate",
          type: "real",
          defaultValue: "1",
        },
      ]);
      expect(result.idMigration).toBeNull();
    });

    it("preserves read arc types during import", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        transitions: [
          {
            ...minimalTransition,
            inputArcs: [{ placeId: "Queue", weight: 1, type: "read" }],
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
            id: "Stage1",
            component: { id: "Stage" },
            parameterValues: {},
            x: 500,
            y: 600,
          },
        ],
        components: [
          {
            id: "Stage",
            places: [
              {
                id: "Done",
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
        id: "Stage1",
        component: { id: "Stage" },
      });
      expect(result.sdcpn.components?.[0]?.id).toBe("Stage");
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
                  componentInstanceId: "Stage1",
                  portPlaceId: "Done",
                },
                weight: 1,
              },
            ],
          },
        ],
        componentInstances: [
          {
            id: "Stage1",
            component: { id: "Stage" },
            parameterValues: {},
            x: 500,
            y: 600,
          },
        ],
        components: [
          {
            id: "Stage",
            places: [
              {
                id: "Done",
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
          componentInstanceId: "Stage1",
          portPlaceId: "Done",
        },
        weight: 1,
      });
    });

    it("preserves relaxed scenario and metric import defaults", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        scenarios: [{ id: "BusyDay" }],
        metrics: [{ id: "QueueLength" }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.scenarios?.[0]).toMatchObject({
        id: "BusyDay",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      });
      expect(result.sdcpn.metrics?.[0]).toEqual({
        id: "QueueLength",
        code: "",
      });
    });

    it("defaults optional transition lambda and kernel fields", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        transitions: [
          {
            id: "Serve",
            inputArcs: [{ placeId: "Queue", weight: 1 }],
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
        places: [{ id: "Queue" }],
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
            inputArcs: [{ placeId: "Queue" }],
            outputArcs: [{ placeId: "Queue" }],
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
      // A file that links an equation this way was saved before ids were
      // readable, so its names become ids and the references follow.
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...olderSDCPN,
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
            ...olderTransition,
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
        id: "Place1",
        colorId: "Colour1",
        dynamicsEnabled: true,
        dynamics: [
          { differentialEquationId: "Equation1" },
          { differentialEquationId: "Pairwise" },
        ],
      });
      expect(result.sdcpn.places[0]).not.toHaveProperty(
        "differentialEquationId",
      );
      expect(result.sdcpn.differentialEquations).toMatchObject([
        { id: "Equation1", colorId: "Colour1", arity: 1 },
        { id: "Pairwise", colorId: "Colour1", arity: 2 },
      ]);
      expect(result.sdcpn.transitions[0]?.inputArcs[0]).toEqual({
        placeId: "Place1",
        weight: 3,
        type: "read",
      });
      expect(result.sdcpn.transitions[0]?.outputArcs[0]).toEqual({
        placeId: "Place1",
        weight: 3,
      });
    });

    it("migrates a legacy equation reference in a file that already has readable ids", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        places: [
          {
            ...minimalPlace,
            colorId: "Customer",
            dynamicsEnabled: true,
            differentialEquationId: "Wait",
          },
        ],
        types: [{ id: "Customer", elements: [] }],
        differentialEquations: [{ id: "Wait", colorId: "Customer", code: "" }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places[0]).toMatchObject({
        id: "Queue",
        colorId: "Customer",
        dynamics: [{ differentialEquationId: "Wait" }],
      });
      expect(result.sdcpn.places[0]).not.toHaveProperty(
        "differentialEquationId",
      );
      expect(result.idMigration).toBeNull();
    });

    it("rejects an equation that couples more tokens than the bound", () => {
      const withArity = (arity: number) =>
        parseSDCPNFile({
          version: 1,
          meta: { generator: "Petrinaut" },
          ...minimalSDCPN,
          types: [{ id: "Customer", elements: [] }],
          differentialEquations: [
            { id: "Wait", colorId: "Customer", code: "", arity },
          ],
        });
      expect(withArity(MAX_DIFFERENTIAL_EQUATION_ARITY).ok).toBe(true);
      const result = withArity(MAX_DIFFERENTIAL_EQUATION_ARITY + 1);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("arity");
    });

    it("rejects a token attribute that has neither an id nor a name", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        types: [{ id: "Customer", elements: [{ type: "real" }] }],
      });

      expect(result).toEqual({
        ok: false,
        error:
          "Invalid SDCPN file: types.0.elements.0.id: A token attribute needs an id",
      });
    });

    it("rejects a scenario parameter that has neither an id nor an identifier", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        scenarios: [
          {
            id: "BusyDay",
            scenarioParameters: [{ type: "integer", default: 20 }],
          },
        ],
      });

      expect(result).toEqual({
        ok: false,
        error:
          "Invalid SDCPN file: scenarios.0.scenarioParameters.0.id: A scenario parameter needs an id",
      });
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

  describe("entity ids", () => {
    it("keeps the ids of a current file as written, with no id migration", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...clinic,
      });

      expect(result).toEqual({
        ok: true,
        sdcpn: clinic,
        hadMissingPositions: false,
        idMigration: null,
      });
    });

    it("keeps an id that is not in the case of its kind as written, and every reference to it", () => {
      // Nothing converts an id: the checks of the net report these.
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        title: "Hand-written",
        places: [{ id: "waiting room" }, { id: waitingRoomId }],
        transitions: [
          {
            id: "serve-1",
            inputArcs: [{ placeId: "waiting room" }],
            outputArcs: [{ placeId: waitingRoomId }],
          },
        ],
        scenarios: [
          {
            id: "Busy Day",
            initialState: {
              type: "per_place",
              content: { "waiting room": "3" },
            },
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.idMigration).toBeNull();
      expect(result.sdcpn.places.map(({ id }) => id)).toEqual([
        "waiting room",
        waitingRoomId,
      ]);
      expect(result.sdcpn.transitions[0]).toMatchObject({
        id: "serve-1",
        inputArcs: [{ placeId: "waiting room" }],
        outputArcs: [{ placeId: waitingRoomId }],
      });
      expect(result.sdcpn.scenarios?.[0]).toMatchObject({
        id: "Busy Day",
        initialState: { type: "per_place", content: { "waiting room": "3" } },
      });
    });

    it("gives the entities of a file saved before ids were readable the names they had as ids", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...olderClinic,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      // Arcs, references and code follow the ids.
      expect(result.sdcpn).toEqual(clinic);
      expect(result.hadMissingPositions).toBe(false);
    });

    it("reports what it did to the ids of a file saved before they were readable", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...olderClinic,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { idMigration } = result;
      expect(idMigration).not.toBeNull();
      expect(idMigration!.ids).toHaveLength(10);
      expect(idMigration!.ids).toContainEqual({
        kind: "place",
        componentId: null,
        from: waitingRoomId,
        to: "WaitingRoom",
        formerName: "Waiting room",
      });
      // An id that was no UUID is listed as the Petrinaut id a host knew it by.
      expect(idMigration!.ids).toContainEqual({
        kind: "transition",
        componentId: null,
        from: toPetrinautId("t1"),
        to: "TreatPatient",
        formerName: "Treat patient",
      });
      expect(idMigration!.ids).toContainEqual({
        kind: "typeElement",
        componentId: null,
        ownerId: "Patient",
        from: toPetrinautId("e1"),
        to: "pain_level",
        formerName: "painLevel",
      });
      expect(idMigration!.ids).toContainEqual({
        kind: "parameter",
        componentId: null,
        from: toPetrinautId("x1"),
        to: "treatment_rate",
        formerName: "treatment_rate",
      });
      expect(idMigration!.ids).toContainEqual({
        kind: "metric",
        componentId: null,
        from: toPetrinautId("m1"),
        to: "PatientsWaiting",
        formerName: "Patients waiting",
      });
      expect(idMigration!.ids).toContainEqual({
        kind: "scenarioParameter",
        componentId: null,
        ownerId: "BusyDay",
        from: "arrivals",
        to: "arrivals",
      });
      expect(
        idMigration!.adjusted.map((entry) => [
          entry.kind,
          entry.formerName,
          entry.to,
        ]),
      ).toEqual([
        ["typeElement", "painLevel", "pain_level"],
        ["place", "Waiting room", "WaitingRoom"],
        ["transition", "Treat patient", "TreatPatient"],
        ["differentialEquation", "Pain relief", "PainRelief"],
        ["metric", "Patients waiting", "PatientsWaiting"],
        ["scenario", "Busy day", "BusyDay"],
      ]);
      expect(idMigration!.unrewritten).toEqual([]);
    });

    it("leaves a file it has brought to readable ids as it is when it reads it again", () => {
      const first = parseSDCPNFile({ version: 1, ...olderClinic });
      expect(first.ok).toBe(true);
      if (!first.ok) return;

      const second = parseSDCPNFile({ version: 1, ...first.sdcpn });

      expect(second).toEqual({
        ok: true,
        sdcpn: first.sdcpn,
        hadMissingPositions: false,
        idMigration: null,
      });
    });

    it("numbers a name two entities of an older file share", () => {
      const result = parseSDCPNFile({
        version: 1,
        title: "Test Net",
        places: [
          { id: "p1", name: "Queue" },
          { id: "p2", name: "Queue" },
        ],
        transitions: [
          {
            id: "t1",
            name: "Queue",
            inputArcs: [{ placeId: "p2" }],
            outputArcs: [{ placeId: "p1" }],
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places.map(({ id }) => id)).toEqual([
        "Queue",
        "Queue2",
      ]);
      expect(result.sdcpn.transitions[0]).toMatchObject({
        id: "Queue3",
        inputArcs: [{ placeId: "Queue2" }],
        outputArcs: [{ placeId: "Queue" }],
      });
      expect(
        result.idMigration!.adjusted.map((entry) => [entry.kind, entry.to]),
      ).toEqual([
        ["place", "Queue2"],
        ["transition", "Queue3"],
      ]);
    });

    it("lists the code of an older file it could not rewrite", () => {
      const result = parseSDCPNFile({
        version: 1,
        ...olderSDCPN,
        transitions: [
          {
            ...olderTransition,
            // The string never ends, so the code cannot be read to its end.
            lambdaCode: 'return input["Place 1',
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.transitions[0]?.lambdaCode).toBe(
        'return input["Place 1',
      );
      expect(result.idMigration!.unrewritten).toEqual([
        {
          itemId: "Transition1",
          part: "lambda",
          reason:
            "The code could not be read to its end, so it was left as it is.",
          renames: [{ from: "Place 1", to: "Place1" }],
        },
      ]);
    });

    it("saves an older file as a current one: loaded and saved again, the text is the same", () => {
      const older = parseSDCPNFile({
        version: 1,
        title: "Older",
        places: [
          {
            id: "p1",
            name: "Queue",
            colorId: "t1",
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
        types: [
          {
            id: "t1",
            name: "Customer",
            iconSlug: "circle",
            displayColor: "#808080",
            elements: [{ elementId: "e1", name: "waitTime", type: "real" }],
          },
        ],
        differentialEquations: [],
        parameters: [
          {
            id: "param1",
            name: "Arrival rate",
            variableName: "arrival_rate",
            type: "real",
            defaultValue: "1",
          },
        ],
        scenarios: [
          {
            id: "s1",
            name: "Busy day",
            scenarioParameters: [
              { type: "real", identifier: "people", default: 10 },
            ],
            parameterOverrides: { param1: "scenario.people / 5" },
            initialState: { type: "per_place", content: {} },
          },
        ],
      });
      expect(older.ok).toBe(true);
      if (!older.ok) return;

      const save = ({ title, ...petriNetDefinition }: typeof older.sdcpn) =>
        serializeSDCPN({ petriNetDefinition, title });
      const saved = save(older.sdcpn);
      const reloaded = parseSDCPNDocument(saved);
      expect(reloaded.ok).toBe(true);
      if (!reloaded.ok) return;

      expect(reloaded.idMigration).toBeNull();
      expect(save(reloaded.sdcpn)).toBe(saved);
    });

    it.each([
      ["over several lines", "\n"],
      ["on one line", " "],
    ])(
      "carries the id a token attribute takes into the visualizer of an older file, which is JSX %s",
      (_layout, separator) => {
        const visualizer = (attribute: string) =>
          [
            `const painLevel = tokens.length > 0 ? tokens[0].${attribute} : 0;`,
            "return (",
            "<Visualizer.Svg>",
            "<g>",
            "<circle r={painLevel} cx={parameters.treatment_rate} />",
            "</g>",
            "</Visualizer.Svg>",
            ");",
          ].join(separator);
        const [waitingRoom, treated] = olderClinic.places;

        const result = parseSDCPNFile({
          version: 1,
          ...olderClinic,
          places: [
            { ...waitingRoom, visualizerCode: visualizer("painLevel") },
            treated,
          ],
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        // The read of the attribute takes its id. The local of the same name
        // stays, in the expression of the element too: that is no record.
        expect(result.sdcpn.places[0]?.visualizerCode).toBe(
          visualizer("pain_level"),
        );
        expect(result.idMigration?.unrewritten).toEqual([]);
      },
    );

    it("gives a parameter of an older file its variable name as its id, and keeps or makes its name", () => {
      const result = parseSDCPNFile({
        version: 1,
        ...olderSDCPN,
        parameters: [
          {
            id: "x1",
            name: "Arrival rate",
            variableName: "arrival_rate",
            type: "real",
            defaultValue: "1",
          },
          {
            id: "x2",
            variableName: "service_rate",
            type: "real",
            defaultValue: "2",
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.parameters).toEqual([
        {
          id: "arrival_rate",
          name: "Arrival rate",
          type: "real",
          defaultValue: "1",
        },
        {
          id: "service_rate",
          name: "service_rate",
          type: "real",
          defaultValue: "2",
        },
      ]);
    });

    it("gives the components of an older file and what names them readable ids", () => {
      const result = parseSDCPNFile({
        version: 1,
        ...olderSDCPN,
        transitions: [
          {
            ...olderTransition,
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
      expect(result.sdcpn.components?.[0]).toMatchObject({
        id: "ReusableComponent",
        places: [{ id: "Port", isPort: true }],
      });
      expect(result.sdcpn.components?.[0]).not.toHaveProperty("name");
      expect(result.sdcpn.componentInstances).toEqual([
        {
          id: "ReusableInstance",
          component: { id: "ReusableComponent" },
          parameterValues: {},
          x: 500,
          y: 600,
        },
      ]);
      expect(result.sdcpn.transitions[0]?.outputArcs[0]).toEqual({
        endpoint: {
          kind: "componentPort",
          componentInstanceId: "ReusableInstance",
          portPlaceId: "Port",
        },
        weight: 1,
      });
      // An entity of a component is listed under the id the component has now.
      expect(result.idMigration!.ids).toContainEqual({
        kind: "place",
        componentId: "ReusableComponent",
        from: toPetrinautId("component-place-1"),
        to: "Port",
        formerName: "Port",
      });
      expect(result.idMigration!.ids).toContainEqual({
        kind: "component",
        componentId: null,
        from: toPetrinautId("component-1"),
        to: "ReusableComponent",
        formerName: "Reusable component",
      });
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
            id: "Customer",
            description: "A colour",
            iconSlug: "circle",
            displayColor: "#FF0000",
            elements: [],
          },
        ],
        componentInstances: [
          {
            id: "Stage1",
            description: "An instance",
            metadata: { origin: "imported" },
            component: { id: "Stage" },
            parameterValues: {},
            x: 0,
            y: 0,
          },
        ],
        components: [
          {
            id: "Stage",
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
        ...olderSDCPN,
        description: "A test net",
        metadata: { source: "flow-1" },
        places: [{ ...olderPlace, description: "A place" }],
        transitions: [{ ...olderTransition, metadata: { stepKind: "action" } }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.description).toBe("A test net");
      expect(result.sdcpn.metadata).toEqual({ source: "flow-1" });
      // An entity keeps them under the id it takes.
      expect(result.sdcpn.places[0]).toMatchObject({
        id: "Place1",
        description: "A place",
      });
      expect(result.sdcpn.transitions[0]).toMatchObject({
        id: "Transition1",
        metadata: { stepKind: "action" },
      });
    });
  });

  describe("legacy format (no version)", () => {
    it("parses a valid legacy file", () => {
      const result = parseSDCPNFile(olderSDCPN);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.title).toBe("Test Net");
      expect(result.sdcpn.places).toHaveLength(1);
    });

    it("gives the entities of a legacy file the names they had as ids", () => {
      const result = parseSDCPNFile(olderSDCPN);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places).toEqual([
        {
          id: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 100,
          y: 200,
        },
      ]);
      expect(result.sdcpn.transitions).toEqual([
        {
          id: "Transition1",
          inputArcs: [{ placeId: "Place1", weight: 1, type: "standard" }],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "true",
          transitionKernelCode: "",
          x: 300,
          y: 200,
        },
      ]);
      expect(result.idMigration?.ids).toEqual([
        {
          kind: "place",
          componentId: null,
          from: toPetrinautId("p1"),
          to: "Place1",
          formerName: "Place 1",
        },
        {
          kind: "transition",
          componentId: null,
          from: toPetrinautId("t1"),
          to: "Transition1",
          formerName: "Transition 1",
        },
      ]);
    });

    it("keeps the ids of a file without a version that already has readable ids", () => {
      const result = parseSDCPNFile(minimalSDCPN);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places[0]?.id).toBe("Queue");
      expect(result.sdcpn.transitions[0]).toMatchObject({
        id: "Serve",
        inputArcs: [{ placeId: "Queue" }],
      });
      expect(result.idMigration).toBeNull();
    });

    it("defaults optional arrays", () => {
      const result = parseSDCPNFile(olderSDCPN);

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
            id: "Stage1",
            component: { id: "Stage" },
            parameterValues: {},
            x: undefined,
            y: undefined,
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
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.hadMissingPositions).toBe(true);
      expect(result.sdcpn.componentInstances?.[0]?.x).toBe(0);
      expect(result.sdcpn.componentInstances?.[0]?.y).toBe(0);
    });

    it("reports and fills missing positions in a file saved before ids were readable", () => {
      const result = parseSDCPNFile({
        ...olderSDCPN,
        places: [{ ...olderPlace, x: undefined, y: undefined }],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.hadMissingPositions).toBe(true);
      expect(result.sdcpn.places[0]).toMatchObject({
        id: "Place1",
        x: 0,
        y: 0,
      });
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
            id: "Customer",
            elements: [{ id: "wait_time", type: "real" }],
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
            id: "Customer",
            elements: [{ id: "wait_time", type: "real" }],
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
    it("rejects an id colliding with Object.prototype members", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        places: [{ ...minimalPlace, id: "__proto__" }],
        transitions: [],
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain('place id "__proto__"');
    });

    it("gives an entity of an older file whose id collides with Object.prototype members the id its name makes", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...olderSDCPN,
        places: [{ ...olderPlace, id: "__proto__" }],
        transitions: [
          { ...olderTransition, inputArcs: [{ placeId: "__proto__" }] },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.places[0]?.id).toBe("Place1");
      expect(result.sdcpn.transitions[0]?.inputArcs[0]?.placeId).toBe("Place1");
      expect(result.idMigration?.ids).toContainEqual({
        kind: "place",
        componentId: null,
        from: toPetrinautId("__proto__"),
        to: "Place1",
        formerName: "Place 1",
      });
    });

    it("rejects token attribute ids colliding with Object.prototype members", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        types: [
          {
            id: "Customer",
            elements: [{ id: "constructor", type: "real" }],
          },
        ],
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain('token attribute id "constructor"');
    });

    it("rejects scenario parameter ids colliding with Object.prototype members", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        scenarios: [
          {
            id: "BusyDay",
            scenarioParameters: [
              { type: "integer", id: "constructor", default: 1 },
            ],
          },
        ],
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain('scenario parameter id "constructor"');
    });

    it("rejects parameter ids colliding with Object.prototype members", () => {
      const result = parseSDCPNFile({
        version: 1,
        meta: { generator: "Petrinaut" },
        ...minimalSDCPN,
        parameters: [
          {
            id: "constructor",
            name: "Constructor",
            type: "real",
            defaultValue: "1",
          },
        ],
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain('parameter id "constructor"');
    });

    it("rejects reserved ids in the legacy format too", () => {
      const result = parseSDCPNFile({
        ...minimalSDCPN,
        types: [
          {
            id: "Customer",
            elements: [{ id: "constructor", type: "real" }],
          },
        ],
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain('token attribute id "constructor"');
    });

    it.each([
      ["constructor", "constructor_2"],
      ["valueOf", "value_of"],
      ["toString", "to_string"],
      ["hasOwnProperty", "has_own_property"],
    ])(
      "gives a token attribute of an older file named %s the id %s",
      (name, id) => {
        const result = parseSDCPNFile({
          version: 1,
          meta: { generator: "Petrinaut" },
          ...olderSDCPN,
          types: [
            {
              id: "c1",
              name: "Colour 1",
              elements: [{ elementId: "e1", name, type: "real" }],
            },
          ],
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.sdcpn.types[0]?.elements).toEqual([{ id, type: "real" }]);
        expect(result.idMigration?.adjusted).toContainEqual({
          kind: "typeElement",
          componentId: null,
          ownerId: "Colour1",
          from: toPetrinautId("e1"),
          to: id,
          formerName: name,
        });
      },
    );

    it("gives a parameter and a scenario parameter of an older file named as an Object.prototype member another id", () => {
      const result = parseSDCPNFile({
        ...olderSDCPN,
        parameters: [
          {
            id: "x1",
            name: "Constructor",
            variableName: "constructor",
            type: "real",
            defaultValue: "1",
          },
        ],
        scenarios: [
          {
            id: "s1",
            name: "Busy day",
            scenarioParameters: [
              { type: "integer", identifier: "constructor", default: 1 },
            ],
            parameterOverrides: { x1: "scenario.constructor" },
          },
        ],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.sdcpn.parameters[0]).toMatchObject({
        id: "constructor_2",
        name: "Constructor",
      });
      expect(result.sdcpn.scenarios?.[0]).toMatchObject({
        id: "BusyDay",
        scenarioParameters: [
          { type: "integer", id: "constructor_2", default: 1 },
        ],
        parameterOverrides: { constructor_2: "scenario.constructor_2" },
      });
    });
  });
});
