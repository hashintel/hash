import { describe, expect, it } from "vitest";

import { toPetrinautId } from "../../document/petrinaut-id";
import { isEntityId } from "../../validation/entity-id";
import { migrateLegacyEntityIds } from "./migrate-legacy-entity-ids";

const placeId = "51b95f6b-8a6e-52c1-9d29-59dc32625f53";
const rawId = "0a1f6f0e-3a55-4c0f-8a66-0d3f6c0d1a01";
const typeId = "7f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f";
const parameterId = "a9c04113-0a66-54eb-9e05-d6b4b7bddbdf";
const transitionId = "fa838faf-d99b-51ac-8afa-377eefb53805";
const equationId = "c0ffee00-1111-4222-8333-444455556666";

/** A document as a build before readable ids saved it. */
const legacyDocument = () => ({
  places: [
    {
      id: placeId,
      name: "Susceptible",
      colorId: typeId,
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: equationId }],
      x: 0,
      y: 0,
    },
    {
      id: rawId,
      name: "Raw material",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: transitionId,
      name: "Start Production",
      inputArcs: [
        { placeId, weight: 1, type: "standard" as const },
        { placeId: rawId, weight: 2, type: "standard" as const },
      ],
      outputArcs: [{ placeId: rawId, weight: 1 }],
      lambdaType: "stochastic" as const,
      lambdaCode:
        'export default Lambda((input, parameters) => input.Susceptible.length * input["Raw material"].length * parameters.infection_rate)',
      transitionKernelCode:
        'export default TransitionKernel((input) => ({ "Raw material": [{ machineDamage: input.Susceptible[0].machineDamage }] }))',
      x: 0,
      y: 0,
    },
  ],
  types: [
    {
      id: typeId,
      name: "machine state",
      iconSlug: "circle",
      displayColor: "#808080",
      elements: [
        { elementId: "e1", name: "machineDamage", type: "real" as const },
        { elementId: "e2", name: "age", type: "real" as const },
      ],
    },
  ],
  differentialEquations: [
    {
      id: equationId,
      name: "Wear",
      colorId: typeId,
      arity: 1,
      code: "export default Dynamics((token, parameters) => ({ machineDamage: parameters.infection_rate, age: 1 }))",
    },
  ],
  parameters: [
    {
      id: parameterId,
      name: "Infection Rate",
      variableName: "infection_rate",
      type: "real" as const,
      defaultValue: "1.5",
    },
  ],
  metrics: [
    {
      id: "metric__infected_fraction",
      name: "Infected Fraction",
      code: "export default Metric((state) => state.places.Susceptible.count)",
    },
  ],
  scenarios: [
    {
      id: "scenario__seasonal_flu",
      name: "Seasonal Flu",
      scenarioParameters: [
        { type: "real" as const, identifier: "population", default: 100 },
      ],
      parameterOverrides: { [parameterId]: "scenario.population / 50" },
      initialState: {
        type: "per_place" as const,
        content: { [rawId]: "scenario.population" },
      },
    },
  ],
});

describe("migrateLegacyEntityIds", () => {
  it("returns a document with readable ids as it is", () => {
    const current = {
      places: [{ id: "Queue", colorId: null, dynamicsEnabled: false }],
      transitions: [{ id: "Serve", inputArcs: [], outputArcs: [] }],
      parameters: [{ id: "rate", name: "Rate" }],
      types: [{ id: "Customer", elements: [{ id: "wait_time" }] }],
      scenarios: [{ id: "busy", scenarioParameters: [{ id: "people" }] }],
    };
    const { document, migration } = migrateLegacyEntityIds(current);
    expect(document).toBe(current);
    expect(migration).toBeNull();
  });

  it("gives each entity the name it had as its id, in the case of its kind", () => {
    const { document } = migrateLegacyEntityIds(legacyDocument());

    expect(document.places.map((place) => place.id)).toEqual([
      "Susceptible",
      "RawMaterial",
    ]);
    expect(document.transitions[0]!.id).toBe("StartProduction");
    expect(document.types[0]!.id).toBe("MachineState");
    expect(document.differentialEquations[0]!.id).toBe("Wear");
    expect(document.metrics[0]!.id).toBe("infected_fraction");
    expect(document.scenarios[0]!.id).toBe("seasonal_flu");
    // No entity keeps the keys of the older shape.
    expect(document.places[0]).not.toHaveProperty("name");
    expect(document.transitions[0]).not.toHaveProperty("name");
    expect(document.types[0]).not.toHaveProperty("name");
    expect(document.metrics[0]).not.toHaveProperty("name");
    expect(document.scenarios[0]).not.toHaveProperty("name");
  });

  it("gives a parameter its variable name as its id, and keeps its name", () => {
    const { document } = migrateLegacyEntityIds(legacyDocument());
    expect(document.parameters[0]).toEqual({
      id: "infection_rate",
      name: "Infection Rate",
      type: "real",
      defaultValue: "1.5",
    });
  });

  it("gives a token attribute and a scenario parameter the id code read them by", () => {
    const { document } = migrateLegacyEntityIds(legacyDocument());
    expect(document.types[0]!.elements).toEqual([
      { id: "machine_damage", type: "real" },
      { id: "age", type: "real" },
    ]);
    expect(document.scenarios[0]!.scenarioParameters).toEqual([
      { type: "real", id: "population", default: 100 },
    ]);
  });

  it("carries the new ids into arcs and the other references", () => {
    const { document } = migrateLegacyEntityIds(legacyDocument());
    const [transition] = document.transitions;
    expect(transition!.inputArcs.map((arc) => arc.placeId)).toEqual([
      "Susceptible",
      "RawMaterial",
    ]);
    expect(transition!.outputArcs[0]!.placeId).toBe("RawMaterial");
    expect(document.places[0]!.colorId).toBe("MachineState");
    expect(document.places[0]!.dynamics).toEqual([
      { differentialEquationId: "Wear" },
    ]);
    expect(document.differentialEquations[0]!.colorId).toBe("MachineState");
    const [scenario] = document.scenarios;
    expect(scenario!.parameterOverrides).toEqual({
      infection_rate: "scenario.population / 50",
    });
    expect(scenario!.initialState.content).toEqual({
      RawMaterial: "scenario.population",
    });
  });

  it("rewrites the code that read an entity by a name that changed", () => {
    const { document, migration } = migrateLegacyEntityIds(legacyDocument());
    const [transition] = document.transitions;
    expect(transition!.lambdaCode).toBe(
      "export default Lambda((input, parameters) => input.Susceptible.length * input.RawMaterial.length * parameters.infection_rate)",
    );
    expect(transition!.transitionKernelCode).toBe(
      "export default TransitionKernel((input) => ({ RawMaterial: [{ machine_damage: input.Susceptible[0].machine_damage }] }))",
    );
    expect(document.differentialEquations[0]!.code).toBe(
      "export default Dynamics((token, parameters) => ({ machine_damage: parameters.infection_rate, age: 1 }))",
    );
    expect(migration!.unrewritten).toEqual([]);
  });

  it("carries the new ids into the expressions of metrics and constraints", () => {
    const { document, migration } = migrateLegacyEntityIds({
      ...legacyDocument(),
      metrics: [
        {
          id: "0f0e0d0c-1111-4222-8333-000000000001",
          name: "Stock",
          code: '// expression: "Raw material".count * infection_rate\nreturn 0;',
        },
        {
          id: "0f0e0d0c-1111-4222-8333-000000000002",
          name: "Worn share",
          code: "// expression: SUM(Susceptible, .machineDamage) / Stock\nreturn 0;",
        },
        {
          id: "0f0e0d0c-1111-4222-8333-000000000003",
          name: "By hand",
          code: 'return metrics["Worn share"] + metrics.Stock;',
        },
      ],
      constraints: [
        {
          id: "0f0e0d0c-1111-4222-8333-000000000004",
          name: "Enough stock",
          expression: '"Raw material".count >= 1 AND "Worn share" < 0.5',
        },
      ],
    });

    expect(document.metrics.map(({ id }) => id)).toEqual([
      "stock",
      "worn_share",
      "by_hand",
    ]);
    // The text takes the ids, and the body is lowered from the text again.
    expect(document.metrics[0]!.code).toBe(
      '// expression: RawMaterial.count * infection_rate\nreturn (state.places["RawMaterial"].count * parameters.infection_rate);',
    );
    expect(document.metrics[1]!.code.split("\n")[0]).toBe(
      "// expression: SUM(Susceptible, .machine_damage) / stock",
    );
    expect(document.metrics[2]!.code).toBe(
      "return metrics.worn_share + metrics.stock;",
    );
    expect(document.constraints).toEqual([
      {
        id: "enough_stock",
        expression: "RawMaterial.count >= 1 AND worn_share < 0.5",
      },
    ]);
    expect(migration!.unrewritten).toEqual([]);
    expect(migration!.ids).toContainEqual({
      kind: "constraint",
      componentId: null,
      from: "0f0e0d0c-1111-4222-8333-000000000004",
      to: "enough_stock",
      formerName: "Enough stock",
    });
  });

  it("lists the id each entity had and has, and those that are not the name as written", () => {
    const { migration } = migrateLegacyEntityIds(legacyDocument());

    expect(migration!.ids).toContainEqual({
      kind: "place",
      componentId: null,
      from: rawId,
      to: "RawMaterial",
      formerName: "Raw material",
    });
    // An id that was no UUID is listed as the Petrinaut id a host knew it by.
    expect(migration!.ids).toContainEqual({
      kind: "metric",
      componentId: null,
      from: toPetrinautId("metric__infected_fraction"),
      to: "infected_fraction",
      formerName: "Infected Fraction",
    });
    expect(migration!.ids).toContainEqual({
      kind: "typeElement",
      componentId: null,
      ownerId: "MachineState",
      from: toPetrinautId("e1"),
      to: "machine_damage",
      formerName: "machineDamage",
    });
    expect(migration!.ids).toContainEqual({
      kind: "parameter",
      componentId: null,
      from: parameterId,
      to: "infection_rate",
      formerName: "infection_rate",
    });

    expect(
      migration!.adjusted.map((entry) => [entry.formerName, entry.to]),
    ).toEqual([
      ["machineDamage", "machine_damage"],
      ["Raw material", "RawMaterial"],
      ["Start Production", "StartProduction"],
      ["machine state", "MachineState"],
      ["Infected Fraction", "infected_fraction"],
      ["Seasonal Flu", "seasonal_flu"],
    ]);
  });

  it("gives every entity an id of its kind", () => {
    const { migration } = migrateLegacyEntityIds(legacyDocument());
    for (const entry of migration!.ids) {
      expect(isEntityId(entry.kind, entry.to), entry.to).toBe(true);
    }
  });

  it("leaves a migrated document as it is", () => {
    const { document } = migrateLegacyEntityIds(legacyDocument());
    const again = migrateLegacyEntityIds(document);
    expect(again.document).toBe(document);
    expect(again.migration).toBeNull();
  });

  it("makes the id of an entity without a name from the id it was stored under", () => {
    const { document, migration } = migrateLegacyEntityIds({
      places: [
        { id: "waiting room", colorId: null, dynamicsEnabled: false },
        { id: "place-1", colorId: null, dynamicsEnabled: false },
        // A UUID reads as nothing: the place takes the id of a new one.
        { id: placeId, colorId: null, dynamicsEnabled: false },
      ],
      transitions: [
        {
          id: "t1",
          name: "Serve",
          inputArcs: [{ placeId: "waiting room", weight: 1, type: "standard" }],
          outputArcs: [{ placeId, weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
        },
      ],
      types: [],
      differentialEquations: [],
      parameters: [],
    });

    expect(document.places.map((place) => place.id)).toEqual([
      "WaitingRoom",
      "Place1",
      "Place2",
    ]);
    expect(document.transitions[0]!.inputArcs[0]!.placeId).toBe("WaitingRoom");
    expect(document.transitions[0]!.outputArcs[0]!.placeId).toBe("Place2");
    expect(
      migration!.ids
        .filter((entry) => entry.kind === "place")
        .map((entry) => entry.to),
    ).toEqual(["WaitingRoom", "Place1", "Place2"]);
  });

  it("numbers a name two entities of a net share, what code reads first", () => {
    const { document, migration } = migrateLegacyEntityIds({
      places: [
        { id: "p1", name: "Queue" },
        { id: "p2", name: "Queue" },
        { id: "p3", name: "raw material" },
      ],
      transitions: [
        { id: "t1", name: "Queue", inputArcs: [], outputArcs: [] },
        { id: "t2", name: "RawMaterial", inputArcs: [], outputArcs: [] },
        { id: "t3", name: "", inputArcs: [], outputArcs: [] },
      ],
      parameters: [{ id: "x1", name: "Queue", variableName: "queue" }],
    });

    // The first place keeps the name, so code that reads `input.Queue` still
    // reads the place it read.
    expect(document.places.map((place) => place.id)).toEqual([
      "Queue",
      "Queue2",
      "RawMaterial",
    ]);
    // A place takes a name before a transition does, and a transition
    // without a name starts from the word of its kind.
    expect(document.transitions.map((transition) => transition.id)).toEqual([
      "Queue3",
      "RawMaterial2",
      "Transition1",
    ]);
    // A parameter and a place do not collide by their letters alone.
    expect(document.parameters[0]!.id).toBe("queue");
    expect(migration!.adjusted.map((entry) => [entry.kind, entry.to])).toEqual([
      ["place", "Queue2"],
      ["place", "RawMaterial"],
      ["transition", "Queue3"],
      ["transition", "RawMaterial2"],
      ["transition", "Transition1"],
    ]);
  });

  it("follows a component, its instances and the ports code reads", () => {
    const { document } = migrateLegacyEntityIds({
      places: [{ id: "root-buffer", name: "Buffer" }],
      transitions: [
        {
          id: "t1",
          name: "Hand over",
          inputArcs: [
            {
              endpoint: {
                kind: "componentPort" as const,
                componentInstanceId: "instance-1",
                portPlaceId: "stage-out",
              },
            },
          ],
          outputArcs: [{ placeId: "root-buffer" }],
          lambdaCode:
            'export default Lambda((input) => input["Stage 1::Done"].length > 0)',
        },
      ],
      componentInstances: [
        {
          id: "instance-1",
          name: "Stage 1",
          component: { id: "component-stage" },
          parameterValues: { "stage-speed": "2" },
        },
      ],
      fusions: [
        {
          id: "fusion-1",
          members: [
            { kind: "place" as const, placeId: "root-buffer" },
            {
              kind: "componentPort" as const,
              componentInstanceId: "instance-1",
              portPlaceId: "stage-out",
            },
          ],
        },
      ],
      components: [
        {
          id: "component-stage",
          name: "packing stage",
          places: [{ id: "stage-out", name: "Done", isPort: true }],
          transitions: [],
          parameters: [
            { id: "stage-speed", name: "Speed", variableName: "speed" },
          ],
        },
      ],
    });

    expect(document.components![0]!.id).toBe("PackingStage");
    expect(document.components![0]!.places[0]!.id).toBe("Done");
    expect(document.componentInstances![0]).toEqual({
      id: "Stage1",
      component: { id: "PackingStage" },
      parameterValues: { speed: "2" },
    });
    expect(document.transitions[0]!.inputArcs[0]!.endpoint).toEqual({
      kind: "componentPort",
      componentInstanceId: "Stage1",
      portPlaceId: "Done",
    });
    expect(document.transitions[0]!.lambdaCode).toBe(
      'export default Lambda((input) => input["Stage1::Done"].length > 0)',
    );
    // A fusion that had no name starts from the word of its kind.
    expect(document.fusions![0]).toEqual({
      id: "Fusion1",
      members: [
        { kind: "place", placeId: "Buffer" },
        {
          kind: "componentPort",
          componentInstanceId: "Stage1",
          portPlaceId: "Done",
        },
      ],
    });
  });

  it("lists code it could not read, with the names the code holds", () => {
    const { document, migration } = migrateLegacyEntityIds({
      places: [{ id: "p1", name: "Raw material" }],
      transitions: [
        {
          id: "t1",
          name: "Consume",
          inputArcs: [{ placeId: "p1" }],
          outputArcs: [],
          // The string never ends, so the code cannot be read to its end.
          lambdaCode: 'export default Lambda((input) => input["Raw material',
          transitionKernelCode: "export default TransitionKernel(() => ({}))",
        },
      ],
    });

    expect(document.transitions[0]!.lambdaCode).toBe(
      'export default Lambda((input) => input["Raw material',
    );
    expect(migration!.unrewritten).toEqual([
      {
        itemId: "Consume",
        part: "lambda",
        reason:
          "The code could not be read to its end, so it was left as it is.",
        renames: [{ from: "Raw material", to: "RawMaterial" }],
      },
    ]);
  });

  it("keys the shared columns of an ad-hoc place by the new attribute ids", () => {
    const { document } = migrateLegacyEntityIds({
      places: [{ id: "p1", name: "Machines", colorId: "type-1" }],
      transitions: [],
      types: [
        {
          id: "type-1",
          name: "Machine",
          elements: [{ elementId: "e1", name: "machineDamage" }],
        },
      ],
      parameters: [{ id: "x1", name: "Rate", variableName: "rate" }],
      scenarios: [
        {
          id: "s1",
          name: "Worn machines",
          scenarioParameters: [],
          initialState: {
            type: "adhoc" as const,
            content: {
              variables: [],
              netParameters: [
                { parameterId: "x1", expression: "2", optimize: null },
              ],
              places: {
                p1: {
                  kind: "coloured",
                  variables: [],
                  rows: [],
                  sharedColumns: {
                    machineDamage: { expression: "0.5", optimize: null },
                  },
                },
              },
            },
          },
        },
      ],
    });

    const [scenario] = document.scenarios;
    expect(scenario!.id).toBe("worn_machines");
    expect(scenario!.initialState.content).toEqual({
      variables: [],
      netParameters: [{ parameterId: "rate", expression: "2", optimize: null }],
      places: {
        Machines: {
          kind: "coloured",
          variables: [],
          rows: [],
          sharedColumns: {
            machine_damage: { expression: "0.5", optimize: null },
          },
        },
      },
    });
  });
});
