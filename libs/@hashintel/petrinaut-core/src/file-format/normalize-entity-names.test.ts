import { describe, expect, it } from "vitest";

import { checkEntityNames } from "../validation/check-entity-names";
import { normalizeEntityNames } from "./normalize-entity-names";

import type {
  Color,
  Component,
  Place,
  SDCPN,
  Transition,
} from "../types/sdcpn";

const place = (id: string, name: string, more: Partial<Place> = {}): Place => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...more,
});

const transition = (
  id: string,
  name: string,
  more: Partial<Transition> = {},
): Transition => ({
  id,
  name,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
  ...more,
});

const net = (more: Partial<SDCPN> = {}): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...more,
});

const component = (
  id: string,
  name: string,
  more: Partial<Component> = {},
): Component => ({
  id,
  name,
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...more,
});

const tokenType = (id: string, attributes: readonly string[]): Color => ({
  id,
  name: `Type${id}`,
  iconSlug: "circle",
  displayColor: "#000000",
  elements: attributes.map((name, index) => ({
    id: `${id}-attribute-${index}`,
    name,
    type: "real",
  })),
});

/** A net written before the rule: free text as names, and names that repeat. */
const olderNet = (): SDCPN =>
  net({
    places: [
      place("place-queue", "Waiting line", { colorId: "type-customer" }),
      place("place-served", "Served"),
      place("place-served-2", "Served"),
    ],
    transitions: [
      transition("transition-serve", "Serve customer", {
        inputArcs: [{ placeId: "place-queue", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "place-served", weight: 1 }],
        lambdaType: "stochastic",
        lambdaCode:
          'return input["Waiting line"][0].waitTime > 2 ? parameters.serviceRate : 0;',
        transitionKernelCode: "return { Served: [{}] };",
      }),
      transition("transition-served", "Served"),
    ],
    types: [
      {
        id: "type-customer",
        name: "Customer",
        iconSlug: "circle",
        displayColor: "#000000",
        elements: [
          { id: "attribute-wait", name: "waitTime", type: "real" },
          { id: "attribute-wait-2", name: "wait_time", type: "real" },
        ],
      },
    ],
    parameters: [
      {
        id: "parameter-rate",
        name: "serviceRate",
        title: "Service rate",
        type: "real",
        defaultValue: "1",
      },
    ],
    metrics: [{ id: "metric-served", name: "Served", code: "return 1;" }],
    constraints: [
      {
        id: "constraint-short",
        name: "Queue stays short",
        expression: "",
      },
    ],
    scenarios: [
      {
        id: "scenario-peak",
        name: "Peak hours",
        scenarioParameters: [
          { id: "sp-rate", name: "arrivalRate", type: "real", default: 1 },
        ],
        parameterOverrides: { "parameter-rate": "scenario.arrivalRate * 2" },
        initialState: { type: "per_place", content: {} },
      },
    ],
  });

describe("normalizeEntityNames", () => {
  it("returns the document itself where every name stands", () => {
    const document = net({
      places: [place("place-queue", "Queue")],
      transitions: [transition("transition-serve", "Serve")],
    });

    const result = normalizeEntityNames(document);

    expect(result.sdcpn).toBe(document);
    expect(result.nameChanges).toBeNull();
  });

  it("writes a name in the case of its kind and keeps what it was as the title", () => {
    const { sdcpn } = normalizeEntityNames(olderNet());

    expect(sdcpn.places[0]).toMatchObject({
      id: "place-queue",
      name: "WaitingLine",
      title: "Waiting line",
    });
    expect(sdcpn.transitions[0]).toMatchObject({
      name: "ServeCustomer",
      title: "Serve customer",
    });
    expect(sdcpn.constraints![0]).toMatchObject({
      name: "QueueStaysShort",
      title: "Queue stays short",
    });
    expect(sdcpn.scenarios![0]).toMatchObject({
      name: "PeakHours",
      title: "Peak hours",
    });
    // A title the entity already has stays.
    expect(sdcpn.parameters[0]).toMatchObject({
      name: "service_rate",
      title: "Service rate",
    });
    // A token attribute and a scenario parameter have no title.
    expect(sdcpn.types[0]!.elements[1]).toEqual({
      id: "attribute-wait-2",
      name: "wait_time",
      type: "real",
    });
    expect(sdcpn.scenarios![0]!.scenarioParameters[0]).toEqual({
      id: "sp-rate",
      name: "arrival_rate",
      type: "real",
      default: 1,
    });
  });

  it("numbers a name another entity of the namespace has, whatever the kind", () => {
    const { sdcpn } = normalizeEntityNames(olderNet());

    // The first place keeps the name: code reads a place by it.
    expect(sdcpn.places.map(({ name }) => name)).toEqual([
      "WaitingLine",
      "Served",
      "Served2",
    ]);
    expect(sdcpn.places[1]).not.toHaveProperty("title");
    expect(sdcpn.places[2]!.title).toBe("Served");
    expect(sdcpn.transitions[1]).toMatchObject({
      name: "Served3",
      title: "Served",
    });
    expect(sdcpn.metrics![0]).toMatchObject({
      name: "Served4",
      title: "Served",
    });
    // An attribute that already follows the rule keeps its name, and the
    // one written another way takes a number.
    expect(sdcpn.types[0]!.elements.map(({ name }) => name)).toEqual([
      "wait_time_2",
      "wait_time",
    ]);
    expect(checkEntityNames(sdcpn)).toEqual([]);
  });

  it("lets a name that follows the rule stand before one that is brought to it", () => {
    const { sdcpn } = normalizeEntityNames(
      net({
        places: [place("place-1", "My queue")],
        transitions: [transition("transition-1", "MyQueue")],
      }),
    );

    expect(sdcpn.transitions[0]!.name).toBe("MyQueue");
    expect(sdcpn.places[0]).toMatchObject({
      name: "MyQueue2",
      title: "My queue",
    });
  });

  it("adds no title where only the spaces around a name went", () => {
    const { sdcpn, nameChanges } = normalizeEntityNames(
      net({ places: [place("place-1", " Queue ")] }),
    );

    expect(sdcpn.places[0]).toEqual(place("place-1", "Queue"));
    expect(nameChanges!.renamed).toEqual([
      {
        kind: "place",
        componentId: null,
        id: "place-1",
        from: " Queue ",
        to: "Queue",
      },
    ]);
  });

  it("rewrites the code that read a former name", () => {
    const { sdcpn, nameChanges } = normalizeEntityNames(olderNet());

    expect(sdcpn.transitions[0]!.lambdaCode).toBe(
      "return input.WaitingLine[0].wait_time_2 > 2 ? parameters.service_rate : 0;",
    );
    expect(sdcpn.scenarios![0]!.parameterOverrides).toEqual({
      "parameter-rate": "scenario.arrival_rate * 2",
    });
    // The first place of the two keeps `Served`, so the code that read it stands.
    expect(sdcpn.transitions[0]!.transitionKernelCode).toBe(
      "return { Served: [{}] };",
    );
    expect(nameChanges!.unrewritten).toEqual([]);
  });

  it("lists the code of a transition that reads a name both of its places had", () => {
    const lambdaCode = "return input.Queue.count > 0;";
    const { sdcpn, nameChanges } = normalizeEntityNames(
      net({
        places: [place("place-first", "Queue"), place("place-second", "Queue")],
        transitions: [
          transition("transition-serve", "Serve", {
            inputArcs: [
              { placeId: "place-first", weight: 1, type: "standard" },
              { placeId: "place-second", weight: 1, type: "standard" },
            ],
            lambdaCode,
          }),
        ],
      }),
    );

    expect(sdcpn.places.map(({ name }) => name)).toEqual(["Queue", "Queue2"]);
    // The code still runs, and reads the place that kept the name.
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(lambdaCode);
    expect(nameChanges!.unrewritten).toEqual([
      {
        itemId: "transition-serve",
        part: "lambda",
        cause: "shared name",
        reason:
          "More than one entity was named `Queue`, and the code does not say which it reads, so it was left as it is.",
        resolves: true,
        names: [{ from: "Queue", to: ["Queue2"] }],
      },
    ]);
  });

  it("says that code reads a name that is gone where neither place kept it", () => {
    const lambdaCode = 'return input["waiting line"].count > 0;';
    const { sdcpn, nameChanges } = normalizeEntityNames(
      net({
        places: [
          place("place-first", "waiting line"),
          place("place-second", "waiting line"),
        ],
        transitions: [
          transition("transition-serve", "Serve", {
            inputArcs: [
              { placeId: "place-first", weight: 1, type: "standard" },
              { placeId: "place-second", weight: 1, type: "standard" },
            ],
            lambdaCode,
          }),
        ],
      }),
    );

    expect(sdcpn.places.map(({ name }) => name)).toEqual([
      "WaitingLine",
      "WaitingLine2",
    ]);
    expect(sdcpn.transitions[0]!.lambdaCode).toBe(lambdaCode);
    expect(
      nameChanges!.unrewritten.map(
        ({ itemId: _itemId, part: _part, reason: _reason, ...rest }) => rest,
      ),
    ).toEqual([
      {
        cause: "shared name",
        resolves: false,
        names: [{ from: "waiting line", to: ["WaitingLine", "WaitingLine2"] }],
      },
    ]);
  });

  it("lists what two places and two attributes of one name became for a key that can mean either", () => {
    const transitionKernelCode = "return { Output: [{ Rate: 1 }] };";
    const lambdaCode = "return input.Rate.map(({ Rate }) => Rate)[0] > 0;";
    const { sdcpn, nameChanges } = normalizeEntityNames(
      net({
        places: [
          place("place-first", "Rate", { colorId: "type-sample" }),
          place("place-second", "Rate", { colorId: "type-sample" }),
          place("place-output", "Output", { colorId: "type-sample" }),
        ],
        transitions: [
          transition("transition-measure", "Measure", {
            inputArcs: [
              { placeId: "place-first", weight: 1, type: "standard" },
              { placeId: "place-second", weight: 1, type: "standard" },
            ],
            outputArcs: [{ placeId: "place-output", weight: 1 }],
            lambdaCode,
            transitionKernelCode,
          }),
        ],
        types: [tokenType("type-sample", ["Rate", "Rate"])],
      }),
    );

    expect(sdcpn.places.map(({ name }) => name)).toEqual([
      "Rate",
      "Rate2",
      "Output",
    ]);
    expect(sdcpn.types[0]!.elements.map(({ name }) => name)).toEqual([
      "rate",
      "rate_2",
    ]);
    expect(sdcpn.transitions[0]).toMatchObject({
      lambdaCode,
      transitionKernelCode,
    });
    // A place kept the name, and no attribute did, so the code may not run.
    const left = {
      cause: "shared name",
      resolves: false,
      names: [
        { from: "Rate", to: ["Rate2"] },
        { from: "Rate", to: ["rate", "rate_2"] },
      ],
    };
    expect(nameChanges!.unrewritten).toEqual([
      expect.objectContaining({ part: "lambda", ...left }),
      expect.objectContaining({ part: "kernel", ...left }),
    ]);
  });

  it("lists each name that took the place of a shared one once, however many token types had it", () => {
    const { nameChanges } = normalizeEntityNames(
      net({
        places: [
          place("place-first", "First", { colorId: "type-first" }),
          place("place-second", "Second", { colorId: "type-second" }),
        ],
        types: [
          tokenType("type-first", ["Rate", "Rate"]),
          tokenType("type-second", ["Rate", "Rate"]),
        ],
        metrics: [
          {
            id: "metric-rate",
            name: "Rate",
            code: "return state.places.First.tokens[0].Rate;",
          },
        ],
      }),
    );

    expect(nameChanges!.unrewritten.map(({ names }) => names)).toEqual([
      [{ from: "Rate", to: ["rate", "rate_2"] }],
    ]);
  });

  it("keeps each net and each owner a namespace of its own", () => {
    const stage = component("component-stage", "Stage", {
      places: [place("place-in", "Queue"), place("place-in-2", "Queue")],
      types: [
        {
          id: "type-part",
          name: "Part",
          iconSlug: "circle",
          displayColor: "#000000",
          elements: [{ id: "attribute-mass", name: "Mass", type: "real" }],
        },
      ],
    });
    const { sdcpn, nameChanges } = normalizeEntityNames(
      net({
        places: [place("place-queue", "Queue")],
        components: [stage, component("component-stage-2", "Stage")],
      }),
    );

    // The root net and the component each have a `Queue`.
    expect(sdcpn.places[0]!.name).toBe("Queue");
    expect(sdcpn.components![0]!.places.map(({ name }) => name)).toEqual([
      "Queue",
      "Queue2",
    ]);
    expect(sdcpn.components!.map(({ name }) => name)).toEqual([
      "Stage",
      "Stage2",
    ]);
    expect(nameChanges!.renamed).toEqual([
      {
        kind: "component",
        componentId: null,
        id: "component-stage-2",
        from: "Stage",
        to: "Stage2",
      },
      {
        kind: "place",
        componentId: "component-stage",
        id: "place-in-2",
        from: "Queue",
        to: "Queue2",
      },
      {
        kind: "typeElement",
        componentId: "component-stage",
        ownerId: "type-part",
        id: "attribute-mass",
        from: "Mass",
        to: "mass",
      },
    ]);
  });

  it("names an entity that came with no text after its kind", () => {
    const unnamed = { ...place("place-1", ""), name: undefined };
    const { sdcpn } = normalizeEntityNames(
      net({
        places: [unnamed as unknown as Place, place("place-2", "  ")],
      }),
    );

    expect(sdcpn.places.map(({ name }) => name)).toEqual(["Place", "Place2"]);
    expect(sdcpn.places[0]).not.toHaveProperty("title");
  });

  it("drops a title that is no text, and reports no name change for it", () => {
    const document = net({
      places: [
        place("place-queue", "Queue", { title: { text: "Queue" } as never }),
        place("place-served", "Served", { title: "Served customers" }),
      ],
      transitions: [
        transition("transition-serve", "Serve", { title: 7 as never }),
      ],
      components: [
        component("component-desk", "Desk", { title: ["Desk"] as never }),
      ],
    });

    const { sdcpn, nameChanges } = normalizeEntityNames(document);

    expect(sdcpn.places[0]).toEqual(place("place-queue", "Queue"));
    expect(sdcpn.places[1]).toBe(document.places[1]);
    expect(sdcpn.transitions[0]).not.toHaveProperty("title");
    expect(sdcpn.components![0]).not.toHaveProperty("title");
    expect(nameChanges).toBeNull();
    // The document it was given keeps what it came with.
    expect(document.places[0]!.title).toEqual({ text: "Queue" });
  });

  it("gives an entity whose title is no text its former name as the title", () => {
    const { sdcpn, nameChanges } = normalizeEntityNames(
      net({
        places: [
          place("place-queue", "waiting line", { title: 7 as never }),
          place("place-served", "Served", { title: null as never }),
        ],
      }),
    );

    expect(sdcpn.places[0]).toMatchObject({
      name: "WaitingLine",
      title: "waiting line",
    });
    expect(sdcpn.places[1]).not.toHaveProperty("title");
    expect(nameChanges?.renamed.map(({ id }) => id)).toEqual(["place-queue"]);
  });

  it("puts the names several token types gave a shared attribute together only where they are read", () => {
    const count = 40;
    const { nameChanges } = normalizeEntityNames(
      net({
        types: [
          // One attribute has `rate_2` already, so the others skip it and
          // the names of the smaller types are not among theirs.
          tokenType("type-common", [
            "rate_2",
            ...Array.from({ length: count }, () => "Rate"),
          ]),
          ...Array.from({ length: count }, (_, index) =>
            tokenType(`type-${index}`, ["Rate", "Rate"]),
          ),
        ],
        places: [
          place("place-common", "Common", { colorId: "type-common" }),
          ...Array.from({ length: count }, (_, index) =>
            place(`place-${index}`, `Place${index}`, {
              colorId: `type-${index}`,
            }),
          ),
        ],
        transitions: Array.from({ length: count }, (_, index) =>
          transition(`transition-${index}`, `Transition${index}`, {
            inputArcs: [
              { placeId: "place-common", weight: 1, type: "standard" },
              { placeId: `place-${index}`, weight: 1, type: "standard" },
            ],
            lambdaCode: "return input.Common[0].Rate > 0;",
          }),
        ),
      }),
    );

    expect(nameChanges!.unrewritten).toHaveLength(count);
    for (const { names } of nameChanges!.unrewritten) {
      const [rate] = names;
      expect(names).toHaveLength(1);
      expect(new Set(rate!.to)).toEqual(
        new Set([
          "rate",
          ...Array.from({ length: count }, (_, index) => `rate_${index + 2}`),
        ]),
      );
      expect(rate!.to).toHaveLength(count + 1);
      expect(
        Object.getOwnPropertyDescriptor(rate, "to")!.value,
        "no code holds a list of its own",
      ).toBeUndefined();
    }
  });

  it("lists an attribute once for an expression that reads it off a name places of several types shared", () => {
    const { nameChanges } = normalizeEntityNames(
      net({
        types: Array.from({ length: 3 }, (_, index) =>
          tokenType(`type-${index}`, ["Rate", "Rate"]),
        ),
        places: Array.from({ length: 3 }, (_, index) =>
          place(`place-${index}`, "Queue", { colorId: `type-${index}` }),
        ),
        metrics: [
          {
            id: "metric-total",
            name: "Total",
            expression: "SUM(Queue, .Rate)",
          },
        ],
      }),
    );

    expect(nameChanges!.unrewritten.map(({ names }) => names)).toEqual([
      [
        { from: "Queue", to: ["Queue2", "Queue3"] },
        { from: "Rate", to: ["rate", "rate_2"] },
      ],
    ]);
  });

  it("gives every metric that reads a shared name the one list of the names that took its place", () => {
    const { nameChanges } = normalizeEntityNames(
      net({
        places: [
          place("place-queue", "waiting line"),
          place("place-queue-2", "waiting line"),
        ],
        metrics: ["Backlog", "Waiting"].map((name) => ({
          id: `metric-${name}`,
          name,
          code: 'return state.places["waiting line"].count;',
        })),
      }),
    );

    const lists = nameChanges!.unrewritten.map(({ names }) => names);
    expect(lists).toEqual([
      [{ from: "waiting line", to: ["WaitingLine", "WaitingLine2"] }],
      [{ from: "waiting line", to: ["WaitingLine", "WaitingLine2"] }],
    ]);
    // One list, however many pieces of code read the name.
    expect(lists[1]![0]!.to).toBe(lists[0]![0]!.to);
  });

  it("leaves the document it was given as it is, and its result open to edits", () => {
    const document = olderNet();
    const before = JSON.stringify(document);

    const { sdcpn } = normalizeEntityNames(document);

    expect(JSON.stringify(document)).toBe(before);
    // What did not change is shared with the document it came from.
    expect(sdcpn.places[1]).toBe(document.places[1]);
    expect(Object.isFrozen(sdcpn)).toBe(false);
    expect(Object.isFrozen(sdcpn.places[0])).toBe(false);
  });

  it("changes nothing the second time", () => {
    const { sdcpn } = normalizeEntityNames(olderNet());

    const again = normalizeEntityNames(sdcpn);

    expect(again.sdcpn).toBe(sdcpn);
    expect(again.nameChanges).toBeNull();
  });
});

/**
 * Nets of two megabytes or less that hold thousands of names. Settling the
 * names of a net reads it a fixed number of times, so each of these is done
 * well within the time a test has. A step that goes through one list once
 * for every entry of another takes many seconds on them, and the test fails
 * on its time limit.
 */
describe("normalizeEntityNames on a net of thousands of names", () => {
  const timeLimit = 5_000;
  const each = <Item>(count: number, item: (index: number) => Item): Item[] =>
    Array.from({ length: count }, (_, index) => item(index));

  it(
    "numbers the places that share one name",
    () => {
      const { sdcpn } = normalizeEntityNames(
        net({
          places: each(20_000, (index) => place(`place-${index}`, "Queue")),
        }),
      );

      expect(sdcpn.places.at(-1)!.name).toBe("Queue20000");
    },
    timeLimit,
  );

  it(
    "follows renamed places into the transitions that reach them",
    () => {
      const count = 12_000;
      const { sdcpn } = normalizeEntityNames(
        net({
          places: [
            // Two places that share a name: each transition then reads the
            // places through a view of its own.
            place("place-shared-1", "shared name"),
            place("place-shared-2", "shared name"),
            ...each(count, (index) =>
              place(`place-${index}`, `legacy place ${index}`),
            ),
          ],
          transitions: each(count, (index) =>
            transition(`transition-${index}`, `Transition${index}`, {
              inputArcs: [
                { placeId: `place-${index}`, weight: 1, type: "standard" },
                { placeId: "place-shared-2", weight: 1, type: "standard" },
              ],
              lambdaCode: `return input["legacy place ${index}"].count > input["shared name"].count;`,
            }),
          ),
        }),
      );

      expect(sdcpn.transitions.at(-1)!.lambdaCode).toBe(
        `return input.LegacyPlace${count - 1}.count > input.SharedName2.count;`,
      );
    },
    timeLimit,
  );

  it(
    "reads the code of each metric once, however many parameters shared a name",
    () => {
      const count = 2_000;
      const { nameChanges } = normalizeEntityNames(
        net({
          parameters: each(count * 2, (index) => ({
            id: `parameter-${index}`,
            name: `rate_${Math.floor(index / 2)}_x`,
            type: "real",
            defaultValue: "1",
          })),
          metrics: each(count, (index) => ({
            id: `metric-${index}`,
            name: `Metric${index}`,
            code: `return parameters.rate_${index}_x;`,
          })),
        }),
      );

      expect(nameChanges!.unrewritten.map(({ names }) => names).at(-1)).toEqual(
        [
          {
            from: `rate_${count - 1}_x`,
            to: [`rate_${count - 1}_x_2`],
          },
        ],
      );
      expect(nameChanges!.unrewritten).toHaveLength(count);
    },
    timeLimit,
  );

  it(
    "reads the expression of each metric once, however many parameters shared a name",
    () => {
      const count = 5_000;
      const { nameChanges } = normalizeEntityNames(
        net({
          parameters: each(count * 2, (index) => ({
            id: `parameter-${index}`,
            name: `rate_${Math.floor(index / 2)}_x`,
            type: "real",
            defaultValue: "1",
          })),
          metrics: each(count, (index) => ({
            id: `metric-${index}`,
            name: `Metric${index}`,
            expression: `rate_${index}_x * 2`,
          })),
        }),
      );

      expect(nameChanges!.unrewritten).toHaveLength(count);
      expect(nameChanges!.unrewritten.at(-1)!.names).toEqual([
        { from: `rate_${count - 1}_x`, to: [`rate_${count - 1}_x_2`] },
      ]);
    },
    timeLimit,
  );

  it(
    "lists what a name became in the token types a metric reads, however many had it",
    () => {
      const count = 40_000;
      const { nameChanges } = normalizeEntityNames(
        net({
          places: each(count, (index) =>
            place(`place-${index}`, `Place${index}`, {
              colorId: `type-${index}`,
            }),
          ),
          types: each(count, (index) =>
            tokenType(`type-${index}`, ["Rate", "Rate"]),
          ),
          metrics: [
            {
              id: "metric-rate",
              name: "Rate",
              code: "return state.places.Place0.tokens[0].Rate;",
            },
          ],
        }),
      );

      expect(nameChanges!.unrewritten[0]!.names[0]!.to).toHaveLength(2);
    },
    // The length of the list is what is held here, on a busy machine too.
    timeLimit * 6,
  );

  it(
    "lists an attribute that many places of one name shared, for each metric that reads it off them",
    () => {
      const count = 4_000;
      const { nameChanges } = normalizeEntityNames(
        net({
          types: each(count, (index) =>
            tokenType(`type-${index}`, ["Rate", "Rate"]),
          ),
          places: each(count, (index) =>
            place(`place-${index}`, "Queue", { colorId: `type-${index}` }),
          ),
          metrics: each(count, (index) => ({
            id: `metric-${index}`,
            name: `Metric${index}`,
            expression: "SUM(Queue, .Rate)",
          })),
        }),
      );

      const { unrewritten } = nameChanges!;
      expect(unrewritten).toHaveLength(count);
      expect(unrewritten.at(-1)!.names).toHaveLength(2);
    },
    timeLimit,
  );

  it(
    "follows the attributes of one large type into transitions that each reach a type of their own beside it",
    () => {
      const count = 4_000;
      const { sdcpn } = normalizeEntityNames(
        net({
          types: [
            tokenType(
              "type-common",
              each(count, (index) => `legacyName${index}`),
            ),
            ...each(count, (index) => tokenType(`type-${index}`, [])),
          ],
          places: [
            place("place-common", "Common", { colorId: "type-common" }),
            ...each(count, (index) =>
              place(`place-${index}`, `Place${index}`, {
                colorId: `type-${index}`,
              }),
            ),
          ],
          transitions: each(count, (index) =>
            transition(`transition-${index}`, `Transition${index}`, {
              inputArcs: [
                { placeId: "place-common", weight: 1, type: "standard" },
                { placeId: `place-${index}`, weight: 1, type: "standard" },
              ],
              lambdaCode: `return input.Common[0].legacyName${index} > 0;`,
            }),
          ),
        }),
      );

      expect(sdcpn.transitions.at(-1)!.lambdaCode).toBe(
        `return input.Common[0].legacy_name${count - 1} > 0;`,
      );
    },
    timeLimit,
  );

  it(
    "follows the ports of instances into the transitions that reach them",
    () => {
      const count = 2_500;
      const { sdcpn } = normalizeEntityNames(
        net({
          components: [
            component("component-stage", "Stage", {
              places: each(count, (index) =>
                place(`port-${index}`, `legacy port ${index}`, {
                  isPort: true,
                }),
              ),
            }),
          ],
          componentInstances: each(count, (index) => ({
            id: `instance-${index}`,
            name: `legacy instance ${index}`,
            component: { id: "component-stage" },
            parameterValues: {},
            x: 0,
            y: 0,
          })),
          transitions: each(count, (index) =>
            transition(`transition-${index}`, `Transition${index}`, {
              outputArcs: [
                {
                  endpoint: {
                    kind: "componentPort",
                    componentInstanceId: `instance-${index}`,
                    portPlaceId: `port-${index}`,
                  },
                  weight: 1,
                },
              ],
              transitionKernelCode: `return { "legacy instance ${index}::legacy port ${index}": [{}] };`,
            }),
          ),
        }),
      );

      expect(sdcpn.transitions.at(-1)!.transitionKernelCode).toBe(
        `return { "LegacyInstance${count - 1}::LegacyPort${count - 1}": [{}] };`,
      );
    },
    timeLimit,
  );
});
