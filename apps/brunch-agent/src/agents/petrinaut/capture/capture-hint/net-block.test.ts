import { describe, expect, test } from "vitest";

import {
  readNetBlockFrom,
  renderNetBlock,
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
  variableName: name.replace(/\s+/g, "_"),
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

describe("values the net may not hold", () => {
  test("a value held in a parameter is not listed", () => {
    const result = block({
      state: reservoir([claim("c1", "Pump stops at 5.4 m.", ["e2"])]),
      net: { ...emptyNet, parameters: [parameter("cut out", "5.4")] },
    });
    expect(quotes(result)).toEqual([]);
  });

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
        places: [place("p1", "Received level", "Updated every 5 minutes.")],
      },
    });
    expect(result.values).toEqual([{ quote: "every 5 minutes", claim: "c1" }]);
  });

  test("a duration given in minutes and held in seconds is not listed", () => {
    const result = block({
      state: reservoir([
        claim("c1", "Comms fail is raised after 30 minutes.", ["e1"]),
      ]),
      net: {
        ...emptyNet,
        transitions: [
          transition("t1", "Comms fail", {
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
    expect(result.values).toEqual([
      { quote: "5.7 m", claim: null },
      { quote: "5.8 m", claim: null },
      { quote: "3.5 m", claim: "c2" },
    ]);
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
      transitions: [transition("t1", "Start duty pump")],
      parameters: [parameter("cut out level", "5.4")],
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
