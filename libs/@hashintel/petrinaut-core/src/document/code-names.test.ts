/* eslint-disable no-param-reassign -- each test edits the document it is handed, as an action edits its draft */
import { describe, expect, it, vi } from "vitest";

import {
  followNameChanges,
  followNameChangesInAdHocScenario,
  nameChangeEffects,
  readCodeNames,
} from "./code-names";

import type { AdHocScenarioState, SDCPN } from "../types/sdcpn";

/** A queue served into a typed place, in a root net that uses a component. */
const createNet = (): SDCPN => ({
  places: [
    {
      id: "place-queue",
      name: "Queue",
      colorId: "type-customer",
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    {
      id: "place-served",
      name: "Served",
      colorId: "type-customer",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "equation-ageing" }],
      visualizerCode:
        "return <b>{tokens[0].wait * parameters.service_rate}</b>;",
      x: 0,
      y: 0,
    },
    {
      id: "place-parcels",
      name: "Parcels",
      colorId: "type-parcel",
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "transition-serve",
      name: "Serve",
      inputArcs: [{ placeId: "place-queue", weight: 1, type: "standard" }],
      outputArcs: [
        { placeId: "place-served", weight: 1 },
        {
          endpoint: {
            kind: "componentPort",
            componentInstanceId: "instance-desk",
            portPlaceId: "place-in",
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
    {
      id: "transition-sort",
      name: "Sort",
      inputArcs: [
        { placeId: "place-queue", weight: 1, type: "standard" },
        { placeId: "place-parcels", weight: 1, type: "standard" },
      ],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "return input.Queue[0].wait > input.Parcels[0].wait;",
      transitionKernelCode: "return {};",
      x: 0,
      y: 0,
    },
  ],
  types: [
    {
      id: "type-customer",
      name: "Customer",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ id: "attribute-wait", name: "wait", type: "real" }],
    },
    {
      id: "type-parcel",
      name: "Parcel",
      iconSlug: "square",
      displayColor: "#111111",
      elements: [{ id: "attribute-parcel-wait", name: "wait", type: "real" }],
    },
  ],
  differentialEquations: [
    {
      id: "equation-ageing",
      name: "Ageing",
      colorId: "type-customer",
      code: "return { wait: parameters.service_rate };",
      arity: 1,
    },
  ],
  parameters: [
    {
      id: "parameter-rate",
      name: "service_rate",
      type: "real",
      defaultValue: "1",
    },
  ],
  metrics: [
    {
      id: "metric-backlog",
      name: "Backlog",
      code: "return state.places.Queue.count * parameters.service_rate;",
    },
  ],
  scenarios: [
    {
      id: "scenario-rush",
      name: "RushHour",
      scenarioParameters: [
        { id: "sp-arrivals", name: "arrivals", type: "integer", default: 10 },
      ],
      parameterOverrides: { "parameter-rate": "scenario.arrivals / 5" },
      initialState: {
        type: "per_place",
        content: { "place-queue": "scenario.arrivals" },
      },
    },
  ],
  components: [
    {
      id: "component-desk",
      name: "Desk",
      places: [
        {
          id: "place-in",
          name: "In",
          colorId: null,
          dynamicsEnabled: false,
          isPort: true,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "transition-take",
          name: "Take",
          inputArcs: [{ placeId: "place-in", weight: 1, type: "standard" }],
          outputArcs: [],
          lambdaType: "stochastic",
          lambdaCode: "return input.In.count * parameters.speed;",
          transitionKernelCode: "return {};",
          x: 0,
          y: 0,
        },
      ],
      types: [],
      differentialEquations: [],
      parameters: [
        {
          id: "parameter-speed",
          name: "speed",
          type: "real",
          defaultValue: "1",
        },
      ],
    },
  ],
  componentInstances: [
    {
      id: "instance-desk",
      name: "Desk1",
      component: { id: "component-desk" },
      parameterValues: { "parameter-speed": "2" },
      x: 0,
      y: 0,
    },
  ],
});

/**
 * The net with metrics written as expressions, one written by hand that reads
 * them, a constraint over them, and a transition that reads one.
 */
const createNetWithExpressions = (): SDCPN => {
  const net = createNet();
  net.metrics = [
    ...net.metrics!,
    {
      id: "metric-waiting",
      name: "Waiting",
      expression: "Queue.count",
    },
    {
      id: "metric-load",
      name: "Load",
      expression: "Waiting * 2",
    },
    {
      id: "metric-total-wait",
      name: "TotalWait",
      expression: "SUM(Queue, .wait)",
    },
    {
      id: "metric-handwritten",
      name: "Handwritten",
      code: "return metrics.Waiting + metrics.Backlog;",
    },
  ];
  net.constraints = [
    {
      id: "constraint-short",
      name: "ShortQueue",
      expression: "Queue.count <= 10 AND Waiting < service_rate",
    },
  ];
  net.transitions[1]!.lambdaCode = "return metrics.Waiting > 0;";
  net.components![0]!.transitions[0]!.lambdaCode = "return metrics.Waiting;";
  return net;
};

/** `edit` applied to the net, with the code following the names it changed. */
const rename = (edit: (sdcpn: SDCPN) => void, sdcpn = createNet()) => {
  const before = readCodeNames(sdcpn);
  edit(sdcpn);
  return { sdcpn, effects: followNameChanges(sdcpn, before) };
};

describe("followNameChanges", () => {
  it("leaves a document no name of which changed as it is", () => {
    const untouched = createNet();
    const { sdcpn, effects } = rename((net) => {
      net.places[0]!.title = "Waiting room";
    });
    untouched.places[0]!.title = "Waiting room";
    expect(sdcpn).toEqual(untouched);
    expect(effects).toEqual({ code: 0, unrewritten: [] });
  });

  it("carries the name of a place into the code of its net, the metrics and the scenarios", () => {
    const { sdcpn, effects } = rename((net) => {
      net.places[0]!.name = "Lobby";
      net.scenarios![0]!.initialState = {
        type: "code",
        content: "return { Queue: scenario.arrivals };",
      };
    });
    const [serve, sort] = sdcpn.transitions;
    expect(serve!.lambdaCode).toBe(
      "return input.Lobby[0].wait > 2 ? parameters.service_rate : 0;",
    );
    expect(serve!.transitionKernelCode).toBe(
      'return { Served: [{ wait: input.Lobby[0].wait }], "Desk1::In": [{}] };',
    );
    expect(sort!.lambdaCode).toBe(
      "return input.Lobby[0].wait > input.Parcels[0].wait;",
    );
    expect(sdcpn.metrics![0]!.code).toBe(
      "return state.places.Lobby.count * parameters.service_rate;",
    );
    expect(sdcpn.scenarios![0]!.initialState.content).toBe(
      "return { Lobby: scenario.arrivals };",
    );
    // The arcs and the per-place state of a scenario go by id.
    expect(serve!.inputArcs[0]!.placeId).toBe("place-queue");
    expect(effects).toEqual({ code: 5, unrewritten: [] });
  });

  it("carries the name of a parameter into every code of its net", () => {
    const { sdcpn } = rename((net) => {
      net.parameters[0]!.name = "pace";
    });
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      "return input.Queue[0].wait > 2 ? parameters.pace : 0;",
    );
    expect(sdcpn.places[1]!.visualizerCode).toBe(
      "return <b>{tokens[0].wait * parameters.pace}</b>;",
    );
    expect(sdcpn.differentialEquations[0]!.code).toBe(
      "return { wait: parameters.pace };",
    );
    expect(sdcpn.metrics![0]!.code).toBe(
      "return state.places.Queue.count * parameters.pace;",
    );
    // A component reads its own parameters.
    expect(sdcpn.components![0]!.transitions[0]!.lambdaCode).toBe(
      "return input.In.count * parameters.speed;",
    );
  });

  it("carries the name of a parameter of a component into that component alone", () => {
    const { sdcpn } = rename((net) => {
      net.components![0]!.parameters[0]!.name = "pace";
    });
    expect(sdcpn.components![0]!.transitions[0]!.lambdaCode).toBe(
      "return input.In.count * parameters.pace;",
    );
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      createNet().transitions[0]!.lambdaCode,
    );
  });

  it("carries the names of an instance and of a port into `<instance>::<port>`", () => {
    const instance = rename((net) => {
      net.componentInstances![0]!.name = "FrontDesk";
    });
    expect(instance.sdcpn.transitions[0]!.transitionKernelCode).toBe(
      'return { Served: [{ wait: input.Queue[0].wait }], "FrontDesk::In": [{}] };',
    );

    const port = rename((net) => {
      net.components![0]!.places[0]!.name = "Inbox";
    });
    expect(port.sdcpn.transitions[0]!.transitionKernelCode).toBe(
      'return { Served: [{ wait: input.Queue[0].wait }], "Desk1::Inbox": [{}] };',
    );
    expect(port.sdcpn.components![0]!.transitions[0]!.lambdaCode).toBe(
      "return input.Inbox.count * parameters.speed;",
    );
  });

  it("carries the name of a token attribute into the code its tokens reach", () => {
    const { sdcpn, effects } = rename((net) => {
      net.types[0]!.elements[0]!.name = "waited";
    });
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      "return input.Queue[0].waited > 2 ? parameters.service_rate : 0;",
    );
    expect(sdcpn.transitions[0]!.transitionKernelCode).toBe(
      'return { Served: [{ waited: input.Queue[0].waited }], "Desk1::In": [{}] };',
    );
    expect(sdcpn.places[1]!.visualizerCode).toBe(
      "return <b>{tokens[0].waited * parameters.service_rate}</b>;",
    );
    expect(sdcpn.differentialEquations[0]!.code).toBe(
      "return { waited: parameters.service_rate };",
    );
    // Tokens of two types reach `Sort`, and only one of them renames `wait`.
    expect(sdcpn.transitions[1]!.lambdaCode).toBe(
      createNet().transitions[1]!.lambdaCode,
    );
    expect(effects.unrewritten).toEqual([
      {
        itemId: "transition-sort",
        part: "lambda",
        cause: "ambiguous attribute",
        reason:
          "Tokens of more than one type reach this code, and `wait` is not the same attribute in each, so the code was left as it is.",
        names: [{ from: "wait", to: ["waited"] }],
      },
    ]);
  });

  it("follows an attribute into code two types reach when both rename it alike", () => {
    const { sdcpn, effects } = rename((net) => {
      net.types[0]!.elements[0]!.name = "waited";
      net.types[1]!.elements[0]!.name = "waited";
    });
    expect(sdcpn.transitions[1]!.lambdaCode).toBe(
      "return input.Queue[0].waited > input.Parcels[0].waited;",
    );
    expect(effects.unrewritten).toEqual([]);
  });

  it("carries the name of a scenario parameter into the code of its scenario", () => {
    const { sdcpn } = rename((net) => {
      net.scenarios![0]!.scenarioParameters[0]!.name = "visitors";
    });
    const [scenario] = sdcpn.scenarios!;
    expect(scenario!.parameterOverrides).toEqual({
      "parameter-rate": "scenario.visitors / 5",
    });
    expect(scenario!.initialState.content).toEqual({
      "place-queue": "scenario.visitors",
    });
  });

  it("follows the expressions and the shared columns of an ad-hoc scenario", () => {
    const { sdcpn } = rename((net) => {
      net.scenarios![0]!.initialState = {
        type: "adhoc",
        content: {
          variables: [
            {
              name: "batch",
              type: "integer",
              expression: "parameters.service_rate * 2",
              optimize: null,
            },
          ],
          netParameters: [],
          places: {
            "place-queue": {
              kind: "coloured",
              variables: [],
              rows: [
                {
                  kind: "template",
                  count: { expression: "scenario.arrivals", optimize: null },
                  cells: [{ expression: "i", optimize: null }],
                },
              ],
              sharedColumns: { wait: { expression: "3", optimize: null } },
            },
          },
        },
      };
      net.parameters[0]!.name = "pace";
      net.scenarios![0]!.scenarioParameters[0]!.name = "visitors";
      net.types[0]!.elements[0]!.name = "waited";
    });
    expect(sdcpn.scenarios![0]!.initialState.content).toEqual({
      variables: [
        {
          name: "batch",
          type: "integer",
          expression: "parameters.pace * 2",
          optimize: null,
        },
      ],
      netParameters: [],
      places: {
        "place-queue": {
          kind: "coloured",
          variables: [],
          rows: [
            {
              kind: "template",
              count: { expression: "scenario.visitors", optimize: null },
              cells: [{ expression: "i", optimize: null }],
            },
          ],
          sharedColumns: { waited: { expression: "3", optimize: null } },
        },
      },
    });
  });

  it("carries the name of a metric into the code of the root net and the expressions that read it", () => {
    const { sdcpn, effects } = rename((net) => {
      net.metrics![1]!.name = "InLine";
    }, createNetWithExpressions());
    const metricOf = (id: string) =>
      sdcpn.metrics!.find((metric) => metric.id === id)!;
    expect(sdcpn.transitions[1]!.lambdaCode).toBe("return metrics.InLine > 0;");
    expect(metricOf("metric-handwritten").code).toBe(
      "return metrics.InLine + metrics.Backlog;",
    );
    expect(metricOf("metric-load").expression).toBe("InLine * 2");
    expect(sdcpn.constraints![0]!.expression).toBe(
      "Queue.count <= 10 AND InLine < service_rate",
    );
    // The metrics belong to the document: a component reads none.
    expect(sdcpn.components![0]!.transitions[0]!.lambdaCode).toBe(
      "return metrics.Waiting;",
    );
    expect(effects).toEqual({ code: 4, unrewritten: [] });
  });

  it("carries a name into the expressions of metrics and constraints", () => {
    const { sdcpn, effects } = rename((net) => {
      net.places[0]!.name = "Lobby";
      net.parameters[0]!.name = "pace";
      net.types[0]!.elements[0]!.name = "delay";
    }, createNetWithExpressions());
    const expressionOf = (id: string) =>
      sdcpn.metrics!.find((metric) => metric.id === id)!.expression;
    expect(expressionOf("metric-waiting")).toBe("Lobby.count");
    expect(
      expressionOf("metric-load"),
      "a metric is read by its name, so the expression that reads one stays",
    ).toBe("Waiting * 2");
    expect(expressionOf("metric-total-wait")).toBe("SUM(Lobby, .delay)");
    expect(sdcpn.constraints![0]!.expression).toBe(
      "Lobby.count <= 10 AND Waiting < pace",
    );
    expect(effects.unrewritten).toEqual([]);
  });

  it("writes no metric when an entity takes or is added under the name an expression reads", () => {
    const paced = () => {
      const net = createNet();
      net.metrics!.push({
        id: "metric-paced",
        name: "Paced",
        expression: "Queue.count * pace",
      });
      return net;
    };

    const named = rename((net) => {
      net.parameters[0]!.name = "pace";
    }, paced());
    expect(named.sdcpn.metrics![1]!.expression).toBe("Queue.count * pace");

    const added = rename((net) => {
      net.parameters.push({
        id: "parameter-pace",
        name: "pace",
        type: "real",
        defaultValue: "1",
      });
    }, paced());
    expect(added.sdcpn.metrics).toEqual(paced().metrics);
    expect(added.effects).toEqual({ code: 0, unrewritten: [] });
  });

  it("carries a name into an expression that does not check", () => {
    const drafted = () => {
      const net = createNet();
      net.metrics!.push(
        {
          id: "metric-draft",
          name: "Draft",
          expression: "Queue.count + Missing",
        },
        { id: "metric-reworded", name: "Reworded", expression: "Missing * 2" },
        {
          id: "metric-scaled",
          name: "Scaled",
          expression: "Backlog * service_rate + Missing",
        },
      );
      return net;
    };
    const renameQueue = (net: SDCPN) => {
      net.places[0]!.name = "Lobby";
    };
    const { sdcpn, effects } = rename(renameQueue, drafted());
    expect(sdcpn.metrics![1]!.expression).toBe("Lobby.count + Missing");
    expect(sdcpn.metrics![2]!.expression).toBe("Missing * 2");
    expect(effects.unrewritten).toEqual([]);
    expect(effects.code).toBe(rename(renameQueue).effects.code + 1);

    const renamed = rename((net) => {
      net.metrics![0]!.name = "Pending";
      net.parameters[0]!.name = "pace";
    }, drafted());
    expect(renamed.sdcpn.metrics![3]!.expression).toBe(
      "Pending * pace + Missing",
    );
  });

  it("moves a shared column with its attribute where a new attribute takes the name", () => {
    const { sdcpn } = rename((net) => {
      net.scenarios![0]!.initialState = {
        type: "adhoc",
        content: {
          variables: [],
          netParameters: [],
          places: {
            "place-queue": {
              kind: "coloured",
              variables: [],
              rows: [],
              sharedColumns: { wait: { expression: "3", optimize: null } },
            },
          },
        },
      };
      net.types[0]!.elements[0]!.name = "waited";
      net.types[0]!.elements.push({
        id: "attribute-new",
        name: "wait",
        type: "real",
      });
    });

    // The column was set for the attribute that is now `waited`.
    expect(sdcpn.scenarios![0]!.initialState.content).toMatchObject({
      places: {
        "place-queue": {
          sharedColumns: { waited: { expression: "3", optimize: null } },
        },
      },
    });
  });

  it("follows two names that trade places in one edit", () => {
    const { sdcpn } = rename((net) => {
      net.places[0]!.name = "Served";
      net.places[1]!.name = "Queue";
    });
    expect(sdcpn.transitions[0]!.transitionKernelCode).toBe(
      'return { Queue: [{ wait: input.Served[0].wait }], "Desk1::In": [{}] };',
    );
  });

  it("does not follow a name that named more than one entity, and lists the code that reads it", () => {
    const shared = createNet();
    shared.places[1]!.name = "Queue";
    const { sdcpn, effects } = rename((net) => {
      net.places[1]!.name = "Lobby";
    }, shared);
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      createNet().transitions[0]!.lambdaCode,
    );
    expect(effects.code).toBe(0);
    // `Serve` reaches both places, and no arc says which a metric means.
    // `Sort` takes from the first alone, which has the name still. The
    // first place kept the name, so the code reads it and still runs.
    expect(effects.unrewritten).toEqual(
      [
        ["transition-serve", "lambda"],
        ["transition-serve", "kernel"],
        ["metric-backlog", "code"],
      ].map(([itemId, part]) => ({
        itemId,
        part,
        cause: "shared name",
        reason:
          "More than one entity was named `Queue`, and the code does not say which it reads, so it was left as it is.",
        resolves: true,
        names: [{ from: "Queue", to: ["Lobby"] }],
      })),
    );
  });

  it("lists nothing for a shared name that no code reads", () => {
    const shared = createNet();
    shared.places[2]!.name = "Served";
    const { effects } = rename((net) => {
      net.places[2]!.name = "Served2";
    }, shared);
    // The lambda of `Sort` reads `Parcels`, the name the place had before
    // it shared one, which no check of a name follows.
    expect(effects).toEqual({ code: 0, unrewritten: [] });
  });

  it("lists the code that reads a name two parameters, two attributes or two scenario parameters shared", () => {
    const shared = createNet();
    shared.parameters.push({
      id: "parameter-other",
      name: "service_rate",
      type: "real",
      defaultValue: "2",
    });
    shared.types[0]!.elements.push({
      id: "attribute-other",
      name: "wait",
      type: "real",
    });
    shared.scenarios![0]!.scenarioParameters.push({
      id: "sp-other",
      name: "arrivals",
      type: "integer",
      default: 1,
    });
    const { sdcpn, effects } = rename((net) => {
      net.parameters[1]!.name = "service_rate2";
      net.types[0]!.elements[1]!.name = "wait2";
      net.scenarios![0]!.scenarioParameters[1]!.name = "arrivals2";
    }, shared);

    expect(sdcpn.differentialEquations).toEqual(
      createNet().differentialEquations,
    );
    expect(effects.code).toBe(0);
    const left = (itemId: string) =>
      effects.unrewritten
        .filter((code) => code.itemId === itemId)
        .map(({ itemId: _itemId, reason: _reason, ...rest }) => rest);
    expect(left("equation-ageing")).toEqual([
      {
        part: "code",
        cause: "shared name",
        resolves: true,
        names: [
          { from: "service_rate", to: ["service_rate2"] },
          { from: "wait", to: ["wait2"] },
        ],
      },
    ]);
    expect(left("scenario-rush")).toEqual([
      {
        part: "override",
        cause: "shared name",
        resolves: true,
        names: [{ from: "arrivals", to: ["arrivals2"] }],
      },
      {
        part: "initial state",
        cause: "shared name",
        resolves: true,
        names: [{ from: "arrivals", to: ["arrivals2"] }],
      },
    ]);
    // The component has a parameter of its own, which shared no name.
    expect(left("transition-take")).toEqual([]);
  });

  it("lists the code of a transition that reaches a port of an instance whose name two instances shared", () => {
    const shared = createNet();
    shared.componentInstances!.push({
      id: "instance-other",
      name: "Desk1",
      component: { id: "component-desk" },
      parameterValues: {},
      x: 0,
      y: 0,
    });
    const { effects } = rename((net) => {
      net.componentInstances![0]!.name = "Desk2";
    }, shared);
    // `Serve` puts into the instance that took the new name, and not into
    // the one that kept it, so its code reads a port it no longer reaches.
    // `Sort` reaches no instance.
    expect(
      effects.unrewritten.map(({ reason: _reason, ...rest }) => rest),
    ).toEqual([
      {
        itemId: "transition-serve",
        part: "kernel",
        cause: "shared name",
        resolves: false,
        names: [{ from: "Desk1::In", to: ["Desk2::In"] }],
      },
    ]);
  });

  it("leaves `<instance>::<port>` as written where the instance an arc reaches shared its name", () => {
    const shared = createNet();
    shared.componentInstances!.push({
      id: "instance-other",
      name: "Desk1",
      component: { id: "component-desk" },
      parameterValues: {},
      x: 0,
      y: 0,
    });
    const { sdcpn, effects } = rename((net) => {
      net.componentInstances![0]!.name = "Desk2";
      net.components![0]!.places[0]!.name = "Inbox";
    }, shared);

    // The instance that kept `Desk1` has the port `Desk1::Inbox` now. `Serve`
    // puts into the other instance, so that is not the port its code means.
    expect(sdcpn.transitions[0]!.transitionKernelCode).toBe(
      createNet().transitions[0]!.transitionKernelCode,
    );
    expect(
      effects.unrewritten
        .filter(({ itemId }) => itemId === "transition-serve")
        .map(({ part, names }) => [part, names]),
    ).toEqual([["kernel", [{ from: "Desk1::In", to: ["Desk2::Inbox"] }]]]);
  });

  it("lists code it cannot read that holds a shared name", () => {
    const shared = createNet();
    shared.places[1]!.name = "Queue";
    shared.metrics![0]!.code = "return state.places.Queue.count + `";
    const { effects } = rename((net) => {
      net.places[1]!.name = "Lobby";
    }, shared);
    expect(
      effects.unrewritten.filter(({ itemId }) => itemId === "metric-backlog"),
    ).toEqual([
      {
        itemId: "metric-backlog",
        part: "code",
        cause: "unreadable",
        reason:
          "The code could not be read to its end, so it was left as it is.",
        names: [{ from: "Queue", to: ["Lobby"] }],
      },
    ]);
  });

  it("lists the expression of a metric and of a constraint that reads a name two places shared", () => {
    const sharing = () => {
      const net = createNetWithExpressions();
      net.places[1]!.name = "Queue";
      return net;
    };
    const { sdcpn, effects } = rename((net) => {
      net.places[1]!.name = "Lobby";
    }, sharing());

    expect(sdcpn.constraints![0]!.expression).toBe(
      "Queue.count <= 10 AND Waiting < service_rate",
    );
    expect(
      effects.unrewritten.map(({ itemId, part }) => [itemId, part]),
      "`Load` reads the metric `Waiting`, and no place",
    ).toEqual([
      ["transition-serve", "lambda"],
      ["transition-serve", "kernel"],
      ["metric-backlog", "code"],
      ["metric-waiting", "code"],
      ["metric-total-wait", "code"],
      ["constraint-short", "expression"],
    ]);
    const ofConstraint = ({ unrewritten }: typeof effects) =>
      unrewritten.filter(({ itemId }) => itemId === "constraint-short");
    // The first place kept the name, so the constraint reads it still.
    expect(ofConstraint(effects)).toEqual([
      {
        itemId: "constraint-short",
        part: "expression",
        cause: "shared name",
        reason:
          "More than one entity was named `Queue`, and the code does not say which it reads, so it was left as it is.",
        resolves: true,
        names: [{ from: "Queue", to: ["Lobby"] }],
      },
    ]);

    const neitherKept = rename((net) => {
      net.places[0]!.name = "Hall";
      net.places[1]!.name = "Lobby";
    }, sharing());
    expect(ofConstraint(neitherKept.effects)).toMatchObject([
      {
        resolves: false,
        names: [{ from: "Queue", to: ["Hall", "Lobby"] }],
      },
    ]);
  });

  it("lists the expression of a constraint that reads a name two metrics shared", () => {
    const sharing = createNetWithExpressions();
    const second = sharing.metrics!.find(({ id }) => id === "metric-load")!;
    second.name = "Waiting";
    const { sdcpn, effects } = rename((net) => {
      net.metrics!.find(({ id }) => id === "metric-load")!.name = "Waiting2";
    }, sharing);

    // The first metric kept the name, so the constraint reads it still.
    expect(sdcpn.constraints![0]!.expression).toBe(
      "Queue.count <= 10 AND Waiting < service_rate",
    );
    expect(
      effects.unrewritten.filter(({ itemId }) => itemId === "constraint-short"),
    ).toEqual([
      {
        itemId: "constraint-short",
        part: "expression",
        cause: "shared name",
        reason:
          "More than one entity was named `Waiting`, and the code does not say which it reads, so it was left as it is.",
        resolves: true,
        names: [{ from: "Waiting", to: ["Waiting2"] }],
      },
    ]);
  });

  it("lists an expression that reads a name two parameters shared, or two attributes of the tokens it reads", () => {
    const shared = createNetWithExpressions();
    shared.parameters.push({
      id: "parameter-other",
      name: "service_rate",
      type: "real",
      defaultValue: "2",
    });
    shared.types[0]!.elements.push({
      id: "attribute-other",
      name: "wait",
      type: "real",
    });
    shared.constraints!.push({
      id: "constraint-parcels",
      name: "LightParcels",
      expression: "SUM(Parcels, .wait) < 5",
    });
    const { effects } = rename((net) => {
      net.parameters[1]!.name = "service_rate2";
      net.types[0]!.elements[1]!.name = "wait2";
    }, shared);

    const left = (itemId: string) =>
      effects.unrewritten
        .filter((code) => code.itemId === itemId)
        .map(({ itemId: _itemId, reason: _reason, ...rest }) => rest);
    expect(left("metric-total-wait")).toEqual([
      {
        part: "code",
        cause: "shared name",
        resolves: true,
        names: [{ from: "wait", to: ["wait2"] }],
      },
    ]);
    expect(left("constraint-short")).toEqual([
      {
        part: "expression",
        cause: "shared name",
        resolves: true,
        names: [{ from: "service_rate", to: ["service_rate2"] }],
      },
    ]);
    // The tokens of `Parcels` are of another type, whose `wait` is one
    // attribute alone.
    expect(left("constraint-parcels")).toEqual([]);
  });

  it("follows a name two places shared into the code of a transition whose arcs reach one of them", () => {
    const shared = createNet();
    shared.places[1]!.name = "Queue";
    shared.transitions.push({
      id: "transition-leave",
      name: "Leave",
      inputArcs: [{ placeId: "place-served", weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "return input.Queue.count > 0;",
      transitionKernelCode: "return {};",
      x: 0,
      y: 0,
    });
    const { sdcpn, effects } = rename((net) => {
      net.places[1]!.name = "Queue2";
    }, shared);

    // `Leave` takes from the second place alone, so its `Queue` is that one.
    expect(sdcpn.transitions[2]!.lambdaCode).toBe(
      "return input.Queue2.count > 0;",
    );
    // `Serve` reaches both, and its code does not say which it means.
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      createNet().transitions[0]!.lambdaCode,
    );
    expect(effects.code).toBe(1);
    expect(
      effects.unrewritten.map(({ itemId, part }) => [itemId, part]),
    ).toEqual([
      ["transition-serve", "lambda"],
      ["transition-serve", "kernel"],
      ["metric-backlog", "code"],
    ]);
  });

  it("follows the other places of a net in the code of that transition too", () => {
    const shared = createNet();
    shared.places[1]!.name = "Queue";
    shared.transitions.push({
      id: "transition-pack",
      name: "Pack",
      inputArcs: [
        { placeId: "place-served", weight: 1, type: "standard" },
        { placeId: "place-parcels", weight: 1, type: "standard" },
      ],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "return input.Queue.count > input.Parcels.count;",
      transitionKernelCode: "return {};",
      x: 0,
      y: 0,
    });
    const { sdcpn } = rename((net) => {
      net.places[1]!.name = "Queue2";
      net.places[2]!.name = "Boxes";
    }, shared);

    expect(sdcpn.transitions[2]!.lambdaCode).toBe(
      "return input.Queue2.count > input.Boxes.count;",
    );
    // `Sort` reaches the place that kept the shared name, and the renamed one.
    expect(sdcpn.transitions[1]!.lambdaCode).toBe(
      "return input.Queue[0].wait > input.Boxes[0].wait;",
    );
  });

  it("follows `<instance>::<port>` in the code of the transitions whose arcs reach the port", () => {
    const net = createNet();
    net.transitions[1]!.transitionKernelCode = 'return { "Desk1::In": [{}] };';
    const { sdcpn } = rename((edited) => {
      edited.componentInstances![0]!.name = "FrontDesk";
    }, net);

    expect(sdcpn.transitions[0]!.transitionKernelCode).toBe(
      'return { Served: [{ wait: input.Queue[0].wait }], "FrontDesk::In": [{}] };',
    );
    // `Sort` has no arc to the instance, so its code cannot mean the port.
    expect(sdcpn.transitions[1]!.transitionKernelCode).toBe(
      'return { "Desk1::In": [{}] };',
    );
  });

  it("does not take a parameter for an attribute of its name that two attributes shared", () => {
    const shared = createNet();
    shared.parameters.push({
      id: "parameter-wait",
      name: "wait",
      type: "real",
      defaultValue: "1",
    });
    shared.types[0]!.elements.push({
      id: "attribute-other",
      name: "wait",
      type: "real",
    });
    shared.transitions[1]!.lambdaCode = "return parameters.wait > 0;";
    const { effects } = rename((net) => {
      net.types[0]!.elements[1]!.name = "wait2";
    }, shared);

    // `Sort` reads the parameter, and `Serve` an attribute of that name.
    expect(
      effects.unrewritten
        .filter(({ part }) => part === "lambda")
        .map(({ itemId }) => itemId),
    ).toEqual(["transition-serve"]);
  });

  it("lists one name once for the code that reads it more than once", () => {
    const shared = createNet();
    shared.places[1]!.name = "Queue";
    shared.metrics![0]!.code =
      "return state.places.Queue.count + state.places.Queue.count;";
    const { effects } = rename((net) => {
      net.places[1]!.name = "Lobby";
    }, shared);

    expect(
      effects.unrewritten
        .filter(({ itemId }) => itemId === "metric-backlog")
        .map(({ names }) => names),
    ).toEqual([[{ from: "Queue", to: ["Lobby"] }]]);
  });

  it("lists an ambiguous attribute, and a name in code it cannot read, by the words of the code", () => {
    const net = createNet();
    // `waiting` and `Queues` hold the names as parts of longer words.
    net.transitions[1]!.lambdaCode =
      "return input.Queue[0].waiting > input.Parcels[0].wait;";
    net.metrics![0]!.code = "return state.places.Queues.count + `";
    const { effects } = rename((edited) => {
      edited.types[0]!.elements[0]!.name = "waited";
      edited.places[0]!.name = "Lobby";
    }, net);

    expect(
      effects.unrewritten.map(({ itemId, part, cause }) => [
        itemId,
        part,
        cause,
      ]),
    ).toEqual([["transition-sort", "lambda", "ambiguous attribute"]]);
  });

  it("lists a name with an accented letter that code reads as a word", () => {
    const accented = createNet();
    accented.places[0]!.name = "Étage";
    accented.metrics![0]!.code = "return state.places.Étage.count + `";
    for (const type of accented.types) {
      type.elements = [
        { id: `${type.id}-heat`, name: "température", type: "real" },
      ];
    }
    accented.transitions[1]!.lambdaCode =
      "return input.Queue[0].température > 0;";
    const { effects } = rename((net) => {
      net.places[0]!.name = "Etage";
      net.types[0]!.elements[0]!.name = "temperature";
    }, accented);

    expect(
      effects.unrewritten.map(({ itemId, cause, names }) => ({
        itemId,
        cause,
        names,
      })),
    ).toEqual([
      {
        itemId: "transition-sort",
        cause: "ambiguous attribute",
        names: [{ from: "température", to: ["temperature"] }],
      },
      {
        itemId: accented.metrics![0]!.id,
        cause: "unreadable",
        names: [{ from: "Étage", to: ["Etage"] }],
      },
    ]);
  });

  it("searches the code as often however many attributes are ambiguous in it", () => {
    const attributes = Array.from(
      { length: 30 },
      (_, index) => `mark_${index}`,
    );
    const code = `return ${attributes
      .map((name) => `input.Queue[0].${name}`)
      .join(" + ")} > 0;`;
    const exec = vi.spyOn(RegExp.prototype, "exec");
    /** How many attributes are listed, and the searches of the whole code. */
    const followed = (renamed: number) => {
      const net = createNet();
      for (const type of net.types) {
        type.elements = attributes.map((name) => ({
          id: `${type.id}-${name}`,
          name,
          type: "real",
        }));
      }
      net.transitions[1]!.lambdaCode = code;
      exec.mockClear();
      const { effects } = rename((edited) => {
        for (const element of edited.types[0]!.elements.slice(0, renamed)) {
          element.name = `${element.name}_was`;
        }
      }, net);
      return {
        listed: effects.unrewritten.filter(
          ({ cause }) => cause === "ambiguous attribute",
        ).length,
        searches: exec.mock.calls.filter(([text]) => text === code).length,
      };
    };

    const one = followed(1);
    const all = followed(attributes.length);
    exec.mockRestore();

    expect([one.listed, all.listed]).toEqual([1, attributes.length]);
    expect(all.searches).toBe(one.searches);
  });

  it("leaves the number of tokens of a place alone when an attribute named `count` is renamed", () => {
    const counted = createNet();
    counted.types[0]!.elements[0]!.name = "count";
    counted.transitions[0]!.lambdaCode =
      "return input.Queue.count > 1 && input.Queue[0].count > 2;";
    const { sdcpn } = rename((net) => {
      net.types[0]!.elements[0]!.name = "visits";
    }, counted);

    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      "return input.Queue.count > 1 && input.Queue[0].visits > 2;",
    );
  });

  it("follows the bounds an ad-hoc value is optimized between", () => {
    const bounds = { min: "parameters.service_rate / 2", max: "10", step: "1" };
    const { sdcpn } = rename((net) => {
      net.scenarios![0]!.initialState = {
        type: "adhoc",
        content: {
          variables: [],
          netParameters: [
            {
              parameterId: net.parameters[0]!.id,
              expression: "parameters.service_rate",
              optimize: { ...bounds, scale: "linear" },
            },
            {
              parameterId: net.parameters[0]!.id,
              expression: "1",
              optimize: null,
              retainedOptimize: {
                ...bounds,
                scale: "linear",
                step: "parameters.service_rate",
              },
            },
          ],
          places: {},
        },
      };
      net.parameters[0]!.name = "pace";
    });

    const state = sdcpn.scenarios![0]!.initialState;
    expect(state.type === "adhoc" && state.content.netParameters).toEqual([
      {
        parameterId: sdcpn.parameters[0]!.id,
        expression: "parameters.pace",
        optimize: {
          min: "parameters.pace / 2",
          max: "10",
          step: "1",
          scale: "linear",
        },
      },
      {
        parameterId: sdcpn.parameters[0]!.id,
        expression: "1",
        optimize: null,
        retainedOptimize: {
          min: "parameters.pace / 2",
          max: "10",
          step: "parameters.pace",
          scale: "linear",
        },
      },
    ]);
  });

  it("does not follow an entity that takes a new id", () => {
    const { sdcpn } = rename((net) => {
      net.places[0] = { ...net.places[0]!, id: "place-lobby", name: "Lobby" };
    });
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      createNet().transitions[0]!.lambdaCode,
    );
  });

  it("lists code it cannot read to its end, and leaves it whole", () => {
    const broken = createNet();
    broken.transitions[0]!.lambdaCode = "return input.Queue[0].wait > `2";
    const { sdcpn, effects } = rename((net) => {
      net.places[0]!.name = "Lobby";
    }, broken);
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      "return input.Queue[0].wait > `2",
    );
    expect(effects.unrewritten).toEqual([
      {
        itemId: "transition-serve",
        part: "lambda",
        cause: "unreadable",
        reason:
          "The code could not be read to its end, so it was left as it is.",
        names: [{ from: "Queue", to: ["Lobby"] }],
      },
    ]);
  });
});

describe("nameChangeEffects", () => {
  it("counts the code a rename of a place would rewrite, and leaves the document as it is", () => {
    const sdcpn = createNet();
    const effects = nameChangeEffects(
      sdcpn,
      { kind: "place", componentId: null, id: "place-queue" },
      "Lobby",
    );
    // The lambda and the kernel of `Serve`, the lambda of `Sort`, the metric.
    expect(effects).toEqual({ code: 4, unrewritten: [] });
    expect(sdcpn).toEqual(createNet());
  });

  it("counts the code that reads a parameter, and the code that reads a scenario parameter", () => {
    expect(
      nameChangeEffects(
        createNet(),
        { kind: "parameter", componentId: null, id: "parameter-rate" },
        "rate",
      ),
    ).toEqual({ code: 4, unrewritten: [] });
    expect(
      nameChangeEffects(
        createNet(),
        {
          kind: "scenarioParameter",
          scenarioId: "scenario-rush",
          id: "sp-arrivals",
        },
        "demand",
      ),
    ).toEqual({ code: 2, unrewritten: [] });
  });

  it("lists the code a rename of a token attribute would leave", () => {
    const effects = nameChangeEffects(
      createNet(),
      {
        kind: "typeElement",
        componentId: null,
        typeId: "type-customer",
        id: "attribute-wait",
      },
      "delay",
    );
    expect(effects.code).toBeGreaterThan(0);
    expect(
      effects.unrewritten.map(({ itemId, part }) => [itemId, part]),
    ).toEqual([["transition-sort", "lambda"]]);
  });

  it("counts the expressions of a scenario kept outside the document", () => {
    const adHoc: AdHocScenarioState = {
      variables: [],
      netParameters: [
        {
          parameterId: "parameter-rate",
          expression: "parameters.service_rate * 2",
          optimize: null,
        },
      ],
      places: {
        "place-served": {
          kind: "uncoloured",
          count: { expression: "parameters.service_rate", optimize: null },
        },
      },
    };
    const rate = {
      kind: "parameter",
      componentId: null,
      id: "parameter-rate",
    } as const;
    // The four pieces of code of the document, and the two expressions.
    expect(nameChangeEffects(createNet(), rate, "rate", adHoc)).toEqual({
      code: 6,
      unrewritten: [],
    });
    // The visualizer of `Served` reads the parameter, and is counted once.
    expect(nameChangeEffects(createNet(), rate, "rate")).toEqual({
      code: 4,
      unrewritten: [],
    });
    // A parameter of a component is none the scenario reads.
    expect(
      nameChangeEffects(
        createNet(),
        {
          kind: "parameter",
          componentId: "component-desk",
          id: "parameter-speed",
        },
        "pace",
        adHoc,
      ),
    ).toEqual({ code: 1, unrewritten: [] });
    expect(adHoc.netParameters[0]!.expression).toBe(
      "parameters.service_rate * 2",
    );
  });

  it("counts the code and the expressions that read a metric", () => {
    const sdcpn = createNetWithExpressions();
    const untouched = createNetWithExpressions();
    expect(
      nameChangeEffects(
        sdcpn,
        { kind: "metric", id: "metric-waiting" },
        "InLine",
      ),
    ).toEqual({ code: 4, unrewritten: [] });
    expect(sdcpn).toEqual(untouched);
  });

  it("changes nothing for the name the entity has, and for an entity the document does not hold", () => {
    expect(
      nameChangeEffects(
        createNet(),
        { kind: "place", componentId: null, id: "place-queue" },
        "Queue",
      ),
    ).toEqual({ code: 0, unrewritten: [] });
    expect(
      nameChangeEffects(
        createNet(),
        { kind: "place", componentId: "component-missing", id: "place-queue" },
        "Lobby",
      ),
    ).toEqual({ code: 0, unrewritten: [] });
  });
});

describe("followNameChangesInAdHocScenario", () => {
  const value = (expression: string) => ({ expression, optimize: null });
  const adHoc = (): AdHocScenarioState => ({
    variables: [],
    netParameters: [
      {
        parameterId: "parameter-rate",
        ...value("parameters.service_rate * 2"),
      },
    ],
    places: {
      "place-queue": {
        kind: "coloured",
        variables: [],
        rows: [],
        sharedColumns: { wait: value("parameters.service_rate * 3") },
      },
      "place-served": { kind: "uncoloured", count: value("4") },
    },
  });

  it("reads a renamed parameter in the bounds a value is optimized between", () => {
    const next = createNet();
    next.parameters[0]!.name = "rate";
    const optimized: AdHocScenarioState = {
      ...adHoc(),
      netParameters: [
        {
          parameterId: "parameter-rate",
          expression: "parameters.service_rate",
          optimize: {
            min: "parameters.service_rate / 2",
            max: "parameters.service_rate * 2",
            step: "parameters.service_rate / 10",
            scale: "linear",
          },
        },
      ],
    };

    expect(
      followNameChangesInAdHocScenario(optimized, createNet(), next)
        .netParameters,
    ).toEqual([
      {
        parameterId: "parameter-rate",
        expression: "parameters.rate",
        optimize: {
          min: "parameters.rate / 2",
          max: "parameters.rate * 2",
          step: "parameters.rate / 10",
          scale: "linear",
        },
      },
    ]);
  });

  it("reads a renamed parameter by the name it has now", () => {
    const next = createNet();
    next.parameters[0]!.name = "rate";

    const followed = followNameChangesInAdHocScenario(
      adHoc(),
      createNet(),
      next,
    );

    expect(followed.netParameters).toEqual([
      { parameterId: "parameter-rate", ...value("parameters.rate * 2") },
    ]);
    expect(followed.places["place-queue"]).toMatchObject({
      sharedColumns: { wait: value("parameters.rate * 3") },
    });
  });

  it("keys the shared columns of a place by the attribute names of its token type", () => {
    const next = createNet();
    next.types[0]!.elements[0]!.name = "delay";

    const followed = followNameChangesInAdHocScenario(
      adHoc(),
      createNet(),
      next,
    );

    expect(followed.places["place-queue"]).toMatchObject({
      sharedColumns: { delay: value("parameters.service_rate * 3") },
    });
  });

  it("is the scenario itself when nothing it reads was renamed, and leaves the documents as they are", () => {
    const scenario = adHoc();
    const previous = createNet();
    const edited = () => {
      const net = createNet();
      net.transitions[0]!.name = "Attend";
      net.places[0]!.title = "Waiting room";
      return net;
    };
    const next = edited();

    expect(followNameChangesInAdHocScenario(scenario, previous, next)).toBe(
      scenario,
    );
    expect(next).toEqual(edited());
    expect(scenario).toEqual(adHoc());
  });
});
