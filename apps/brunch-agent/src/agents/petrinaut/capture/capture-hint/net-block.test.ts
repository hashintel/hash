import { describe, expect, test } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { captureHintMaxNetSize } from "./limits.ts";
import {
  measureNet,
  measureValue,
  pastNetLimits,
  readNetBlockFrom,
  renderNetBlock,
  renderUnreadNet,
  type NetBlock,
} from "./net-block.ts";
import { parseSpans } from "./parse-spans.ts";

import type { FoldedLedger, NetStructure } from "@hashintel/brunch-agent";

type LedgerState = FoldedLedger["state"];

const entity = (
  address: string,
  name: string,
  kind: LedgerState["entities"][number]["kind"],
): LedgerState["entities"][number] => ({
  address,
  name,
  kind,
  origin: "stated",
  status: "confirmed",
  turn: "u1",
});

const claim = (
  address: string,
  text: string,
  entities: string[],
): LedgerState["claims"][number] => ({
  address,
  text,
  entities,
  origin: "stated",
  status: "confirmed",
  turn: "u1",
});

const ledger = (records: Partial<LedgerState>): LedgerState => ({
  title: "",
  turns: [],
  entities: [],
  claims: [],
  reflections: [],
  obligations: [],
  comments: [],
  ...records,
});

const emptyNet: NetStructure = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const parameter = (name: string, defaultValue: string) => ({
  id: `p-${name}`,
  name,
  type: "real" as const,
  defaultValue,
});

const transition = (
  id: string,
  name: string,
  code: { lambdaCode?: string; transitionKernelCode?: string } = {},
) => ({
  id,
  name,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate" as const,
  lambdaCode: code.lambdaCode ?? "return true;",
  transitionKernelCode: code.transitionKernelCode ?? "return {};",
});

const place = (id: string, name: string, description?: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  ...(description === undefined ? {} : { description }),
});

/** A reservoir whose level and pump each have a claim giving a value. */
const reservoir = (claims: LedgerState["claims"]) =>
  ledger({
    entities: [
      entity("e1", "Reservoir level", "resource"),
      entity("e2", "Duty pump", "activity"),
    ],
    claims,
  });

const block = ({
  state,
  net,
  message = "",
  introductions = [],
}: {
  readonly state: LedgerState;
  readonly net: NetStructure | undefined;
  readonly message?: string;
  readonly introductions?: string[];
}): NetBlock =>
  readNetBlockFrom({
    state,
    net,
    spans: message === "" ? [] : parseSpans(message),
    introductions,
  });

const quotes = (result: NetBlock) => result.values.map(({ quote }) => quote);
const ids = (result: NetBlock) => result.entities.map(({ id }) => id);

const metric = (name: string, code: string) => ({
  id: `m-${name}`,
  name,
  code,
});

const scenario = (
  fields: Partial<NonNullable<NetStructure["scenarios"]>[number]>,
): NonNullable<NetStructure["scenarios"]>[number] => ({
  id: "s1",
  name: "Baseline",
  scenarioParameters: [],
  parameterOverrides: {},
  initialState: { type: "per_place", content: {} },
  ...fields,
});

const stopsAt = reservoir([claim("c1", "Pump stops at 5.4 m.", ["e2"])]);

describe("values the net may not hold", () => {
  test("a value in a parameter a guard reads is not listed", () => {
    const result = block({
      state: stopsAt,
      net: {
        ...emptyNet,
        parameters: [parameter("cut_out", "5.4")],
        transitions: [
          transition("t1", "Stop", {
            lambdaCode: "return input.Level[0].level >= parameters.cut_out;",
          }),
        ],
      },
    });
    expect(quotes(result)).toEqual([]);
  });

  test("a value held as an arc's weight is not listed, in the net or a component's", () => {
    const pack = {
      ...transition("t1", "Pack"),
      inputArcs: [
        { placeId: "p1", weight: 12, type: "standard" as const },
        { placeId: "p2", weight: 3, type: "inhibitor" as const },
      ],
      outputArcs: [{ placeId: "p3", weight: 1 }],
    };
    const message =
      "Items go out in batches of 12 items, never past 3 batches.";
    expect(
      quotes(
        block({
          state: ledger({}),
          net: { ...emptyNet, transitions: [pack] },
          message,
        }),
      ),
    ).toEqual([]);
    expect(
      quotes(
        block({
          state: ledger({}),
          net: {
            ...emptyNet,
            components: [
              { id: "k1", name: "Packing", ...emptyNet, transitions: [pack] },
            ],
          },
          message,
        }),
      ),
    ).toEqual([]);
  });

  test("a value of one is still listed when the net's arcs have weight 1", () => {
    const pass = {
      ...transition("t1", "Pass"),
      inputArcs: [{ placeId: "p1", weight: 1, type: "standard" as const }],
      outputArcs: [{ placeId: "p2", weight: 1 }],
    };
    const message = "Each pass takes 1 item, one a minute.";
    const listed = ["1 item", "one a minute"];
    expect(
      quotes(
        block({
          state: ledger({}),
          net: { ...emptyNet, transitions: [pass] },
          message,
        }),
      ),
    ).toEqual(listed);
    expect(
      quotes(
        block({
          state: ledger({}),
          net: {
            ...emptyNet,
            components: [
              { id: "k1", name: "Passing", ...emptyNet, transitions: [pass] },
            ],
          },
          message,
        }),
      ),
    ).toEqual(listed);
  });

  test("a value in a parameter nothing reads is listed, naming the parameter", () => {
    const result = block({
      state: stopsAt,
      net: { ...emptyNet, parameters: [parameter("cut_out", "5.4")] },
    });
    expect(result.values).toEqual([
      {
        quote: "5.4 m",
        claim: "c1",
        idleIn: [{ kind: "parameter", name: "cut_out" }],
      },
    ]);
    expect(renderNetBlock(result).split("\n")).toContain(
      '- "5.4 m" (c1): only in parameter `cut_out`, which nothing seems to read yet',
    );
  });

  test("a value in several parameters nothing reads names each as a candidate", () => {
    const result = block({
      state: reservoir([claim("c1", "The reservoir is 6 m deep.", ["e1"])]),
      net: {
        ...emptyNet,
        parameters: [
          parameter("starts_max", "6"),
          parameter("reservoir_depth", "6"),
        ],
      },
    });
    expect(renderNetBlock(result).split("\n")).toContain(
      '- "6 m" (c1): only in parameter `starts_max` or `reservoir_depth`, which nothing seems to read yet',
    );
  });

  test("a value in more than three unread parameters names three and counts the rest", () => {
    const result = block({
      state: reservoir([claim("c1", "The reservoir is 6 m deep.", ["e1"])]),
      net: {
        ...emptyNet,
        parameters: ["a", "b", "c", "d", "e"].map((name) =>
          parameter(name, "6"),
        ),
      },
    });
    expect(result.values[0]?.idleIn).toHaveLength(5);
    expect(renderNetBlock(result).split("\n")).toContain(
      '- "6 m" (c1): only in parameter `a`, `b`, `c` or 2 more, which nothing seems to read yet',
    );
  });

  test("a value in an unread parameter and a metric that reads no state names both", () => {
    const result = block({
      state: reservoir([claim("c1", "The reservoir is 6 m deep.", ["e1"])]),
      net: {
        ...emptyNet,
        parameters: [parameter("depth", "6")],
        metrics: [metric("Depth", "return 6;")],
      },
    });
    expect(renderNetBlock(result).split("\n")).toContain(
      '- "6 m" (c1): only in parameter `depth` or metric "Depth", none of which seems to be read or to read state yet',
    );
  });

  test("an unread parameter overridden in a scenario is named once", () => {
    const result = block({
      state: stopsAt,
      net: {
        ...emptyNet,
        parameters: [parameter("cut_out", "5.4")],
        scenarios: [scenario({ parameterOverrides: { "p-cut_out": "5.4" } })],
      },
    });
    expect(result.values[0]?.idleIn).toEqual([
      { kind: "parameter", name: "cut_out" },
    ]);
  });

  test("a value in a parameter only a metric reads is held when the metric reads state", () => {
    const net = (code: string): NetStructure => ({
      ...emptyNet,
      parameters: [parameter("cut_out", "5.4")],
      metrics: [metric("MarginToCutOut", code)],
    });
    expect(
      quotes(
        block({
          state: stopsAt,
          net: net(
            "return parameters.cut_out - state.places.Level.tokens[0].level;",
          ),
        }),
      ),
    ).toEqual([]);
    const unread = block({
      state: stopsAt,
      net: net("return parameters.cut_out;"),
    });
    expect(unread.values).toEqual([
      {
        quote: "5.4 m",
        claim: "c1",
        idleIn: [{ kind: "parameter", name: "cut_out" }],
      },
    ]);
    expect(unread.idleParameters).toEqual(["cut_out"]);
    expect(unread.idleMetrics).toEqual(["MarginToCutOut"]);
  });

  test("a range is placed in an unread parameter only when both its ends are", () => {
    const state = reservoir([
      claim("c1", "Reroute adds 8–14 hours.", ["e2"]),
      claim("c2", "The product must stay at 2–8 °C.", ["e1"]),
    ]);
    const result = block({
      state,
      net: {
        ...emptyNet,
        parameters: [
          parameter("extra_hours_lower", "8"),
          parameter("extra_hours_upper", "14"),
        ],
      },
    });
    expect(
      result.values.map(({ quote, idleIn }) => [
        quote,
        idleIn.map(({ name }) => name),
      ]),
    ).toEqual([
      ["2–8 °C", []],
      ["8–14 hours", ["extra_hours_lower"]],
    ]);
  });

  test("a value written in a metric that reads no state is listed, naming the metric", () => {
    const result = block({
      state: stopsAt,
      net: { ...emptyNet, metrics: [metric("CutOut", "return 5.4;")] },
    });
    expect(result.values).toEqual([
      {
        quote: "5.4 m",
        claim: "c1",
        idleIn: [{ kind: "metric", name: "CutOut" }],
      },
    ]);
  });

  test("a parameter read only by an initial state is read; an override alone reads nothing", () => {
    const result = block({
      state: ledger({}),
      net: {
        ...emptyNet,
        places: [place("p1", "FreeAgents")],
        parameters: [parameter("agents", "6"), parameter("spare", "2")],
        scenarios: [
          scenario({
            scenarioParameters: [
              { id: "sp1", name: "agents", type: "integer", default: 7 },
            ],
            parameterOverrides: {
              "p-agents": "scenario.agents",
              "p-spare": "3",
            },
            initialState: {
              type: "per_place",
              content: { p1: "parameters.agents" },
            },
          }),
        ],
      },
    });
    expect(result.idleParameters).toEqual(["spare"]);
    expect(result.layers?.readParameters).toBe(1);
    expect(result.layers?.initialStates).toBe(1);
  });

  test("a parameter only an override of a read parameter reads is read, its value held", () => {
    const result = block({
      state: reservoir([claim("c1", "The pump cuts out at 5.4 m.", ["e2"])]),
      net: {
        ...emptyNet,
        parameters: [
          parameter("base_level", "5.4"),
          parameter("active_level", "0"),
        ],
        transitions: [
          transition("t1", "Stop", {
            lambdaCode:
              "return input.Level[0].level >= parameters.active_level;",
          }),
        ],
        scenarios: [
          scenario({
            parameterOverrides: { "p-active_level": "parameters.base_level" },
          }),
        ],
      },
    });
    expect(result.values).toEqual([]);
    expect(result.idleParameters).toEqual([]);
    expect(result.layers?.readParameters).toBe(2);
  });

  test("reads through overrides are followed until nothing more is read, across scenarios", () => {
    const result = block({
      state: ledger({}),
      net: {
        ...emptyNet,
        parameters: ["a", "b", "c", "d", "unread", "spare"].map((name) =>
          parameter(name, "1"),
        ),
        transitions: [
          transition("t1", "Fire", { lambdaCode: "return parameters.a > 0;" }),
        ],
        scenarios: [
          scenario({
            id: "s1",
            parameterOverrides: {
              "p-a": "parameters.b * 2",
              "p-unread": "parameters.spare",
            },
          }),
          scenario({
            id: "s2",
            parameterOverrides: { "p-b": "parameters.c + parameters.d" },
          }),
        ],
      },
    });
    expect(result.idleParameters).toEqual(["unread", "spare"]);
    expect(result.layers?.readParameters).toBe(4);
  });

  test("an override of a parameter nothing reads keeps its numbers among the unread", () => {
    const result = block({
      state: reservoir([claim("c1", "The pump cuts out at 7.5 m.", ["e2"])]),
      net: {
        ...emptyNet,
        parameters: [parameter("spare", "1"), parameter("other", "2")],
        scenarios: [
          scenario({
            parameterOverrides: { "p-spare": "parameters.other + 7.5" },
          }),
        ],
      },
    });
    expect(result.values).toEqual([
      {
        quote: "7.5 m",
        claim: "c1",
        idleIn: [{ kind: "parameter", name: "spare" }],
      },
    ]);
    expect(result.idleParameters).toEqual(["spare", "other"]);
  });

  test("a scenario parameter's value is held when it reaches a parameter something reads", () => {
    const state = reservoir([
      claim("c1", "Calls take 6 minutes.", ["e2"]),
      claim("c2", "Calls take 9 minutes on Mondays.", ["e2"]),
    ]);
    const net = (lambdaCode: string): NetStructure => ({
      ...emptyNet,
      parameters: [parameter("handle", "360")],
      transitions: [transition("t1", "Finish", { lambdaCode })],
      scenarios: [
        scenario({
          scenarioParameters: [
            { id: "sp1", name: "monday_handle", type: "real", default: 540 },
          ],
          parameterOverrides: { "p-handle": "scenario.monday_handle" },
        }),
      ],
    });
    expect(
      quotes(block({ state, net: net("return 1 / parameters.handle;") })),
    ).toEqual([]);
    expect(
      block({ state, net: net("return 1;") }).values.map(
        ({ quote, idleIn }) => [quote, idleIn.map(({ name }) => name)],
      ),
    ).toEqual([
      ["9 minutes", ["monday_handle"]],
      ["6 minutes", ["handle"]],
    ]);
  });

  test.each([
    ["Calls come in at 50 an hour.", "72"],
    ["Deliveries arrive 6 a day.", "14400"],
  ])(
    "a rate written with an article, %s, held as the interval between in a parameter a guard reads, is not listed",
    (message, interval) => {
      const result = block({
        state: ledger({}),
        net: {
          ...emptyNet,
          parameters: [parameter("interval", interval)],
          transitions: [
            transition("t1", "Arrive", {
              lambdaCode: "return 1 / parameters.interval;",
            }),
          ],
        },
        message,
      });
      expect(renderNetBlock(result).split("\n").slice(1)).toEqual([]);
    },
  );

  test("a value held in a guard or a kernel is not listed", () => {
    const result = block({
      state: reservoir([
        claim("c1", "Pump starts at 3.5 m.", ["e2"]),
        claim("c2", "Each start adds 0.2 m.", ["e1"]),
      ]),
      net: {
        ...emptyNet,
        transitions: [
          transition("t1", "Start", {
            lambdaCode: "return tokens.Level[0].level < 3.5;",
            transitionKernelCode: "return { level: level + 0.2 };",
          }),
        ],
      },
    });
    expect(quotes(result)).toEqual([]);
  });

  test("a value only in a description is listed, with the claim it comes from", () => {
    const result = block({
      state: reservoir([claim("c1", "Level arrives every 5 minutes.", ["e1"])]),
      net: {
        ...emptyNet,
        places: [place("p1", "ReceivedLevel", "Updated every 5 minutes.")],
      },
    });
    expect(result.values).toEqual([
      { quote: "every 5 minutes", claim: "c1", idleIn: [] },
    ]);
  });

  test("a decimal quantity held where a guard reads it is not listed", () => {
    const result = block({
      state: ledger({}),
      net: {
        ...emptyNet,
        parameters: [parameter("pipe_length", "5.25")],
        transitions: [
          transition("t1", "Fill", {
            lambdaCode: "return input.Pipe[0].metres < parameters.pipe_length;",
          }),
        ],
      },
      message: "The pipe is 5.25 m long.",
    });
    expect(quotes(result)).toEqual([]);
  });

  test("a hedged decimal quantity held where a guard reads it is not listed", () => {
    const result = block({
      state: ledger({}),
      net: {
        ...emptyNet,
        parameters: [parameter("level", "5.25")],
        transitions: [
          transition("t1", "Spill", {
            lambdaCode: "return input.Tank[0].metres > parameters.level;",
          }),
        ],
      },
      message: "The level is about 5.25 m.",
    });
    expect(quotes(result)).toEqual([]);
  });

  test.each([
    ["It costs about 2.50 dollars.", "2.5"],
    ["It costs around 3.75 euros.", "3.75"],
    ["About 9.99 USD.", "9.99"],
    ["The pipe is about 5.25 feet long.", "5.25"],
    ["Around 2.50 miles away.", "2.5"],
    ["About 3.75 gallons go in.", "3.75"],
    ["It sells at 2.50 dollars.", "2.5"],
    ["Prices start from 3.75 euros.", "3.75"],
    ["It grows by 5.25 feet.", "5.25"],
    ["About 2.50 per unit.", "2.5"],
    ["About 2.50 (dollars).", "2.5"],
    ["The level is about 5.25, then it spills.", "5.25"],
    ["The level is about 5.25.", "5.25"],
  ])(
    "a dot-form number held as a decimal where a guard reads it is not listed: %s",
    (message, held) => {
      const result = block({
        state: ledger({}),
        net: {
          ...emptyNet,
          parameters: [parameter("amount", held)],
          transitions: [
            transition("t1", "Spend", {
              lambdaCode: "return input.Stock[0].amount > parameters.amount;",
            }),
          ],
        },
        message,
      });
      expect(quotes(result)).toEqual([]);
    },
  );

  test.each(["16.5", "990"])(
    "a dot-form clock time held as %s where a guard reads it is not listed",
    (held) => {
      const result = block({
        state: ledger({}),
        net: {
          ...emptyNet,
          parameters: [parameter("closing", held)],
          transitions: [
            transition("t1", "Close", {
              lambdaCode: "return input.Clock[0].time > parameters.closing;",
            }),
          ],
        },
        message: "The shop closes at 16.30.",
      });
      expect(quotes(result)).toEqual([]);
    },
  );

  test.each([
    ["We leave at 9.15 tomorrow.", "9.25"],
    ["We leave at 9.15 tonight.", "9.25"],
    ["We leave at 16.30 today.", "16.5"],
    ["It opens at 9.30 tomorrow.", "9.5"],
    ["Shift ends 16.30 tomorrow.", "16.5"],
  ])(
    "a dot-form clock time before a day word, held in hours where a guard reads it, is not listed: %s",
    (message, held) => {
      const result = block({
        state: ledger({}),
        net: {
          ...emptyNet,
          parameters: [parameter("time", held)],
          transitions: [
            transition("t1", "Go", {
              lambdaCode: "return input.Clock[0].time > parameters.time;",
            }),
          ],
        },
        message,
      });
      expect(quotes(result)).toEqual([]);
    },
  );

  test("midnight written as 24:00, held in minutes where a guard reads it, is not listed", () => {
    const result = block({
      state: ledger({}),
      net: {
        ...emptyNet,
        parameters: [parameter("closing", "1440")],
        transitions: [
          transition("t1", "Close", {
            lambdaCode: "return input.Clock.length > parameters.closing;",
          }),
        ],
      },
      message: "The shop closes at 24:00.",
    });
    expect(quotes(result)).toEqual([]);
  });

  test("a dot-form number whose minutes no clock shows is not held as minutes", () => {
    const result = block({
      state: ledger({}),
      net: {
        ...emptyNet,
        parameters: [parameter("rate", "75")],
        transitions: [
          transition("t1", "Fill", {
            lambdaCode: "return input.Tank[0].level > parameters.rate;",
          }),
        ],
      },
      message: "The rate is about 0.75.",
    });
    expect(quotes(result)).toEqual(["about 0.75"]);
  });

  test("a duration given in minutes and held in seconds is not listed", () => {
    const result = block({
      state: reservoir([
        claim("c1", "Comms fail is raised after 30 minutes.", ["e1"]),
      ]),
      net: {
        ...emptyNet,
        transitions: [
          transition("t1", "CommsFail", {
            lambdaCode: "return tokens.Age[0].seconds >= 1800; // half an hour",
          }),
        ],
      },
    });
    expect(quotes(result)).toEqual([]);
  });

  test("a value in a comment in code is not held", () => {
    const result = block({
      state: reservoir([claim("c1", "The weir is at 5.8 m.", ["e1"])]),
      net: {
        ...emptyNet,
        transitions: [
          transition("t1", "Overflow", {
            lambdaCode: "// weir at 5.8 m\nreturn false;",
          }),
        ],
      },
    });
    expect(quotes(result)).toEqual(["5.8 m"]);
  });

  test("the message's values come first, then claims' newest first, each once", () => {
    const result = block({
      state: reservoir([
        claim("c1", "The weir is at 5.8 m.", ["e1"]),
        claim("c2", "Pump starts at 3.5 m.", ["e2"]),
      ]),
      net: emptyNet,
      message: "The float switch is at 5.7 m, below the weir at 5.8 m.",
    });
    expect(quotes(result)).toEqual(["5.7 m", "5.8 m", "3.5 m"]);
    expect(result.values.map(({ claim: from }) => from)).toEqual([
      null,
      null,
      "c2",
    ]);
  });

  test("quotes from one source that give the same numbers take one line, the first", () => {
    const result = block({
      state: reservoir([
        claim("c1", "About 30 calls an hour, so 30 calls an hour on average.", [
          "e1",
        ]),
      ]),
      net: emptyNet,
      message: "About 50 calls an hour, so 50 calls an hour on average.",
    });
    expect(
      result.values.map(({ quote, claim: from }) => [quote, from]),
    ).toEqual([
      ["About 50 calls an hour", null],
      ["About 30 calls an hour", "c1"],
    ]);
  });

  test("a repeated quote takes the rate after its first appearance, so it is one value", () => {
    const result = block({
      state: ledger({}),
      net: undefined,
      message: "It rose 5 m per hour and then 5 m in total.",
    });
    expect(quotes(result)).toEqual(["5 m per hour"]);
    expect(renderNetBlock(result)).toBe(
      "The net so far: none yet; 1 value and 0 entities wait for one.",
    );
  });

  test("claims about a case, the purpose or the appetite give no values", () => {
    const state = ledger({
      entities: [
        entity("e1", "Reservoir level", "resource"),
        entity("e2", "2 July overflow", "case"),
        entity("e3", "Interview appetite", "appetite"),
      ],
      claims: [
        claim("c1", "Level sat at 5.2 m before the overflow.", ["e1", "e2"]),
        claim("c2", "About 20 minutes for this interview.", ["e3"]),
      ],
    });
    expect(quotes(block({ state, net: emptyNet }))).toEqual([]);
  });
});

describe("parameters nothing reads and metrics that read no state", () => {
  test("are listed by name, after the values", () => {
    const net: NetStructure = {
      ...emptyNet,
      parameters: [
        parameter("cut_out", "5.4"),
        parameter("starts_per_hour", "6"),
        parameter("fire_reserve", "1.5"),
      ],
      transitions: [
        transition("t1", "Stop", {
          lambdaCode: "return input.Level[0].level >= parameters.cut_out;",
          transitionKernelCode:
            "const { fire_reserve: reserve } = parameters; return { Level: [{ level: reserve }] };",
        }),
      ],
      metrics: [
        metric("Level", "return state.places.Level.tokens[0].level;"),
        metric("Target", "return 54;"),
        metric("StartsAllowed", "return parameters.starts_per_hour;"),
      ],
    };
    const result = block({ state: ledger({}), net });
    expect(result.idleParameters).toEqual(["starts_per_hour"]);
    expect(result.idleMetrics).toEqual(["Target", "StartsAllowed"]);
    expect(renderNetBlock(result)).toBe(
      [
        "The net so far: 0 places · 1 transition · 0 types · 0 equations · 3 parameters (2 read) · 3 metrics · 0 scenarios · no initial state set",
        "Parameters nothing seems to read yet: `starts_per_hour`",
        'Metrics that seem to read no state yet: "Target", "StartsAllowed"',
      ].join("\n"),
    );
  });
});

describe("entities the net may have no element for", () => {
  test("an entity a reflection anchors to a net element through its claim is not listed", () => {
    const state = ledger({
      entities: [entity("e1", "Booster station", "location")],
      claims: [
        claim("c1", "Only the booster station feeds Hillcrest.", ["e1"]),
      ],
      reflections: [
        {
          address: "r1",
          text: "The inflow transition carries the booster station's supply.",
          netElements: [{ id: "t1" }],
          claims: ["c1"],
          turn: "u1",
        },
      ],
    });
    const net = { ...emptyNet, transitions: [transition("t1", "Inflow")] };
    expect(ids(block({ state, net }))).toEqual([]);
  });

  test("a reflection naming an element by the id the model wrote anchors its entity, the net holding the stored id", () => {
    const state = ledger({
      entities: [
        entity("e1", "Booster station", "location"),
        entity("e2", "Hillcrest supply", "flow"),
      ],
      claims: [
        claim("c1", "Only the booster station feeds Hillcrest.", ["e1"]),
        claim("c2", "Hillcrest draws from the main.", ["e2"]),
      ],
      reflections: [
        {
          address: "r1",
          text: "The inflow transition carries the booster station's supply.",
          netElements: [{ id: "t-inflow" }],
          claims: ["c1"],
          turn: "u1",
        },
        {
          address: "r2",
          text: "The arc from the main carries Hillcrest's draw.",
          netElements: [{ id: "$A_place:p-main___t-inflow" }],
          claims: ["c2"],
          turn: "u1",
        },
      ],
    });
    const net = {
      ...emptyNet,
      places: [place(toPetrinautId("p-main"), "Main")],
      transitions: [
        {
          ...transition(toPetrinautId("t-inflow"), "Inflow"),
          inputArcs: [
            {
              placeId: toPetrinautId("p-main"),
              weight: 1,
              type: "standard" as const,
            },
          ],
        },
      ],
    };
    expect(ids(block({ state, net }))).toEqual([]);
  });

  test("a reflection naming the entity directly does not anchor it", () => {
    const state = ledger({
      entities: [entity("e1", "Standby pump", "resource")],
      reflections: [
        {
          address: "r1",
          text: "Standby switching is not yet executable.",
          netElements: [{ id: "t1" }],
          entities: ["e1"],
          turn: "u1",
        },
      ],
    });
    const net = { ...emptyNet, transitions: [transition("t1", "Inflow")] };
    expect(ids(block({ state, net }))).toEqual(["e1"]);
  });

  test("a reflection reaching the entity only through an open claim or a claim about a case does not anchor it", () => {
    const state = ledger({
      entities: [
        entity("e1", "Quarantine", "activity"),
        entity("e2", "Comms loss", "event"),
        entity("e3", "2 July overflow", "case"),
      ],
      claims: [
        claim("c1", "The shipment was quarantined on arrival.", ["e1", "e3"]),
        {
          ...claim("c2", "Unasked: how often comms drop.", ["e2"]),
          status: "open",
        },
      ],
      reflections: [
        {
          address: "r1",
          text: "Arrival is recorded; quarantine and comms loss are not modelled yet.",
          netElements: [{ id: "t1" }],
          claims: ["c1", "c2"],
          turn: "u1",
        },
      ],
    });
    const net = { ...emptyNet, transitions: [transition("t1", "Arrival")] };
    expect(ids(block({ state, net }))).toEqual(["e2", "e1"]);
  });

  test("an entity an element is named after is not listed", () => {
    const state = ledger({
      entities: [
        entity("e1", "Pump", "activity"),
        entity("e2", "Cut-out levels", "lever"),
      ],
    });
    const net = {
      ...emptyNet,
      transitions: [transition("t1", "StartDutyPump")],
      parameters: [parameter("cut_out_level", "5.4")],
    };
    expect(ids(block({ state, net }))).toEqual([]);
  });

  test("an entity a numbered element is named after is not listed", () => {
    const state = ledger({ entities: [entity("e1", "Tank 3", "resource")] });
    const net = { ...emptyNet, places: [place("p3", "Tank3")] };
    expect(ids(block({ state, net }))).toEqual([]);
  });

  test("an entity an element with a digit after a letter is named after is not listed, the digit written either way", () => {
    const state = ledger({
      entities: [
        entity("e1", "CO2 level", "resource"),
        entity("e2", "Tank 3 depth", "lever"),
      ],
    });
    const net = {
      ...emptyNet,
      parameters: [parameter("co2_level", "7"), parameter("tank3_depth", "3")],
    };
    expect(ids(block({ state, net }))).toEqual([]);
  });

  test("the person and their organisation, and framing, scope and case entities, are not listed", () => {
    const state = ledger({
      entities: [
        entity("e1", "Gwen Pryce", "actor"),
        entity("e2", "Afon Valley Water", "actor"),
        entity("e3", "Stop the overflows", "purpose"),
        entity("e4", "Summer nights", "horizon"),
        entity("e5", "2 July overflow", "case"),
        entity("e6", "Control room", "actor"),
      ],
    });
    const result = block({
      state,
      net: emptyNet,
      introductions: [
        "I'm Gwen Pryce, network operations engineer at Afon Valley Water.",
      ],
    });
    expect(ids(result)).toEqual(["e6"]);
  });

  test("each says what it would usually become, newest first", () => {
    const state = ledger({
      entities: [
        entity("e1", "Agents on shift", "lever"),
        entity("e2", "Waiting time", "metric"),
        entity("e3", "Calls", "thing"),
      ],
    });
    expect(renderNetBlock(block({ state, net: emptyNet }))).toBe(
      [
        "The net so far: 0 places · 0 transitions · 0 types · 0 equations · 0 parameters · 0 metrics · 0 scenarios · no initial state set",
        "Entities that may have no net element yet:",
        "- e3 Calls (thing): usually a type",
        "- e2 Waiting time (metric): usually a metric",
        "- e1 Agents on shift (lever): usually a parameter",
      ].join("\n"),
    );
  });
});

describe("renderNetBlock", () => {
  test("before a first net, one line counts what waits for one", () => {
    const result = block({
      state: reservoir([claim("c1", "Pump stops at 5.4 m.", ["e2"])]),
      net: undefined,
      message: "It starts again at 3.5 m.",
    });
    expect(renderNetBlock(result)).toBe(
      "The net so far: none yet; 2 values and 2 entities wait for one.",
    );
  });

  test("shows the layers and the initial state", () => {
    const net: NetStructure = {
      ...emptyNet,
      places: [place("p1", "Level")],
      scenarios: [
        {
          id: "s1",
          name: "Baseline",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: { type: "per_place", content: { p1: "3" } },
        },
      ],
    };
    expect(renderNetBlock(block({ state: ledger({}), net }))).toBe(
      "The net so far: 1 place · 0 transitions · 0 types · 0 equations · 0 parameters · 0 metrics · 1 scenario · initial state set in 1 scenario",
    );
  });

  test("shares eight lines among values, parameters, metrics and entities, and says how many more", () => {
    const state = ledger({
      entities: Array.from({ length: 4 }, (_, index) =>
        entity(`e${index + 1}`, `Machine ${index + 1}`, "resource"),
      ),
      claims: Array.from({ length: 4 }, (_, index) =>
        claim(`c${index + 1}`, `It runs for ${index + 2} hours.`, ["e1"]),
      ),
    });
    const net: NetStructure = {
      ...emptyNet,
      parameters: Array.from({ length: 4 }, (_, index) =>
        parameter(`spare_${index + 1}`, "1"),
      ),
      metrics: Array.from({ length: 4 }, (_, index) =>
        metric(`Constant${index + 1}`, "return 1;"),
      ),
    };
    const lines = renderNetBlock(block({ state, net })).split("\n");
    expect(lines).toEqual([
      "The net so far: 0 places · 0 transitions · 0 types · 0 equations · 4 parameters (0 read) · 4 metrics · 0 scenarios · no initial state set",
      "Values that may be in no guard, kernel, rate, equation, metric or initial state yet, nor in a parameter one of them reads:",
      '- "for 5 hours" (c4)',
      '- "for 4 hours" (c3)',
      "- and 2 more",
      "Parameters nothing seems to read yet: `spare_1`, `spare_2`, and 2 more",
      'Metrics that seem to read no state yet: "Constant1", "Constant2", and 2 more',
      "Entities that may have no net element yet:",
      "- e4 Machine 4 (resource): usually a place",
      "- e3 Machine 3 (resource): usually a place",
      "- and 2 more",
    ]);
  });

  test("shows at most eight values and entities in all, and says how many more", () => {
    const state = ledger({
      entities: Array.from({ length: 7 }, (_, index) =>
        entity(`e${index + 1}`, `Machine ${index + 1}`, "resource"),
      ),
      claims: Array.from({ length: 7 }, (_, index) =>
        claim(`c${index + 1}`, `It runs for ${index + 2} hours.`, ["e1"]),
      ),
    });
    const lines = renderNetBlock(block({ state, net: emptyNet })).split("\n");
    expect(
      lines.filter((line) => line.startsWith("- ") && !line.includes("more")),
    ).toHaveLength(8);
    expect(lines).toContain("- and 3 more");
    expect(lines.at(-1)).toBe("- and 3 more");
    expect(lines.length).toBeLessThanOrEqual(13);
  });
});

describe("a net past the hint's limits", () => {
  test("is measured by every value, array, object and key, and the length of every string and key", () => {
    // The object 1; "a" 1 + 1 and "xy" 1 + 2; "b" 1 + 1, its array 1 and
    // its three items 1 each; "" 1 + 0 and its value 1.
    expect(
      measureValue({ a: "xy", b: [1, null, {}], "": "" }, { upTo: Infinity }),
    ).toBe(14);
    // Empty strings, keys and containers count, as reading them costs: the
    // object, ten keys of two characters and ninety of three, each with an
    // empty value.
    expect(
      measureValue(
        Object.fromEntries(
          Array.from({ length: 100 }, (_, index) => [`k${index}`, ""]),
        ),
        { upTo: Infinity },
      ),
    ).toBe(1 + 10 * (1 + 2) + 90 * (1 + 3) + 100);
    expect(measureValue([[], [], []], { upTo: Infinity })).toBe(4);
  });

  test("counts its elements and scenarios once its size is within the limit", () => {
    const net: NetStructure = {
      ...emptyNet,
      places: [place("p1", "Level"), place("p2", "Pump")],
      parameters: [parameter("rate", "5")],
      scenarios: [scenario({})],
    };
    const size = measureNet(net);
    expect(size.counts).toEqual({ elements: 4, scenarios: 1 });
    expect(size.size).toBe(measureValue(net, { upTo: Infinity }));
    expect(size.size).toBeLessThan(captureHintMaxNetSize);
    expect(pastNetLimits(size)).toBe(false);
  });

  test("measures only until past the limit, and then counts nothing else", () => {
    const net: NetStructure = {
      ...emptyNet,
      places: Array.from({ length: 1_000 }, (_, index) =>
        place(`p${index}`, `Place${index}`, "x".repeat(1_000)),
      ),
    };
    const size = measureNet(net);
    expect(size.size).toBeGreaterThan(captureHintMaxNetSize);
    expect(size.size).toBeLessThan(captureHintMaxNetSize + 1_100);
    expect(size.counts).toBeUndefined();
    expect(pastNetLimits(size)).toBe(true);
  });

  test("is one line saying it was not read, and why", () => {
    expect(
      renderUnreadNet({
        size: 4_000,
        counts: { elements: 1_500, scenarios: 2 },
      }),
    ).toBe(
      "The net so far: not read here, being past what this hint reads (1500 elements of at most 1000, 4000 values, keys and characters of text, 2 scenarios); no value or entity was compared with it.",
    );
    expect(
      renderUnreadNet({ size: captureHintMaxNetSize + 1, counts: undefined }),
    ).toBe(
      `The net so far: not read here, being past what this hint reads (more than ${captureHintMaxNetSize} values, keys and characters of text); no value or entity was compared with it.`,
    );
  });
});
