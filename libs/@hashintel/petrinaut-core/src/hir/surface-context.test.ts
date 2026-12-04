import { describe, expect, it } from "vitest";

import { DEFAULT_PETRINAUT_EXTENSIONS } from "../extensions/extensions";
import { createSDCPN } from "../lsp/language-service/create-sdcpn.test-helpers";
import { twoCustomerTypesNet } from "../lsp/language-service/per-net-token-types.test-helpers";
import { compileHirArtifacts, lowerAndCheck } from "./compile";
import {
  buildDynamicsContext,
  buildKernelContext,
  buildLambdaContext,
  buildMetricContext,
  buildVisualizerContext,
} from "./surface-context";

const priority = { name: "priority", type: "integer" };
const patience = { name: "patience", type: "real" };
const waitTime = { name: "wait_time", type: "real" };

/** The root net's `Customer`, as a place of the root net carries it. */
const rootCustomer = {
  colorId: "Customer",
  elements: [priority, patience],
};

/** `Desk`'s `Customer`, as a port of an instance of `Desk` carries it. */
const deskCustomer = {
  colorId: "Customer",
  colorComponent: { id: "Desk" },
  elements: [waitTime],
};

describe("a token type id that two nets define", () => {
  const sdcpn = twoCustomerTypesNet();
  const serve = sdcpn.transitions[0]!;
  const desk = sdcpn.components![0]!;
  const handle = desk.transitions[0]!;

  it("gives each input of a lambda the attributes of the type of its own net", () => {
    const context = buildLambdaContext(sdcpn, serve);

    expect(context.inputPlaces).toStrictEqual([
      { name: "Queue", ...rootCustomer, tokenCount: 1 },
      { name: "FrontDesk::Leaving", ...deskCustomer, tokenCount: 1 },
    ]);
    expect(context.inputSlots).toStrictEqual([
      { name: "Queue", ...rootCustomer, tokenCount: 1, slotStart: 0 },
      {
        name: "FrontDesk::Leaving",
        ...deskCustomer,
        tokenCount: 1,
        slotStart: 1,
      },
    ]);
    expect(context.inputCounts).toStrictEqual([
      { name: "Queue", arcIndex: 0 },
      { name: "FrontDesk::Leaving", arcIndex: 1 },
    ]);
  });

  it("gives each input and output of a kernel the attributes of the type of its own net", () => {
    const context = buildKernelContext(sdcpn, serve);

    expect(context.inputPlaces).toStrictEqual([
      { name: "Queue", ...rootCustomer, tokenCount: 1 },
      { name: "FrontDesk::Leaving", ...deskCustomer, tokenCount: 1 },
    ]);
    expect(context.outputPlaces).toStrictEqual([
      { name: "Served", ...rootCustomer, tokenCount: 1 },
      { name: "FrontDesk::Arriving", ...deskCustomer, tokenCount: 1 },
    ]);
    expect(context.outputSlots).toStrictEqual([
      { name: "Served", ...rootCustomer, tokenCount: 1, slotStart: 0 },
      {
        name: "FrontDesk::Arriving",
        ...deskCustomer,
        tokenCount: 1,
        slotStart: 1,
      },
    ]);
  });

  it("reads the places of a component in the component's own types", () => {
    const context = buildKernelContext(
      sdcpn,
      handle,
      DEFAULT_PETRINAUT_EXTENSIONS,
      desk,
    );

    // A place of the net the code belongs to names no component.
    expect(context.inputPlaces).toStrictEqual([
      {
        name: "Arriving",
        colorId: "Customer",
        elements: [waitTime],
        tokenCount: 1,
      },
    ]);
    expect(context.outputPlaces).toStrictEqual([
      {
        name: "Leaving",
        colorId: "Customer",
        elements: [waitTime],
        tokenCount: 1,
      },
    ]);
  });

  it("gives a differential equation the type of the net that holds it", () => {
    const impatience = sdcpn.differentialEquations[0]!;
    const waiting = desk.differentialEquations[0]!;

    expect(buildDynamicsContext(sdcpn, impatience)).toStrictEqual({
      surface: "dynamics",
      parameters: [],
      elements: [priority, patience],
      arity: 1,
    });
    expect(
      buildDynamicsContext(sdcpn, waiting, DEFAULT_PETRINAUT_EXTENSIONS, desk)
        ?.elements,
    ).toStrictEqual([waitTime]);
  });

  it("gives a visualizer the type of the net that holds its place", () => {
    expect(buildVisualizerContext(sdcpn, sdcpn.places[0]!).elements).toEqual([
      priority,
      patience,
    ]);
    expect(
      buildVisualizerContext(
        sdcpn,
        desk.places[0]!,
        DEFAULT_PETRINAUT_EXTENSIONS,
        desk,
      ).elements,
    ).toEqual([waitTime]);
  });

  it("gives a metric the root net's type for a place of the root net", () => {
    expect(buildMetricContext(sdcpn).places).toStrictEqual([
      { name: "Queue", elements: [priority, patience] },
      { name: "Served", elements: [priority, patience] },
    ]);
  });

  it("reads the root net's types for a scope that names none", () => {
    const { places, parameters, componentInstances } = sdcpn;
    const scope = { places, parameters, componentInstances };

    expect(
      buildLambdaContext(sdcpn, serve, DEFAULT_PETRINAUT_EXTENSIONS, scope)
        .inputPlaces,
    ).toStrictEqual(buildLambdaContext(sdcpn, serve).inputPlaces);
    expect(
      buildDynamicsContext(
        sdcpn,
        sdcpn.differentialEquations[0]!,
        DEFAULT_PETRINAUT_EXTENSIONS,
        scope,
      )?.elements,
    ).toStrictEqual([priority, patience]);
  });

  it("does not find a type of another net for a place whose net has none of that id", () => {
    const withoutRootType = { ...sdcpn, types: [] };

    expect(
      buildLambdaContext(withoutRootType, serve).inputPlaces,
    ).toStrictEqual([
      { name: "FrontDesk::Leaving", ...deskCustomer, tokenCount: 1 },
    ]);
    expect(
      buildDynamicsContext(withoutRootType, sdcpn.differentialEquations[0]!),
    ).toBeNull();
    expect(
      buildVisualizerContext(withoutRootType, sdcpn.places[0]!).elements,
    ).toBeNull();
  });

  it("reaches no port while the components extension is off", () => {
    const context = buildLambdaContext(sdcpn, serve, {
      ...DEFAULT_PETRINAUT_EXTENSIONS,
      components: false,
    });

    expect(context.inputPlaces).toStrictEqual([
      { name: "Queue", ...rootCustomer, tokenCount: 1 },
    ]);
    expect(context.inputCounts).toStrictEqual([{ name: "Queue", arcIndex: 0 }]);
  });

  it("delivers no tokens while the colours extension is off", () => {
    const context = buildKernelContext(sdcpn, serve, {
      ...DEFAULT_PETRINAUT_EXTENSIONS,
      colors: false,
    });

    expect(context.inputPlaces).toStrictEqual([]);
    expect(context.outputPlaces).toStrictEqual([]);
    expect(context.inputCounts).toStrictEqual([
      { name: "Queue", arcIndex: 0 },
      { name: "FrontDesk::Leaving", arcIndex: 1 },
    ]);
  });

  it("checks code against the attributes of each place's own type", () => {
    const context = buildLambdaContext(sdcpn, serve);

    expect(lowerAndCheck(serve.lambdaCode, "lambda", context).ok).toBe(true);
    expect(
      lowerAndCheck("return input.Queue[0].wait_time > 1;", "lambda", context)
        .ok,
    ).toBe(false);
    expect(
      lowerAndCheck(
        'return input["FrontDesk::Leaving"][0].priority > 0;',
        "lambda",
        context,
      ).ok,
    ).toBe(false);
  });

  it("compiles the code of every net against that net's types", () => {
    const { artifacts, failures } = compileHirArtifacts(sdcpn);

    // `Serve` and `Handle`, `Impatience` and `Waiting`: one artifact each.
    expect(failures).toEqual([]);
    expect(Object.keys(artifacts.lambdas)).toHaveLength(2);
    expect(Object.keys(artifacts.kernels)).toHaveLength(2);
    expect(Object.keys(artifacts.dynamics)).toHaveLength(2);
  });

  it("compiles an equation only when the type of its own net has a real attribute", () => {
    const tickets = {
      ...createSDCPN({
        types: [
          { id: "Ticket", elements: [{ id: "number", type: "integer" }] },
        ],
        differentialEquations: [
          { id: "RootDrift", colorId: "Ticket", code: "return { age: 1 };" },
        ],
      }),
      components: [
        {
          id: "Booth",
          types: [
            {
              id: "Ticket",
              iconSlug: "circle",
              displayColor: "#00FF00",
              elements: [{ id: "age", type: "real" as const }],
            },
          ],
          places: [],
          transitions: [],
          differentialEquations: [
            {
              id: "BoothDrift",
              colorId: "Ticket",
              code: "return { age: 1 };",
              arity: 1,
            },
          ],
          parameters: [],
        },
      ],
    };

    const { artifacts, failures } = compileHirArtifacts(tickets);

    // The root net's `Ticket` has nothing an equation can move, so
    // `RootDrift` is not compiled: `BoothDrift` alone is.
    expect(failures).toEqual([]);
    expect(artifacts.dynamics.RootDrift).toBeUndefined();
    expect(Object.keys(artifacts.dynamics)).toHaveLength(1);
  });
});

describe("a net without components", () => {
  it("names no component on what its places carry", () => {
    const sdcpn = createSDCPN({
      types: [
        { id: "Customer", elements: [{ id: "priority", type: "integer" }] },
      ],
      places: [
        { id: "Queue", colorId: "Customer" },
        { id: "Served", colorId: "Customer" },
      ],
      transitions: [
        {
          id: "Serve",
          inputArcs: [{ placeId: "Queue", weight: 2, type: "standard" }],
          outputArcs: [{ placeId: "Served", weight: 1 }],
        },
      ],
    });

    expect(buildKernelContext(sdcpn, sdcpn.transitions[0]!)).toStrictEqual({
      surface: "kernel",
      parameters: [],
      inputPlaces: [
        {
          name: "Queue",
          colorId: "Customer",
          elements: [priority],
          tokenCount: 2,
        },
      ],
      inputSlots: [
        {
          name: "Queue",
          colorId: "Customer",
          elements: [priority],
          tokenCount: 2,
          slotStart: 0,
        },
      ],
      inputCounts: [{ name: "Queue", arcIndex: 0 }],
      outputPlaces: [
        {
          name: "Served",
          colorId: "Customer",
          elements: [priority],
          tokenCount: 1,
        },
      ],
      outputSlots: [
        {
          name: "Served",
          colorId: "Customer",
          elements: [priority],
          tokenCount: 1,
          slotStart: 0,
        },
      ],
      stochasticity: true,
      // The root net reads the metrics of the document, and it has none.
      metricContext: {
        surface: "metric",
        parameters: [],
        places: [
          { name: "Queue", elements: [priority] },
          { name: "Served", elements: [priority] },
        ],
        metrics: [],
        expected: "real",
      },
    });
  });
});
