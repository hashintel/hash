import { expect, expectTypeOf, test } from "vitest";

import {
  netStructureOf,
  projectNetDefinition,
  type NetStructure,
} from "./net-readers";

import type { SDCPN } from "@hashintel/petrinaut-core";

const definition = {
  metadata: { host: "opaque" },
  places: [
    {
      id: "Queue",
      colorId: null,
      x: 10,
      y: 20,
      visualizerCode: "return <svg />",
      showAsInitialState: true,
    },
  ],
  transitions: [
    {
      id: "Serve",
      inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "stochastic",
      lambdaCode: "return 1;",
      transitionKernelCode: "",
      x: 30,
      y: 40,
    },
  ],
  types: [{ id: "Job", iconSlug: "box", displayColor: "#fff" }],
  differentialEquations: [{ id: "Cool", colorId: "Job", code: "x" }],
  parameters: [],
};

test("the structure drops presentational fields and keeps every core property and code", () => {
  expect(projectNetDefinition(definition, "structure")).toEqual({
    places: [{ id: "Queue", colorId: null }],
    transitions: [
      {
        id: "Serve",
        inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
        outputArcs: [],
        lambdaType: "stochastic",
        lambdaCode: "return 1;",
        transitionKernelCode: "",
      },
    ],
    types: [{ id: "Job" }],
    differentialEquations: [{ id: "Cool", colorId: "Job", code: "x" }],
    parameters: [],
  });
});

test("a net's structure is its structure-level projection", () => {
  const net = structuredClone(definition) as unknown as SDCPN;
  expect(netStructureOf(net)).toEqual(projectNetDefinition(net, "structure"));
  type StructurePlace = NetStructure["places"][number];
  expectTypeOf<StructurePlace>().toHaveProperty("colorId");
  expectTypeOf<StructurePlace>().not.toHaveProperty("x");
});

test("the outline also drops code bodies", () => {
  const outline = projectNetDefinition(definition, "outline");
  expect(JSON.stringify(outline)).not.toMatch(/lambdaCode|KernelCode|"code"/u);
  expect(outline).toMatchObject({
    transitions: [{ id: "Serve", lambdaType: "stochastic" }],
    differentialEquations: [{ id: "Cool", colorId: "Job" }],
  });
});

const sharedValue = (expression: string) => ({ expression, optimize: null });

const scenarioDefinition = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  scenarios: [
    {
      id: "ad_hoc",
      scenarioParameters: [],
      parameterOverrides: { service_rate: "scenario.rate * 2" },
      initialState: {
        type: "adhoc",
        content: {
          variables: [
            {
              name: "rate",
              type: "real",
              expression: "0.5",
              optimize: { min: "0", max: "1", scale: "linear" },
            },
          ],
          netParameters: [
            { parameterId: "service_rate", expression: "rate", optimize: null },
          ],
          places: {
            Queue: {
              kind: "coloured",
              variables: [],
              rows: [{ kind: "fixed", cells: [sharedValue("1")] }],
              sharedColumns: {
                x: sharedValue("10"),
                y: sharedValue("20"),
                metadata: sharedValue("30"),
                code: sharedValue("40"),
              },
              retainedSharedColumns: { rate_code: sharedValue("50") },
            },
          },
        },
      },
      futureField: { x: 1, code: "kept" },
    },
    {
      id: "code",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: { type: "code", content: "return { Queue: [] };" },
    },
  ],
};

test("user-named ad-hoc shared columns survive both views", () => {
  for (const level of ["outline", "structure"] as const) {
    expect(projectNetDefinition(scenarioDefinition, level)).toMatchObject({
      scenarios: [
        {
          initialState: {
            content: {
              places: {
                Queue: {
                  sharedColumns: {
                    x: { optimize: null },
                    y: { optimize: null },
                    metadata: { optimize: null },
                    code: { optimize: null },
                  },
                  retainedSharedColumns: { rate_code: { optimize: null } },
                },
              },
            },
          },
          futureField: { x: 1, code: "kept" },
        },
        { id: "code" },
      ],
    });
  }
  expect(projectNetDefinition(scenarioDefinition, "structure")).toEqual(
    scenarioDefinition,
  );
});

test("the outline drops scenario code and expressions but keeps the ad-hoc shape", () => {
  const outline = projectNetDefinition(scenarioDefinition, "outline");
  const serialized = JSON.stringify(outline);
  expect(serialized).not.toMatch(
    /return \{ Queue|scenario\.rate|"expression"/u,
  );
  expect(outline).toEqual({
    ...scenarioDefinition,
    scenarios: [
      {
        id: "ad_hoc",
        scenarioParameters: [],
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              { name: "rate", type: "real", optimize: { scale: "linear" } },
            ],
            netParameters: [{ parameterId: "service_rate", optimize: null }],
            places: {
              Queue: {
                kind: "coloured",
                variables: [],
                rows: [{ kind: "fixed", cells: [{ optimize: null }] }],
                sharedColumns: {
                  x: { optimize: null },
                  y: { optimize: null },
                  metadata: { optimize: null },
                  code: { optimize: null },
                },
                retainedSharedColumns: { rate_code: { optimize: null } },
              },
            },
          },
        },
        futureField: { x: 1, code: "kept" },
      },
      {
        id: "code",
        scenarioParameters: [],
        initialState: { type: "code" },
      },
    ],
  });
});

test("presentational and code fields are stripped from component items too", () => {
  const nested = projectNetDefinition(
    {
      ...definition,
      components: [
        {
          id: "Desk",
          iconSvg: "<svg><circle r='4'/></svg>",
          displayColor: "#3b82f6",
          ...definition,
        },
      ],
    },
    "outline",
  );
  expect(nested).toMatchObject({
    components: [
      {
        id: "Desk",
        places: [{ id: "Queue", colorId: null }],
        transitions: [{ id: "Serve", lambdaType: "stochastic" }],
      },
    ],
  });
  expect(JSON.stringify(nested)).not.toMatch(
    /"x"|"metadata"|lambdaCode|visualizerCode|iconSvg|displayColor/u,
  );
});
