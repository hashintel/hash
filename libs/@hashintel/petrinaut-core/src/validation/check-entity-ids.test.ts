import { describe, expect, it } from "vitest";

import { checkEntityIds, describeEntityIdProblems } from "./check-entity-ids";

import type { SDCPN } from "../types/sdcpn";

const net = (overrides: Partial<SDCPN> = {}): SDCPN => ({
  places: [
    { id: "Queue", colorId: "Customer", dynamicsEnabled: false, x: 0, y: 0 },
  ],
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
  types: [
    {
      id: "Customer",
      iconSlug: "circle",
      displayColor: "#808080",
      elements: [{ id: "wait_time", type: "real" }],
    },
  ],
  differentialEquations: [],
  parameters: [
    {
      id: "arrival_rate",
      name: "Arrival rate",
      type: "real",
      defaultValue: "1",
    },
  ],
  ...overrides,
});

describe("checkEntityIds", () => {
  it("finds nothing in a net whose ids are each of their kind and unique", () => {
    expect(checkEntityIds(net())).toEqual([]);
  });

  it("lets a place and a parameter differ by case alone", () => {
    const sdcpn = net();
    sdcpn.parameters.push({
      id: "queue",
      name: "Queue",
      type: "real",
      defaultValue: "1",
    });
    expect(checkEntityIds(sdcpn)).toEqual([]);
  });

  it("reports an id that is not an id of its kind", () => {
    const sdcpn = net();
    sdcpn.places[0]!.id = "queue";
    sdcpn.parameters[0]!.id = "ArrivalRate";
    expect(checkEntityIds(sdcpn)).toEqual([
      {
        kind: "entityId",
        reason: "invalid",
        entityKind: "place",
        componentId: null,
        id: "queue",
        severity: "error",
        message:
          "Place `queue` of the net: The ID of a place is written in PascalCase: a capital letter, then letters and digits, as in ServeCustomer or Stage1.",
      },
      {
        kind: "entityId",
        reason: "invalid",
        entityKind: "parameter",
        componentId: null,
        id: "ArrivalRate",
        severity: "error",
        message:
          "Parameter `ArrivalRate` of the net: The ID of a parameter is written in snake_case: a lowercase letter, then lowercase letters and digits with single underscores between words, as in arrival_rate.",
      },
    ]);
  });

  it("reports each entity of a net that shares its id, whatever its kind", () => {
    const sdcpn = net();
    sdcpn.transitions[0]!.id = "Queue";
    sdcpn.places.push({
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    const problems = checkEntityIds(sdcpn);
    expect(
      problems.map(({ entityKind, reason }) => [entityKind, reason]),
    ).toEqual([
      ["place", "duplicate"],
      ["place", "duplicate"],
      ["transition", "duplicate"],
    ]);
    expect(problems[0]!.message).toBe(
      "Place `Queue` shares its ID with another place and another transition of the net. Every ID is unique there.",
    );
    expect(problems[2]!.message).toBe(
      "Transition `Queue` shares its ID with 2 other places of the net. Every ID is unique there.",
    );
  });

  it("counts a constraint in the namespace of the root net", () => {
    const sdcpn = net({
      metrics: [{ id: "backlog", code: "" }],
      constraints: [
        { id: "backlog", expression: "" },
        { id: "Stays short", expression: "" },
      ],
    });
    expect(
      checkEntityIds(sdcpn).map(({ entityKind, id, reason, message }) => [
        entityKind,
        id,
        reason,
        message,
      ]),
    ).toEqual([
      [
        "metric",
        "backlog",
        "duplicate",
        "Metric `backlog` shares its ID with another constraint of the net. Every ID is unique there.",
      ],
      [
        "constraint",
        "backlog",
        "duplicate",
        "Constraint `backlog` shares its ID with another metric of the net. Every ID is unique there.",
      ],
      [
        "constraint",
        "Stays short",
        "invalid",
        expect.stringContaining("snake_case"),
      ],
    ]);
  });

  it("counts a metric and a scenario in the namespace of the root net", () => {
    const sdcpn = net({
      metrics: [{ id: "arrival_rate", code: "" }],
      scenarios: [
        {
          id: "busy_day",
          scenarioParameters: [
            // A scenario parameter may take an id the net has.
            { type: "real", id: "arrival_rate", default: 1 },
            { type: "real", id: "arrival_rate", default: 2 },
          ],
          parameterOverrides: {},
          initialState: { type: "per_place", content: {} },
        },
      ],
    });
    expect(
      checkEntityIds(sdcpn).map(({ entityKind, ownerId, reason }) => [
        entityKind,
        ownerId,
        reason,
      ]),
    ).toEqual([
      ["parameter", undefined, "duplicate"],
      ["metric", undefined, "duplicate"],
      ["scenarioParameter", "busy_day", "duplicate"],
      ["scenarioParameter", "busy_day", "duplicate"],
    ]);
  });

  it("keeps the attributes of a token type and each component apart", () => {
    const sdcpn = net({
      components: [
        {
          id: "Stage",
          // The id of a place of the root net: another namespace.
          places: [
            { id: "Queue", colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
          ],
          transitions: [],
          types: [
            {
              id: "Customer",
              iconSlug: "circle",
              displayColor: "#808080",
              elements: [
                { id: "wait_time", type: "real" },
                { id: "wait_time", type: "real" },
              ],
            },
          ],
          differentialEquations: [],
          parameters: [],
        },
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
    expect(
      checkEntityIds(sdcpn).map(
        ({ entityKind, componentId, ownerId, message }) => ({
          entityKind,
          componentId,
          ownerId,
          message,
        }),
      ),
    ).toEqual([
      {
        entityKind: "component",
        componentId: null,
        ownerId: undefined,
        message:
          "Component `Stage` shares its ID with another component of the document. Every ID is unique there.",
      },
      {
        entityKind: "component",
        componentId: null,
        ownerId: undefined,
        message:
          "Component `Stage` shares its ID with another component of the document. Every ID is unique there.",
      },
      {
        entityKind: "typeElement",
        componentId: "Stage",
        ownerId: "Customer",
        message:
          "Dimension `wait_time` shares its ID with another dimension of token type Customer of component Stage. Every ID is unique there.",
      },
      {
        entityKind: "typeElement",
        componentId: "Stage",
        ownerId: "Customer",
        message:
          "Dimension `wait_time` shares its ID with another dimension of token type Customer of component Stage. Every ID is unique there.",
      },
    ]);
  });

  it("names every problem in the error that refuses a run", () => {
    const sdcpn = net();
    sdcpn.transitions[0]!.id = "serve customer";
    expect(describeEntityIdProblems(checkEntityIds(sdcpn))).toBe(
      "The net cannot run until its IDs are fixed. Transition `serve customer` of the net: The ID of a transition is written in PascalCase: a capital letter, then letters and digits, as in ServeCustomer or Stage1.",
    );
  });
});
