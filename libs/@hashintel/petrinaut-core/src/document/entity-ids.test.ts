import { describe, expect, it } from "vitest";

import { staleMetricCodes } from "../expression/expression";
import { readMetricExpression } from "../expression/metric-code";
import { expressionModelOfNet } from "../expression/net-model";
import {
  entityIdsInScope,
  entityRenameEffects,
  renameEntityId,
  takenEntityIds,
  type IdBearingDocument,
} from "./entity-ids";

import type { SDCPN } from "../types/sdcpn";

/** A queue served into a typed place, inside a root net that uses a component. */
const net: SDCPN = {
  places: [
    { id: "Queue", colorId: "Customer", dynamicsEnabled: false, x: 0, y: 0 },
    {
      id: "Served",
      colorId: "Customer",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "Ageing" }],
      visualizerCode: "return tokens.length * parameters.service_rate;",
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "Serve",
      inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
      outputArcs: [
        { placeId: "Served", weight: 1 },
        {
          endpoint: {
            kind: "componentPort",
            componentInstanceId: "Desk1",
            portPlaceId: "In",
          },
          weight: 1,
        },
      ],
      lambdaType: "stochastic",
      lambdaCode:
        "return input.Queue[0].wait > 2 ? parameters.service_rate : 0;",
      transitionKernelCode:
        'return { Served: [{ wait: input.Queue[0].wait }], "Desk1::In": [{}] };',
      x: 0,
      y: 0,
    },
  ],
  types: [
    {
      id: "Customer",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ id: "wait", type: "real" }],
    },
  ],
  differentialEquations: [
    {
      id: "Ageing",
      colorId: "Customer",
      code: "return { wait: 1 };",
      arity: 1,
    },
  ],
  parameters: [
    {
      id: "service_rate",
      name: "Service rate",
      type: "real",
      defaultValue: "1",
    },
  ],
  metrics: [
    {
      id: "backlog",
      code: "return state.places.Queue.count * parameters.service_rate;",
    },
  ],
  scenarios: [
    {
      id: "rush_hour",
      scenarioParameters: [{ id: "arrivals", type: "integer", default: 10 }],
      parameterOverrides: { service_rate: "scenario.arrivals / 5" },
      initialState: {
        type: "per_place",
        content: { Queue: "scenario.arrivals" },
      },
    },
  ],
  components: [
    {
      id: "Desk",
      places: [
        {
          id: "In",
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
      parameters: [
        { id: "speed", name: "Speed", type: "real", defaultValue: "1" },
      ],
    },
  ],
  componentInstances: [
    {
      id: "Desk1",
      component: { id: "Desk" },
      parameterValues: { speed: "2" },
      x: 0,
      y: 0,
    },
  ],
};

describe("renameEntityId", () => {
  it("renames a place in its arcs, the code that reads it and what is keyed by it", () => {
    const { sdcpn, effects } = renameEntityId(net, {
      kind: "place",
      componentId: null,
      from: "Queue",
      to: "Backlog",
    });
    expect(sdcpn.places[0]!.id).toBe("Backlog");
    const [serve] = sdcpn.transitions;
    expect(serve!.inputArcs[0]!.placeId).toBe("Backlog");
    expect(serve!.lambdaCode).toBe(
      "return input.Backlog[0].wait > 2 ? parameters.service_rate : 0;",
    );
    expect(serve!.transitionKernelCode).toBe(
      'return { Served: [{ wait: input.Backlog[0].wait }], "Desk1::In": [{}] };',
    );
    expect(sdcpn.metrics![0]!.code).toBe(
      "return state.places.Backlog.count * parameters.service_rate;",
    );
    expect(sdcpn.scenarios![0]!.initialState).toEqual({
      type: "per_place",
      content: { Backlog: "scenario.arrivals" },
    });
    expect(effects).toEqual({
      arcs: 1,
      references: 1,
      code: 3,
      unrewritten: [],
    });
    // What the rename does not concern is the object it was.
    expect(sdcpn.parameters).toBe(net.parameters);
  });

  it("renames a parameter where code reads it and where a scenario overrides it", () => {
    const { sdcpn, effects } = renameEntityId(net, {
      kind: "parameter",
      componentId: null,
      from: "service_rate",
      to: "rate",
    });
    expect(sdcpn.parameters[0]).toMatchObject({
      id: "rate",
      name: "Service rate",
    });
    expect(sdcpn.transitions[0]!.lambdaCode).toContain("parameters.rate");
    expect(sdcpn.places[1]!.visualizerCode).toBe(
      "return tokens.length * parameters.rate;",
    );
    expect(sdcpn.metrics![0]!.code).toContain("parameters.rate");
    expect(sdcpn.scenarios![0]!.parameterOverrides).toEqual({
      rate: "scenario.arrivals / 5",
    });
    expect(effects).toMatchObject({ references: 1, code: 3 });
  });

  it("renames a token attribute in the code of what carries its type", () => {
    const { sdcpn } = renameEntityId(net, {
      kind: "typeElement",
      componentId: null,
      ownerId: "Customer",
      from: "wait",
      to: "waited",
    });
    expect(sdcpn.types[0]!.elements).toEqual([{ id: "waited", type: "real" }]);
    expect(sdcpn.transitions[0]!.lambdaCode).toContain("input.Queue[0].waited");
    expect(sdcpn.transitions[0]!.transitionKernelCode).toContain(
      "{ waited: input.Queue[0].waited }",
    );
    expect(sdcpn.differentialEquations[0]!.code).toBe("return { waited: 1 };");
  });

  it("renames a token type and an equation where places refer to them", () => {
    const typed = renameEntityId(net, {
      kind: "type",
      componentId: null,
      from: "Customer",
      to: "Client",
    });
    expect(typed.sdcpn.places.map((place) => place.colorId)).toEqual([
      "Client",
      "Client",
    ]);
    expect(typed.sdcpn.differentialEquations[0]!.colorId).toBe("Client");
    expect(typed.effects).toMatchObject({ arcs: 0, references: 3, code: 0 });

    const aged = renameEntityId(net, {
      kind: "differentialEquation",
      componentId: null,
      from: "Ageing",
      to: "Waiting",
    });
    expect(aged.sdcpn.places[1]!.dynamics).toEqual([
      { differentialEquationId: "Waiting" },
    ]);
  });

  it("renames an instance and a port in the arcs and the code of the net that uses them", () => {
    const instance = renameEntityId(net, {
      kind: "componentInstance",
      componentId: null,
      from: "Desk1",
      to: "FrontDesk",
    });
    expect(instance.sdcpn.transitions[0]!.outputArcs[1]!.endpoint).toEqual({
      kind: "componentPort",
      componentInstanceId: "FrontDesk",
      portPlaceId: "In",
    });
    expect(instance.sdcpn.transitions[0]!.transitionKernelCode).toContain(
      '"FrontDesk::In": [{}]',
    );

    const port = renameEntityId(net, {
      kind: "place",
      componentId: "Desk",
      from: "In",
      to: "Arrivals",
    });
    expect(port.sdcpn.components![0]!.places[0]!.id).toBe("Arrivals");
    expect(port.sdcpn.transitions[0]!.outputArcs[1]!.endpoint).toMatchObject({
      portPlaceId: "Arrivals",
    });
    expect(port.sdcpn.transitions[0]!.transitionKernelCode).toContain(
      '"Desk1::Arrivals": [{}]',
    );
    // A place of the root net of the same id is another place.
    expect(port.sdcpn.places).toBe(net.places);
  });

  it("renames a component, a parameter of one, a metric, a scenario and its parameter", () => {
    const component = renameEntityId(net, {
      kind: "component",
      componentId: null,
      from: "Desk",
      to: "Counter",
    });
    expect(component.sdcpn.components![0]!.id).toBe("Counter");
    expect(component.sdcpn.componentInstances![0]!.component).toEqual({
      id: "Counter",
    });

    const speed = renameEntityId(net, {
      kind: "parameter",
      componentId: "Desk",
      from: "speed",
      to: "pace",
    });
    expect(speed.sdcpn.componentInstances![0]!.parameterValues).toEqual({
      pace: "2",
    });

    expect(
      renameEntityId(net, {
        kind: "metric",
        componentId: null,
        from: "backlog",
        to: "queue_length",
      }).sdcpn.metrics![0]!.id,
    ).toBe("queue_length");

    const scenario = renameEntityId(net, {
      kind: "scenarioParameter",
      componentId: null,
      ownerId: "rush_hour",
      from: "arrivals",
      to: "customers",
    });
    expect(scenario.sdcpn.scenarios![0]).toMatchObject({
      scenarioParameters: [{ id: "customers" }],
      parameterOverrides: { service_rate: "scenario.customers / 5" },
      initialState: { content: { Queue: "scenario.customers" } },
    });
  });

  it("renames what an ad-hoc scenario holds: its Variable, its places and the parameters it sets", () => {
    const adHoc: IdBearingDocument = {
      ...net,
      scenarios: [
        {
          id: "rush_hour",
          scenarioParameters: [{ id: "arrivals" }],
          initialState: {
            type: "adhoc",
            content: {
              variables: [
                { name: "arrivals", expression: "10" },
                { name: "staff", expression: "scenario.arrivals / 5" },
              ],
              netParameters: [
                { parameterId: "service_rate", expression: "scenario.staff" },
              ],
              places: {
                Queue: {
                  kind: "uncoloured",
                  count: { expression: "scenario.arrivals" },
                },
              },
            },
          },
        },
      ],
    };
    const stateOf = (sdcpn: IdBearingDocument) =>
      sdcpn.scenarios![0]!.initialState!.content;

    expect(
      stateOf(
        renameEntityId(adHoc, {
          kind: "scenarioParameter",
          componentId: null,
          ownerId: "rush_hour",
          from: "arrivals",
          to: "customers",
        }).sdcpn,
      ),
    ).toEqual({
      variables: [
        { name: "customers", expression: "10" },
        { name: "staff", expression: "scenario.customers / 5" },
      ],
      netParameters: [
        { parameterId: "service_rate", expression: "scenario.staff" },
      ],
      places: {
        Queue: {
          kind: "uncoloured",
          count: { expression: "scenario.customers" },
        },
      },
    });

    const renamed = renameEntityId(
      renameEntityId(adHoc, {
        kind: "place",
        componentId: null,
        from: "Queue",
        to: "Backlog",
      }).sdcpn,
      {
        kind: "parameter",
        componentId: null,
        from: "service_rate",
        to: "pace",
      },
    ).sdcpn;
    expect(stateOf(renamed)).toMatchObject({
      netParameters: [{ parameterId: "pace" }],
      places: { Backlog: { kind: "uncoloured" } },
    });
  });

  it("says what a rename would touch without changing anything", () => {
    expect(
      entityRenameEffects(net, {
        kind: "place",
        componentId: null,
        from: "Queue",
        to: "Backlog",
      }),
    ).toEqual({ arcs: 1, references: 1, code: 3, unrewritten: [] });
  });

  it("reports code it cannot read, and leaves it as it is", () => {
    const broken: SDCPN = {
      ...net,
      metrics: [{ id: "backlog", code: 'return state.places.Queue.count + "' }],
    };
    const { sdcpn, effects } = renameEntityId(broken, {
      kind: "place",
      componentId: null,
      from: "Queue",
      to: "Backlog",
    });
    expect(sdcpn.metrics![0]!.code).toBe(broken.metrics![0]!.code);
    expect(effects.unrewritten).toEqual([
      {
        itemId: "backlog",
        part: "code",
        reason:
          "The code could not be read to its end, so it was left as it is.",
        renames: [{ from: "Queue", to: "Backlog" }],
      },
    ]);
  });
});

describe("takenEntityIds", () => {
  it("lists every id of a net's namespace, with the document's metrics and scenarios for the root", () => {
    expect([...takenEntityIds(net, null)].toSorted()).toEqual(
      [
        "Ageing",
        "Customer",
        "Desk1",
        "Queue",
        "Serve",
        "Served",
        "backlog",
        "rush_hour",
        "service_rate",
      ].toSorted(),
    );
    expect([...takenEntityIds(net, "Desk")].toSorted()).toEqual([
      "In",
      "speed",
    ]);
    expect(takenEntityIds(net, "Nowhere").size).toBe(0);
  });

  it("leaves code that reads an attribute two token types do not share", () => {
    const twoTypes: SDCPN = {
      ...net,
      types: [
        { id: "Customer", elements: [{ id: "speed", type: "real" }] },
        { id: "Courier", elements: [{ id: "speed", type: "real" }] },
      ],
      places: [
        { id: "Queue", colorId: "Customer" },
        { id: "Road", colorId: "Courier" },
      ],
      transitions: [
        {
          id: "Meet",
          inputArcs: [{ placeId: "Queue" }, { placeId: "Road" }],
          outputArcs: [],
          lambdaCode: "return input.Queue[0].speed > input.Road[0].speed",
        },
      ],
    } as unknown as SDCPN;
    const { sdcpn, effects } = renameEntityId(twoTypes, {
      kind: "typeElement",
      componentId: null,
      ownerId: "Customer",
      from: "speed",
      to: "velocity",
    });
    expect(sdcpn.types[0]!.elements[0]!.id).toBe("velocity");
    // The code does not say which token is a customer: it is left alone.
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      "return input.Queue[0].speed > input.Road[0].speed",
    );
    expect(effects.unrewritten).toEqual([
      {
        itemId: "Meet",
        part: "lambda",
        reason:
          "Tokens of more than one type reach this code, and `speed` is not the same attribute in each, so the code was left as it is.",
        renames: [{ from: "speed", to: "velocity" }],
      },
    ]);
  });
});

describe("entityIdsInScope", () => {
  const sorted = (ids: Set<string>) => [...ids].toSorted();

  it("gives an entity of a net the ids of that net", () => {
    expect(
      sorted(entityIdsInScope(net, { kind: "place", componentId: null })),
    ).toEqual(sorted(takenEntityIds(net, null)));
    expect(
      sorted(entityIdsInScope(net, { kind: "parameter", componentId: "Desk" })),
    ).toEqual(["In", "speed"]);
  });

  it("gives a metric, a constraint and a scenario the ids of the root net, whatever net is named", () => {
    for (const kind of ["metric", "constraint", "scenario"] as const) {
      expect(
        sorted(entityIdsInScope(net, { kind, componentId: "Desk" })),
      ).toEqual(sorted(takenEntityIds(net, null)));
    }
  });

  it("gives a component, a token attribute and a scenario parameter the ids beside it alone", () => {
    expect(
      sorted(entityIdsInScope(net, { kind: "component", componentId: null })),
    ).toEqual(["Desk"]);
    expect(
      sorted(
        entityIdsInScope(net, {
          kind: "typeElement",
          componentId: null,
          ownerId: "Customer",
        }),
      ),
    ).toEqual(["wait"]);
    expect(
      sorted(
        entityIdsInScope(net, {
          kind: "scenarioParameter",
          componentId: null,
          ownerId: "rush_hour",
        }),
      ),
    ).toEqual(["arrivals"]);
    // An owner that is not there has no ids to share.
    expect(
      entityIdsInScope(net, {
        kind: "typeElement",
        componentId: "Desk",
        ownerId: "Customer",
      }).size,
    ).toBe(0);
  });
});

describe("a rename in the expressions of the document", () => {
  /** `document` with the body of each metric lowered from its expression. */
  const lowered = (document: SDCPN): SDCPN => {
    const stale = staleMetricCodes(
      document.metrics ?? [],
      expressionModelOfNet(document),
    );
    return {
      ...document,
      metrics: (document.metrics ?? []).map((metric) => ({
        ...metric,
        code: stale.find(({ id }) => id === metric.id)?.code ?? metric.code,
      })),
    };
  };
  const expressionOf = (document: SDCPN, metricId: string) =>
    readMetricExpression(
      document.metrics?.find(({ id }) => id === metricId)?.code ?? "",
    )?.text;
  /** No body is left that its expression does not lower to. */
  const expectBodiesToFollow = (document: SDCPN) =>
    expect(
      staleMetricCodes(document.metrics ?? [], expressionModelOfNet(document)),
    ).toEqual([]);

  const written = lowered({
    ...net,
    metrics: [
      {
        id: "waiting",
        code: "// expression: Queue.count * service_rate\nreturn 0;",
      },
      { id: "longest", code: "// expression: MAX(Queue, .wait)\nreturn 0;" },
      {
        id: "pressure",
        code: "// expression: let wait = waiting in wait + longest\nreturn 0;",
      },
      {
        id: "by_hand",
        code: "return metrics.waiting + state.places.Queue.count;",
      },
    ],
    constraints: [
      { id: "short_queue", expression: "Queue.count <= 10 AND waiting < 5" },
      {
        id: "light_load",
        expression: "Queue.sum(.wait) < 100",
        dialect: "fluent",
      },
    ],
  });

  it("starts from bodies that follow from their expressions", () => {
    expectBodiesToFollow(written);
    expect(written.metrics![0]!.code).toContain('state.places["Queue"]');
  });

  it("writes the new id of a place in each expression, and lowers the bodies again", () => {
    const { sdcpn, effects } = renameEntityId(written, {
      kind: "place",
      componentId: null,
      from: "Queue",
      to: "Line",
    });
    expect(expressionOf(sdcpn, "waiting")).toBe("Line.count * service_rate");
    expect(expressionOf(sdcpn, "longest")).toBe("MAX(Line, .wait)");
    // It reads the place through the metrics it reads: its text stays.
    expect(expressionOf(sdcpn, "pressure")).toBe(
      "let wait = waiting in wait + longest",
    );
    expect(sdcpn.metrics!.map(({ code }) => code).join("\n")).not.toContain(
      "Queue",
    );
    expect(sdcpn.metrics![3]!.code).toBe(
      "return metrics.waiting + state.places.Line.count;",
    );
    expect(sdcpn.constraints).toEqual([
      { id: "short_queue", expression: "Line.count <= 10 AND waiting < 5" },
      {
        id: "light_load",
        expression: "Line.sum(.wait) < 100",
        dialect: "fluent",
      },
    ]);
    expectBodiesToFollow(sdcpn);
    // The lambda and the kernel of `Serve`, three metrics and two constraints.
    expect(effects.code).toBe(7);
    expect(effects.unrewritten).toEqual([]);
  });

  it("writes the new id of a token attribute where it is read from a token, and leaves a value a `let` names", () => {
    const { sdcpn } = renameEntityId(written, {
      kind: "typeElement",
      componentId: null,
      ownerId: "Customer",
      from: "wait",
      to: "delay",
    });
    expect(expressionOf(sdcpn, "longest")).toBe("MAX(Queue, .delay)");
    expect(expressionOf(sdcpn, "pressure")).toBe(
      "let wait = waiting in wait + longest",
    );
    expect(sdcpn.constraints![1]!.expression).toBe("Queue.sum(.delay) < 100");
    expectBodiesToFollow(sdcpn);
  });

  it("writes the new id of a metric and of a parameter where an expression reads them", () => {
    const metric = renameEntityId(written, {
      kind: "metric",
      componentId: null,
      from: "waiting",
      to: "backlog_size",
    }).sdcpn;
    expect(expressionOf(metric, "pressure")).toBe(
      "let wait = backlog_size in wait + longest",
    );
    expect(metric.metrics![3]!.code).toBe(
      "return metrics.backlog_size + state.places.Queue.count;",
    );
    expect(metric.constraints![0]!.expression).toBe(
      "Queue.count <= 10 AND backlog_size < 5",
    );
    expectBodiesToFollow(metric);

    const parameter = renameEntityId(written, {
      kind: "parameter",
      componentId: null,
      from: "service_rate",
      to: "rate",
    }).sdcpn;
    expect(expressionOf(parameter, "waiting")).toBe("Queue.count * rate");
    expectBodiesToFollow(parameter);
  });

  it("renames a constraint, which nothing reads", () => {
    const { sdcpn, effects } = renameEntityId(written, {
      kind: "constraint",
      componentId: null,
      from: "short_queue",
      to: "queue_stays_short",
    });
    expect(sdcpn.constraints!.map(({ id }) => id)).toEqual([
      "queue_stays_short",
      "light_load",
    ]);
    expect(sdcpn.metrics).toBe(written.metrics);
    expect(effects).toEqual({
      arcs: 0,
      references: 0,
      code: 0,
      unrewritten: [],
    });
    expect(
      entityIdsInScope(written, { kind: "constraint", componentId: null }).has(
        "short_queue",
      ),
    ).toBe(true);
  });

  it("leaves an expression that does not parse to its end as it is around the names it can read", () => {
    const broken: SDCPN = {
      ...written,
      constraints: [{ id: "draft", expression: "Queue.count <= (" }],
    };
    expect(
      renameEntityId(broken, {
        kind: "place",
        componentId: null,
        from: "Queue",
        to: "Line",
      }).sdcpn.constraints,
    ).toEqual([{ id: "draft", expression: "Line.count <= (" }]);
  });
});
