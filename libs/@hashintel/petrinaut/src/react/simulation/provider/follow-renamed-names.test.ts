import { describe, expect, it } from "vitest";

import { followRenamedNames } from "./follow-renamed-names";

import type {
  AdHocScenarioState,
  Scenario,
  SDCPN,
} from "@hashintel/petrinaut-core";

const place = (id: string, name: string): SDCPN["places"][number] => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const parameter = (id: string, name: string): SDCPN["parameters"][number] => ({
  id,
  name,
  type: "real",
  defaultValue: "1",
});

/** A scenario with the given parameters, each as `[id, name]`. */
const scenario = (
  id: string,
  name: string,
  ...parameters: [id: string, name: string][]
): Scenario => ({
  id,
  name,
  scenarioParameters: parameters.map(([parameterId, parameterName]) => ({
    id: parameterId,
    name: parameterName,
    type: "real",
    default: 1,
  })),
  parameterOverrides: {},
  initialState: { type: "per_place", content: {} },
});

const net = (parts: Partial<SDCPN>): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...parts,
});

const value = (expression: string) => ({ expression, optimize: null });

const configuration = {
  parameterValues: {},
  scenarioParameterValues: {},
  adHocScenario: null,
};

describe("followRenamedNames", () => {
  it("moves a value to the new name of its parameter", () => {
    const followed = followRenamedNames(
      { ...configuration, parameterValues: { arrival_rate: "2" } },
      null,
      net({ parameters: [parameter("p-1", "arrival_rate")] }),
      net({ parameters: [parameter("p-1", "arrivals_per_hour")] }),
    );

    expect(followed.parameterValues).toEqual({ arrivals_per_hour: "2" });
  });

  it("moves a value to the new name of a parameter of the selected scenario", () => {
    const followed = followRenamedNames(
      {
        ...configuration,
        scenarioParameterValues: { staff: "4", tables: "9" },
      },
      "s-rush",
      net({
        scenarios: [
          scenario("s-rush", "Rush", ["sp-1", "staff"], ["sp-2", "tables"]),
        ],
      }),
      net({
        scenarios: [
          scenario("s-rush", "Rush", ["sp-1", "baristas"], ["sp-2", "tables"]),
        ],
      }),
    );

    expect(followed.scenarioParameterValues).toEqual({
      baristas: "4",
      tables: "9",
    });
  });

  it("leaves the values of the selected scenario when another scenario's parameter is renamed", () => {
    const selected = {
      ...configuration,
      scenarioParameterValues: { staff: "4" },
    };

    expect(
      followRenamedNames(
        selected,
        "s-rush",
        net({
          scenarios: [
            scenario("s-rush", "Rush", ["sp-1", "staff"]),
            scenario("s-quiet", "Quiet", ["sp-2", "staff"]),
          ],
        }),
        net({
          scenarios: [
            scenario("s-rush", "Rush", ["sp-1", "staff"]),
            scenario("s-quiet", "Quiet", ["sp-2", "crew"]),
          ],
        }),
      ),
    ).toBe(selected);
  });

  it("gives the configuration itself when none of its names changed", () => {
    const held = { ...configuration, parameterValues: { arrival_rate: "2" } };

    // A parameter added, a place renamed, and a parameter renamed that the
    // configuration says nothing of.
    expect(
      followRenamedNames(
        held,
        null,
        net({
          places: [place("pl-1", "Queue")],
          parameters: [
            parameter("p-1", "arrival_rate"),
            parameter("p-2", "servers"),
          ],
        }),
        net({
          places: [place("pl-1", "Line")],
          parameters: [
            parameter("p-1", "arrival_rate"),
            parameter("p-2", "desks"),
            parameter("p-3", "patience"),
          ],
        }),
      ),
    ).toBe(held);
  });

  it("does not hand a renamed parameter a value left under the name it takes", () => {
    const followed = followRenamedNames(
      {
        ...configuration,
        parameterValues: { service_rate: "9", arrival_rate: "2" },
      },
      null,
      net({
        parameters: [
          parameter("p-1", "begin_rate"),
          parameter("p-2", "arrival_rate"),
        ],
      }),
      net({
        parameters: [
          parameter("p-1", "service_rate"),
          parameter("p-2", "arrival_rate"),
        ],
      }),
    );

    expect(followed.parameterValues).toEqual({ arrival_rate: "2" });
  });

  it("keeps each value with its parameter when two parameters trade names", () => {
    const followed = followRenamedNames(
      { ...configuration, parameterValues: { fast: "9", slow: "2" } },
      null,
      net({ parameters: [parameter("p-1", "fast"), parameter("p-2", "slow")] }),
      net({ parameters: [parameter("p-1", "slow"), parameter("p-2", "fast")] }),
    );

    expect(followed.parameterValues).toEqual({ slow: "9", fast: "2" });
  });

  describe("an inline scenario", () => {
    const customers: AdHocScenarioState = {
      variables: [],
      netParameters: [{ parameterId: "p-1", ...value("2") }],
      places: {
        "pl-1": {
          kind: "coloured",
          variables: [],
          rows: [],
          sharedColumns: { patience: value("parameters.arrival_rate * 3") },
        },
        "pl-2": { kind: "uncoloured", count: value("4") },
      },
    };
    const held = { ...configuration, adHocScenario: customers };
    const queueing = (parts: Partial<SDCPN> = {}) =>
      net({
        places: [
          { ...place("pl-1", "Queue"), colorId: "t-1" },
          place("pl-2", "Served"),
        ],
        types: [
          {
            id: "t-1",
            name: "Customer",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [{ id: "a-1", name: "patience", type: "real" }],
          },
        ],
        parameters: [
          parameter("p-1", "arrival_rate"),
          parameter("p-2", "service_rate"),
        ],
        ...parts,
      });

    it("reads a parameter by its new name", () => {
      const followed = followRenamedNames(
        held,
        null,
        queueing(),
        queueing({
          parameters: [
            parameter("p-1", "arrivals"),
            parameter("p-2", "service_rate"),
          ],
        }),
      );

      expect(followed.adHocScenario.places["pl-1"]).toMatchObject({
        sharedColumns: { patience: value("parameters.arrivals * 3") },
      });
    });

    it("keys a shared column by the new name of its token attribute", () => {
      const followed = followRenamedNames(
        held,
        null,
        queueing(),
        queueing({
          types: [
            {
              id: "t-1",
              name: "Customer",
              iconSlug: "circle",
              displayColor: "#000000",
              elements: [{ id: "a-1", name: "tolerance", type: "real" }],
            },
          ],
        }),
      );

      expect(followed.adHocScenario.places["pl-1"]).toMatchObject({
        sharedColumns: { tolerance: value("parameters.arrival_rate * 3") },
      });
    });

    it("is the scenario itself when it reads nothing that was renamed", () => {
      expect(
        followRenamedNames(
          held,
          null,
          queueing(),
          queueing({
            parameters: [
              parameter("p-1", "arrival_rate"),
              parameter("p-2", "servers"),
            ],
          }),
        ),
      ).toBe(held);
    });
  });
});
