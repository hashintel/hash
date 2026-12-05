import { describe, expect, it } from "vitest";

import { followRenamedIds } from "./follow-renamed-ids";

import type {
  AdHocScenarioState,
  Scenario,
  SDCPN,
} from "@hashintel/petrinaut-core";

const place = (id: string): SDCPN["places"][number] => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const parameter = (id: string): SDCPN["parameters"][number] => ({
  id,
  name: id,
  type: "real",
  defaultValue: "1",
});

const scenario = (id: string, ...parameterIds: string[]): Scenario => ({
  id,
  scenarioParameters: parameterIds.map((parameterId) => ({
    id: parameterId,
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

const tokenType = (
  id: string,
  ...attributeIds: string[]
): SDCPN["types"][number] => ({
  id,
  iconSlug: "circle",
  displayColor: "#000000",
  elements: attributeIds.map((attributeId) => ({
    id: attributeId,
    type: "real",
  })),
});

const value = (expression: string) => ({ expression, optimize: null });

const configuration = {
  parameterValues: {},
  initialMarking: {},
  selectedScenarioId: null,
  scenarioParameterValues: {},
  adHocScenario: null,
};

describe("followRenamedIds", () => {
  it("moves a marking to the new id of its place", () => {
    const followed = followRenamedIds(
      { ...configuration, initialMarking: { Queue: 3, Served: 1 } },
      net({ places: [place("Queue"), place("Served")] }),
      net({ places: [place("Line"), place("Served")] }),
    );

    expect(followed.initialMarking).toEqual({ Line: 3, Served: 1 });
  });

  it("moves a value to the new id of its parameter", () => {
    const followed = followRenamedIds(
      { ...configuration, parameterValues: { arrival_rate: "2" } },
      net({ parameters: [parameter("arrival_rate")] }),
      net({ parameters: [parameter("arrivals_per_hour")] }),
    );

    expect(followed.parameterValues).toEqual({ arrivals_per_hour: "2" });
  });

  it("names the selected scenario by its new id, with the values of its parameters", () => {
    const followed = followRenamedIds(
      {
        ...configuration,
        selectedScenarioId: "rush",
        scenarioParameterValues: { staff: "4" },
      },
      net({ scenarios: [scenario("quiet"), scenario("rush", "staff")] }),
      net({ scenarios: [scenario("quiet"), scenario("peak", "staff")] }),
    );

    expect(followed.selectedScenarioId).toBe("peak");
    expect(followed.scenarioParameterValues).toEqual({ staff: "4" });
  });

  it("moves a value to the new id of a parameter of the selected scenario", () => {
    const followed = followRenamedIds(
      {
        ...configuration,
        selectedScenarioId: "rush",
        scenarioParameterValues: { staff: "4", tables: "9" },
      },
      net({ scenarios: [scenario("rush", "staff", "tables")] }),
      net({ scenarios: [scenario("rush", "baristas", "tables")] }),
    );

    expect(followed.scenarioParameterValues).toEqual({
      baristas: "4",
      tables: "9",
    });
  });

  it("follows the scenario and one of its parameters renamed in one change", () => {
    const followed = followRenamedIds(
      {
        ...configuration,
        selectedScenarioId: "rush",
        scenarioParameterValues: { staff: "4" },
      },
      net({ scenarios: [scenario("rush", "staff")] }),
      net({ scenarios: [scenario("peak", "baristas")] }),
    );

    expect(followed.selectedScenarioId).toBe("peak");
    expect(followed.scenarioParameterValues).toEqual({ baristas: "4" });
  });

  it("leaves the values of the selected scenario when another scenario's parameter is renamed", () => {
    const selected = {
      ...configuration,
      selectedScenarioId: "rush",
      scenarioParameterValues: { staff: "4" },
    };

    expect(
      followRenamedIds(
        selected,
        net({
          scenarios: [scenario("rush", "staff"), scenario("quiet", "staff")],
        }),
        net({
          scenarios: [scenario("rush", "staff"), scenario("quiet", "crew")],
        }),
      ),
    ).toBe(selected);
  });

  it("gives the configuration itself when none of its ids changed", () => {
    const held = {
      ...configuration,
      initialMarking: { Queue: 3 },
      parameterValues: { arrival_rate: "2" },
    };

    // A place added, and a place renamed that the configuration says nothing of.
    expect(
      followRenamedIds(
        held,
        net({ places: [place("Queue"), place("Served")] }),
        net({ places: [place("Queue"), place("Done"), place("Lost")] }),
      ),
    ).toBe(held);
    expect(
      followRenamedIds(
        held,
        net({ places: [place("Queue"), place("Served")] }),
        net({ places: [place("Queue"), place("Done")] }),
      ),
    ).toBe(held);
  });

  it("does not hand a renamed entity a value left under the id it takes", () => {
    const followed = followRenamedIds(
      {
        ...configuration,
        parameterValues: { service_rate: "9", arrival_rate: "2" },
      },
      net({ parameters: [parameter("begin_rate"), parameter("arrival_rate")] }),
      net({
        parameters: [parameter("service_rate"), parameter("arrival_rate")],
      }),
    );

    expect(followed.parameterValues).toEqual({ arrival_rate: "2" });
  });

  it("leaves the marking of a place inside a component instance, which a run reads by the instance's path", () => {
    // The root net and the component each have a place `Pool`.
    const held = {
      ...configuration,
      initialMarking: { Pool: 1, "Stage1::Pool": 2 },
    };
    const withComponentPlace = (id: string) =>
      net({
        places: [place("Pool")],
        components: [{ ...net({ places: [place(id)] }), id: "Stage" }],
      });

    expect(
      followRenamedIds(
        held,
        withComponentPlace("Pool"),
        withComponentPlace("Tank"),
      ),
    ).toBe(held);
  });

  describe("an inline definition", () => {
    const customers: AdHocScenarioState = {
      variables: [],
      netParameters: [{ parameterId: "arrival_rate", ...value("2") }],
      places: {
        Queue: {
          kind: "coloured",
          variables: [],
          rows: [],
          sharedColumns: { patience: value("parameters.arrival_rate * 3") },
        },
        Served: { kind: "uncoloured", count: value("4") },
      },
    };
    const held = { ...configuration, adHocScenario: customers };
    const queueing = (parts: Partial<SDCPN> = {}) =>
      net({
        places: [{ ...place("Queue"), colorId: "Customer" }, place("Served")],
        types: [tokenType("Customer", "patience")],
        parameters: [parameter("arrival_rate"), parameter("service_rate")],
        ...parts,
      });

    it("names a place by its new id", () => {
      const followed = followRenamedIds(
        held,
        queueing(),
        queueing({
          places: [{ ...place("Line"), colorId: "Customer" }, place("Served")],
        }),
      );

      expect(followed.adHocScenario.places).toEqual({
        Line: customers.places.Queue,
        Served: customers.places.Served,
      });
    });

    it("names a parameter by its new id, in what it overrides and in what it computes", () => {
      const followed = followRenamedIds(
        held,
        queueing(),
        queueing({
          parameters: [parameter("arrivals"), parameter("service_rate")],
        }),
      );

      expect(followed.adHocScenario.netParameters).toEqual([
        { parameterId: "arrivals", ...value("2") },
      ]);
      expect(followed.adHocScenario.places.Queue).toMatchObject({
        sharedColumns: { patience: value("parameters.arrivals * 3") },
      });
    });

    it("names a token attribute by its new id", () => {
      const followed = followRenamedIds(
        held,
        queueing(),
        queueing({ types: [tokenType("Customer", "tolerance")] }),
      );

      expect(followed.adHocScenario.places.Queue).toMatchObject({
        sharedColumns: { tolerance: value("parameters.arrival_rate * 3") },
      });
    });

    it("is the definition itself when it names nothing that was renamed", () => {
      expect(
        followRenamedIds(
          held,
          queueing(),
          queueing({
            parameters: [parameter("arrival_rate"), parameter("servers")],
          }),
        ),
      ).toBe(held);
    });
  });
});
