import { fc } from "@fast-check/vitest";
import { ul } from "md-pen";
import * as v from "valibot";
import { describe, expect, test, vi } from "vitest";

import { ledgerAppendSchema } from "./append";
import { foldCommits, prepareAppend } from "./commits";
import { claimEdges, claimSchema, type ClaimEdge } from "./elicitation/claims";
import { latestTurnChanges } from "./latest-turn-changes";
import {
  projectLedger,
  renderLedgerMarkdown,
  type ProjectedClaim,
} from "./projection";
import { compileClaims } from "./projection/compile-claims";
import { traceLedger } from "./trace";

import type { LedgerHistoryMessage } from "./commits";
import type { ClaimRecord } from "./projection/records";

type Edges = Partial<Record<ClaimEdge, string[]>>;
type ClaimFields = Partial<
  Pick<ClaimRecord, ClaimEdge | "origin" | "status" | "entities">
>;
type Step = readonly [text: string, fields?: ClaimFields];

const user = (id: string): LedgerHistoryMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text: id }],
});

/** Commits each step in a turn of its own, as the tool does: `c1` in `turn-1`. */
const interview = (steps: readonly Step[]) => {
  const messages: LedgerHistoryMessage[] = [];
  const commit = (toolCallId: string, entries: unknown[]) => {
    const call = {
      type: "dynamic-tool",
      toolName: "ledger_commit",
      toolCallId,
      input: { entries },
    };
    const reply = (part: object): LedgerHistoryMessage => ({
      id: `reply-${toolCallId}`,
      role: "assistant",
      parts: [part],
    });
    const output = prepareAppend({
      history: {
        messages: [...messages, reply({ ...call, state: "input-available" })],
      },
      toolCallId,
      entries: v.parse(ledgerAppendSchema, { entries }).entries,
    });
    if (output.status === "refused") throw new Error(output.message);
    messages.push(reply({ ...call, state: "output-available", output }));
    return output;
  };
  messages.push(user("turn-0"));
  commit("entities", [
    ["entity/create", { name: "Calls", kind: "thing" }],
    ["entity/create", { name: "Transfers", kind: "thing" }],
  ]);
  const receipts = steps.map(([text, fields = {}], index) => {
    messages.push(user(`turn-${index + 1}`));
    return commit(`commit-${index + 1}`, [
      [
        "claim/create",
        {
          text,
          entities: ["e1"],
          origin: "stated",
          status: "confirmed",
          ...fields,
        },
      ],
    ]);
  });
  const { state, rejected } = foldCommits({ messages });
  expect(rejected).toEqual([]);
  const projection = projectLedger(state);
  return {
    messages,
    state,
    projection,
    markdown: renderLedgerMarkdown(projection),
    receipt: receipts.at(-1),
  };
};

/** `c1(c2)` for a claim with one nested beneath it. */
const outline = ({ record, stale, refinements }: ProjectedClaim): string =>
  `${record.address}${stale.length > 0 ? " stale" : ""}${
    refinements.length > 0 ? `(${refinements.map(outline).join(" ")})` : ""
  }`;

const read = ({
  projection,
  markdown,
  receipt,
}: ReturnType<typeof interview>) => {
  const [about = "", questions = ""] = markdown.split("## Open questions");
  const taggedIn = (text: string) =>
    [...text.matchAll(/`(c\d+)`$/gm)].map(([, address]) => address);
  const entities = projection.sections.flatMap(({ kinds }) =>
    kinds.flatMap((kind) => kind.entities),
  );
  const seen = {
    stands: entities.map(({ claims }) => claims.map(outline).join(" ")),
    questions: projection.questions.map(
      ({ kind, claims, candidates }) =>
        `${kind} ${claims.map(outline).join(" ")}${candidates
          .map((claim) => ` + ${outline(claim)}`)
          .join("")}`,
    ),
  };
  // Lines ending in a claim's ID name the same claims in the same order.
  const addressesIn = (outlines: string[]) =>
    outlines.flatMap((text) => text.match(/c\d+/g) ?? []);
  expect(taggedIn(about)).toEqual(addressesIn(seen.stands));
  expect(taggedIn(questions)).toEqual(
    addressesIn(seen.questions.map((text) => text.replace(/^\w+/, ""))),
  );
  expect(receipt?.openQuestions).toBe(seen.questions.length);
  return {
    stands: seen.stands.join(" | ").replace(/ \| $/, ""),
    questions: seen.questions,
    notes: receipt?.notes ?? [],
  };
};

const historyOf = (result: ReturnType<typeof interview>, address: string) => {
  const record = result.state.claims.find((claim) => claim.address === address);
  return record
    ? compileClaims(result.state.claims)
        .historyOf(record)
        .map((earlier) => `${earlier.by} ${earlier.record.address}`)
    : [];
};

const turnsBehind = (result: ReturnType<typeof interview>, address: string) =>
  traceLedger(result.state, { records: [address] })
    .turns.map(({ id }) => id)
    .filter((id) => id !== "turn-0");

const replacedIn = (result: ReturnType<typeof interview>) =>
  traceLedger(result.state, {
    records: result.state.claims.map(({ address }) => address),
  }).superseded;

const tentative = { status: "tentative" } as const;
const proposed = { origin: "inferred", status: "tentative" } as const;
const both = ["c1", "c2"];

const row1: Step[] = [
  ["45/hr", tentative],
  ["50/hr", { supersedes: ["c1"] }],
];
const row3: Step[] = [["45/hr"], ["52/hr", { contradicts: ["c1"] }]];

describe("claims that are replaced or contradicted", () => {
  test("row 1: a superseded claim leaves the map", () => {
    const result = interview(row1);
    expect(read(result)).toEqual({ stands: "c2", questions: [], notes: [] });
    expect(result.markdown).not.toContain("45/hr");
  });

  test("row 2: a chain keeps its history", () => {
    const result = interview([...row1, ["52/hr", { supersedes: ["c2"] }]]);
    expect(read(result)).toEqual({ stands: "c3", questions: [], notes: [] });
    expect(historyOf(result, "c3")).toEqual(["superseded c1", "superseded c2"]);
  });

  test("row 3: contradicting claims are one question and neither stands", () => {
    expect(read(interview(row3))).toEqual({
      stands: "",
      questions: ["conflict c1 c2"],
      notes: [],
    });
  });

  test("row 4: superseding one side leaves the other standing", () => {
    const result = interview([
      ...row3,
      ["45 was last year", { supersedes: ["c1"] }],
    ]);
    expect(read(result)).toEqual({ stands: "c2 c3", questions: [], notes: [] });
  });
});

const row5: Step[] = [
  ...row3,
  ["45 external + 7 transfers = 52", { ...proposed, reconciles: both }],
];
/** Row 3's conflict, settled by a confirmed `c3`. */
const settled: Step[] = [
  ...row3,
  ["45 external + 7 transfers = 52", { reconciles: both }],
];
const reopened =
  "c1 and c2 are now in conflict: c2's contradiction of c1 is no longer reconciled.";

describe("claims that reconcile a contradiction", () => {
  test("row 5: a tentative account is proposed under the conflict", () => {
    const result = interview(row5);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["conflict c1 c2 + c3"],
      notes: [],
    });
    expect(replacedIn(result)).toEqual({});
  });

  test("row 6: once confirmed, it stands for both accounts", () => {
    const result = interview([
      ...row5,
      [
        "45 external + 7 transfers = 52",
        { supersedes: ["c3"], reconciles: both },
      ],
    ]);
    expect(read(result)).toEqual({ stands: "c4", questions: [], notes: [] });
    expect(turnsBehind(result, "c4")).toEqual(["turn-1", "turn-2", "turn-4"]);
    expect(historyOf(result, "c4")).toEqual([
      "reconciled c1",
      "reconciled c2",
      "superseded c3",
    ]);
  });

  test("row 7: refuting the proposal leaves the conflict", () => {
    const result = interview([
      ...row5,
      ["there are no transfers", { supersedes: ["c3"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c4",
      questions: ["conflict c1 c2"],
      notes: [],
    });
  });

  test("row 8: replacing a confirmed account with a tentative one opens the conflict again", () => {
    const result = interview([
      ...settled,
      [
        "maybe maintenance calls",
        { ...tentative, supersedes: ["c3"], reconciles: both },
      ],
    ]);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["conflict c1 c2 + c4"],
      notes: [reopened],
    });
  });

  test("row 9: so does replacing it with a question", () => {
    const result = interview([
      ...settled,
      ["why do 45 and 52 differ", { status: "open", supersedes: ["c3"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["conflict c1 c2", "open c4"],
      notes: [reopened],
    });
  });

  const row10: Step[] = [
    ...settled,
    ["transfers are disabled", { contradicts: ["c3"] }],
  ];
  test("row 10: a contested reconciliation keeps its accounts in its history", () => {
    const result = interview(row10);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["conflict c3 c4"],
      notes: [],
    });
    expect(historyOf(result, "c3")).toEqual(["reconciled c1", "reconciled c2"]);
  });

  test("row 11: a later reconciliation stands for the whole chain", () => {
    const result = interview([
      ...row10,
      ["transfers stopped in May", { reconciles: ["c3", "c4"] }],
    ]);
    expect(read(result)).toEqual({ stands: "c5", questions: [], notes: [] });
    expect(historyOf(result, "c5")).toEqual([
      "reconciled c1",
      "reconciled c2",
      "reconciled c3",
      "reconciled c4",
    ]);
    expect(turnsBehind(result, "c5")).toHaveLength(5);
  });

  const row12: Step[] = [
    ...row3,
    ["38/hr", { contradicts: ["c1"] }],
    ["45 external + 7 transfers = 52", { reconciles: both }],
  ];
  test("row 12: a third account conflicts with what the other two stand under", () => {
    expect(read(interview(row12))).toEqual({
      stands: "",
      questions: ["conflict c3 c4"],
      notes: [],
    });
  });

  test("row 13: reconciling that too settles it", () => {
    const result = interview([
      ...row12,
      ["38 was a holiday", { reconciles: ["c3", "c4"] }],
    ]);
    expect(read(result)).toEqual({ stands: "c5", questions: [], notes: [] });
  });

  const row14: Step[] = [...row3, ["38/hr", { contradicts: both }]];
  test("row 14: claims that all disagree are one conflict", () => {
    expect(read(interview(row14)).questions).toEqual(["conflict c1 c2 c3"]);
  });

  test("row 15: superseding one of three leaves the other two in conflict", () => {
    const result = interview([
      ...row14,
      ["38 was a typo", { supersedes: ["c3"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c4",
      questions: ["conflict c1 c2"],
      notes: [],
    });
  });

  test("row 24: two claims can each reconcile the same accounts", () => {
    const result = interview([
      ["48h"],
      ["66h", { contradicts: ["c1"] }],
      ["48h domestic", { reconciles: both }],
      ["66h cross-border", { reconciles: both }],
    ]);
    expect(read(result)).toEqual({ stands: "c3 c4", questions: [], notes: [] });
    expect(replacedIn(result)).toEqual({ c1: ["c3", "c4"], c2: ["c3", "c4"] });
  });

  test("row 25: a reconciliation goes stale when an account is superseded", () => {
    const result = interview([
      ["45/hr"],
      ["52/hr"],
      ["45 external + 7 transfers = 52", { reconciles: both }],
      ["40/hr", { supersedes: ["c1"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c2 c4",
      questions: ["stale c3 stale"],
      notes: [
        "c3 is now stale: it reconciles c1, which was superseded; see c4.",
      ],
    });
  });
});

const row16: Step[] = [
  ["delivery 48h"],
  ["Fridays add 18h", { entities: ["e1", "e2"], refines: ["c1"] }],
];
const row19: Step[] = [
  ["how long do repairs take", { status: "open" }],
  ["pumps take 2 days", { refines: ["c1"] }],
];
const row21: Step[] = [
  ["handling 6m", tentative],
  ["50/hr"],
  [
    "at least 5 agents",
    { ...proposed, status: "confirmed", derivedFrom: both },
  ],
];

describe("claims that rest on others", () => {
  test("row 16: a detail nests under its base, and stands alone where the base is absent", () => {
    expect(read(interview(row16))).toEqual({
      stands: "c1(c2) | c2",
      questions: [],
      notes: [],
    });
  });

  test("row 17: contradicting the base makes the detail stale", () => {
    const result = interview([...row16, ["72h", { contradicts: ["c1"] }]]);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["conflict c1 c3", "stale c2 stale"],
      notes: ["c2 is now stale: it refines c1, which is in a conflict."],
    });
  });

  test("row 18: reconciling the base leaves the detail stale", () => {
    const result = interview([
      ...row16,
      ["72h", { contradicts: ["c1"] }],
      ["48h domestic, 72h abroad", { reconciles: ["c1", "c3"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c4",
      questions: ["stale c2 stale"],
      notes: [],
    });
  });

  test("row 19: a partial answer is shown under its question", () => {
    expect(read(interview(row19))).toEqual({
      stands: "",
      questions: ["open c1(c2)"],
      notes: [],
    });
  });

  test("row 20: superseding the question leaves its partial answer standing", () => {
    const result = interview([
      ...row19,
      ["valves take 1 day", { supersedes: ["c1"] }],
    ]);
    expect(read(result)).toEqual({ stands: "c2 c3", questions: [], notes: [] });
  });

  test("row 21: a derived claim stands beside a tentative premise, each with its own status", () => {
    const result = interview(row21);
    expect(read(result).stands).toBe("c1 c2 c3");
    expect(read(result).questions).toEqual([]);
    expect(result.markdown).toContain("stated \u00b7 tentative `c1`");
    expect(result.markdown).toContain("inferred \u00b7 confirmed `c3`");
  });

  test("row 22: superseding a premise makes the derived claim stale", () => {
    const result = interview([
      ...row21,
      ["handling 9m", { supersedes: ["c1"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c2 c4",
      questions: ["stale c3 stale"],
      notes: [
        "c3 is now stale: it was derived from c1, which was superseded; see c4.",
      ],
    });
  });

  test("row 23: a stale claim in a conflict is shown once, in the conflict", () => {
    const result = interview([
      ["shift 8h"],
      ["160 pallets", { derivedFrom: ["c1"] }],
      ["120 pallets", { contradicts: ["c2"] }],
      ["shift 6h", { supersedes: ["c1"] }],
    ]);
    expect(read(result)).toMatchObject({
      stands: "c4",
      questions: ["conflict c2 stale c3"],
    });
  });
});

describe("accounts that go stale after they were reconciled", () => {
  test("A1: superseding an account's premise makes the reconciling claim stale", () => {
    const result = interview([
      ["8-hour shift"],
      ["160 a shift", { derivedFrom: ["c1"] }],
      ["two lines"],
      ["80 per line", { reconciles: ["c2", "c3"] }],
      ["6-hour shift", { supersedes: ["c1"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c5",
      questions: ["stale c4 stale"],
      notes: [
        "c2 is now stale: it was derived from c1, which was superseded; see c5.",
        "c4 is now stale: it reconciles c2, which is stale.",
      ],
    });
  });

  test("A2: so does superseding an account of an account", () => {
    const result = interview([
      ["45/hr"],
      ["52/hr"],
      ["7 are transfers", { reconciles: both }],
      ["12 agents"],
      ["4 per agent", { reconciles: ["c3", "c4"] }],
      ["40/hr", { supersedes: ["c1"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c2 c6",
      questions: ["stale c5 stale"],
      notes: [
        "c3 is now stale: it reconciles c1, which was superseded; see c6.",
        "c5 is now stale: it reconciles c3, which is stale.",
      ],
    });
  });

  test("A3: an account and its premise can be reconciled together", () => {
    const result = interview([
      ["8-hour shift"],
      ["160 a shift", { derivedFrom: ["c1"] }],
      ["20 an hour", { reconciles: both }],
    ]);
    expect(read(result)).toEqual({ stands: "c3", questions: [], notes: [] });
  });

  const rowA4: Step[] = [
    ["shift 8h"],
    ["160 pallets", { derivedFrom: ["c1"] }],
    ["120 pallets", { contradicts: ["c2"] }],
    ["shift 6h", { supersedes: ["c1"] }],
    ["160 in summer, 120 in winter", { reconciles: ["c2", "c3"] }],
  ];
  test("A4: reconciling an account that is already stale settles nothing", () => {
    expect(read(interview(rowA4))).toEqual({
      stands: "c4",
      questions: ["stale c5 stale"],
      notes: [],
    });
  });

  test("A5: superseding the accounts with the claim that reconciled them settles it", () => {
    const result = interview([
      ...rowA4,
      ["120 all year", { supersedes: ["c2", "c3", "c5"] }],
    ]);
    expect(read(result)).toEqual({ stands: "c4 c6", questions: [], notes: [] });
  });

  const beforeA6: Step[] = [
    ["25 an hour"],
    ["200 a shift", { derivedFrom: ["c1"] }],
    ["8 hours"],
    ["200 in 8 hours", { reconciles: ["c2", "c3"] }],
    ["Line A"],
  ];
  test("A6: a premise reconciled into a conflict makes what was worked out from it stale", () => {
    const result = interview([
      ...beforeA6,
      ["Line A makes 25", { reconciles: ["c1", "c5"] }],
      ["Line A makes 20", { contradicts: ["c1"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["stale c4 stale", "conflict c6 c7"],
      notes: [
        "c2 is now stale: it was derived from c1, which is in a conflict; see c6.",
        "c4 is now stale: it reconciles c2, which is stale.",
      ],
    });
  });

  test("A6 with its last two claims the other way round comes to the same", () => {
    const result = interview([
      ...beforeA6,
      ["Line A makes 20", { contradicts: ["c1"] }],
      ["Line A makes 25", { reconciles: ["c1", "c5"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["stale c4 stale", "conflict c6 c7"],
      notes: [],
    });
  });

  test("A7: contradicting a reconciling claim doesn't make it stale too", () => {
    const result = interview([
      ["8-hour shift"],
      ["160 a shift", { derivedFrom: ["c1"] }],
      ["20 an hour", { reconciles: both }],
      ["15 an hour", { contradicts: ["c3"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["conflict c3 c4"],
      notes: [],
    });
  });

  test("A8: a premise that was an open question counts no longer once it is reconciled", () => {
    const result = interview([
      ["how long is a shift", { status: "open" }],
      ["160 a shift", { derivedFrom: ["c1"] }],
      ["two lines"],
      ["80 per line", { reconciles: ["c2", "c3"] }],
      ["8 hours on Mondays"],
      ["8-hour shifts", { reconciles: ["c1", "c5"] }],
    ]);
    expect(read(result)).toEqual({ stands: "c4 c6", questions: [], notes: [] });
  });

  // c4 states an account under which c1 and c2 both hold, and nothing disputes c4.
  // Contradicting c1 itself would put c4 in the conflict too.
  test("A9: a claim reconciled together with its premise ignores conflicts the premise is in elsewhere", () => {
    const result = interview([
      ["8-hour shift"],
      ["160 a shift", { derivedFrom: ["c1"] }],
      ["two lines"],
      ["20 an hour", { reconciles: both }],
      ["8 hours on each line", { reconciles: ["c1", "c3"] }],
      ["one line stops early", { contradicts: ["c5"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c4",
      questions: ["conflict c5 c6"],
      notes: [],
    });
  });
});

/** A conclusion from `c1`, which `c4` then reconciles with what contradicts it. */
const supported: Step[] = [
  ["45/hr"],
  ["12 agents", { derivedFrom: ["c1"] }],
  ["52/hr", { contradicts: ["c1"] }],
  ["45 external + 7 transfers = 52", { reconciles: ["c1", "c3"] }],
];
const supportedTwice: Step[] = [
  ...supported,
  ["two rooms", { derivedFrom: ["c2"] }],
];
/** `c5`, which reconciles the premise of `c2`, is itself derived from `c4`. */
const supportedByConclusion: Step[] = [
  ["45/hr"],
  ["12 agents", { derivedFrom: ["c1"] }],
  ["52/hr", { contradicts: ["c1"] }],
  ["transfers are counted"],
  [
    "45 external + 7 transfers = 52",
    { reconciles: ["c1", "c3"], derivedFrom: ["c4"] },
  ],
  ["two rooms", { derivedFrom: ["c2"] }],
];
const supportedThroughTwo: Step[] = [
  ...supported,
  ["38/hr on holidays"],
  ["it depends on the day", { reconciles: ["c4", "c5"] }],
];
const splitBeforeConflict: Step[] = [
  ["45/hr"],
  ["12 agents", { derivedFrom: ["c1"] }],
  ["52/hr with transfers"],
  ["45 external + 7 transfers = 52", { reconciles: ["c1", "c3"] }],
  ["38/hr on holidays"],
  ["45 on workdays, 38 on holidays", { reconciles: ["c1", "c5"] }],
];
/** `c4` and `c6` both reconcile the premise of `c2`; only `c6` is contradicted. */
const split: Step[] = [
  ...splitBeforeConflict,
  ["holidays are like workdays", { contradicts: ["c6"] }],
];
/** `c4` and `c7` both reconcile the premise of `c2`; only `c7` is stale. */
const splitWithStale: Step[] = [
  ...splitBeforeConflict.slice(0, 5),
  ["are holidays counted", { status: "open" }],
  [
    "45 on workdays, 38 on holidays",
    { reconciles: ["c1", "c5"], derivedFrom: ["c6"] },
  ],
];
/** `c4` reconciles the premise of `c2` and is itself derived from `c2`. */
const circle: Step[] = [
  ["45/hr"],
  ["12 agents", { derivedFrom: ["c1"] }],
  ["52/hr with transfers"],
  [
    "45 external + 7 transfers = 52",
    { reconciles: ["c1", "c3"], derivedFrom: ["c2"] },
  ],
];

const c2InConflict =
  "c2 is now stale: it was derived from c1, which is in a conflict";
const c5FollowsC2 = "c5 is now stale: it was derived from c2, which is stale.";

describe("conclusions from a premise that was reconciled", () => {
  test.each<
    [
      name: string,
      {
        steps: Step[];
        stands: string;
        questions?: string[];
        notes?: string[];
      },
    ]
  >([
    [
      "a conclusion stands while the claim that reconciles its premise does",
      {
        steps: supported,
        stands: "c2 c4",
      },
    ],
    [
      "so it does when nothing contradicted the premise",
      {
        steps: supported.with(2, ["52/hr with transfers"]),
        stands: "c2 c4",
      },
    ],
    [
      "and so does what is derived from the conclusion",
      {
        steps: supportedTwice,
        stands: "c2 c4 c5",
      },
    ],
    [
      "a conclusion recorded after its premise was reconciled stands",
      {
        steps: [...settled, ["12 agents", { derivedFrom: ["c1"] }]],
        stands: "c3 c4",
      },
    ],
    [
      "contradicting the reconciling claim makes each conclusion stale",
      {
        steps: [
          ...supportedTwice,
          ["transfers are disabled", { contradicts: ["c4"] }],
        ],
        stands: "",
        questions: ["stale c2 stale", "conflict c4 c6", "stale c5 stale"],
        notes: [`${c2InConflict}; see c4.`, c5FollowsC2],
      },
    ],
    [
      "a reconciling claim stands while its own premise does",
      {
        steps: supportedByConclusion,
        stands: "c2 c4 c5 c6",
      },
    ],
    [
      "a reconciling claim gone stale through its own premise makes each conclusion stale",
      {
        steps: [
          ...supportedByConclusion,
          ["transfers are not counted", { supersedes: ["c4"] }],
        ],
        stands: "c7",
        questions: ["stale c2 stale", "stale c5 stale", "stale c6 stale"],
        notes: [
          "c2 is now stale: it was derived from c1, which is reconciled only by a claim that does not stand; see c5.",
          "c5 is now stale: it was derived from c4, which was superseded; see c7.",
          "c6 is now stale: it was derived from c2, which is stale.",
        ],
      },
    ],
    [
      "superseding the reconciling claim alone opens the premise's conflict again",
      {
        steps: [
          ...supportedTwice,
          ["there are no transfers", { supersedes: ["c4"] }],
        ],
        stands: "c6",
        questions: ["conflict c1 c3", "stale c2 stale", "stale c5 stale"],
        notes: [
          `${c2InConflict}.`,
          c5FollowsC2,
          "c1 and c3 are now in conflict: c3's contradiction of c1 is no longer reconciled.",
        ],
      },
    ],
    [
      "a claim that supersedes it and reconciles the same accounts takes its place",
      {
        steps: [
          ...supportedTwice,
          [
            "45 in winter, 52 in summer",
            { supersedes: ["c4"], reconciles: ["c1", "c3"] },
          ],
        ],
        stands: "c2 c5 c6",
      },
    ],
    [
      "superseding the other account leaves the premise standing",
      {
        steps: [...supportedTwice, ["52 was a typo", { supersedes: ["c3"] }]],
        stands: "c1 c2 c5 c6",
        questions: ["stale c4 stale"],
        notes: [
          "c4 is now stale: it reconciles c3, which was superseded; see c6.",
        ],
      },
    ],
    [
      "superseding the premise makes everything that rests on it stale",
      {
        steps: [...supportedTwice, ["40/hr", { supersedes: ["c1"] }]],
        stands: "c3 c6",
        questions: ["stale c2 stale", "stale c4 stale", "stale c5 stale"],
        notes: [
          "c2 is now stale: it was derived from c1, which was superseded; see c6.",
          "c4 is now stale: it reconciles c1, which was superseded; see c6.",
          c5FollowsC2,
        ],
      },
    ],
    [
      "a conclusion stands when the reconciling claim is reconciled in turn",
      {
        steps: supportedThroughTwo,
        stands: "c2 c6",
      },
    ],
    [
      "contradicting the last of two reconciling claims makes it stale",
      {
        steps: [
          ...supportedThroughTwo,
          ["every day is the same", { contradicts: ["c6"] }],
        ],
        stands: "",
        questions: ["stale c2 stale", "conflict c6 c7"],
        notes: [`${c2InConflict}; see c6.`],
      },
    ],
    [
      "one reconciling claim that stands is enough",
      {
        steps: split,
        stands: "c2 c4",
        questions: ["conflict c6 c7"],
      },
    ],
    [
      "so it is when the other is stale",
      {
        steps: splitWithStale,
        stands: "c2 c4",
        questions: ["open c6", "stale c7 stale"],
      },
    ],
    [
      "a conclusion goes stale once every claim that reconciles its premise is contested",
      {
        steps: [...split, ["transfers are disabled", { contradicts: ["c4"] }]],
        stands: "",
        questions: ["stale c2 stale", "conflict c4 c8", "conflict c6 c7"],
        notes: [`${c2InConflict}; see c4, c6.`],
      },
    ],
    [
      "contradicting the premise itself contests every claim that reconciles it",
      {
        steps: [...split, ["40/hr", { contradicts: ["c1"] }]],
        stands: "",
        questions: ["stale c2 stale", "conflict c4 c6 c7 c8"],
        notes: [`${c2InConflict}; see c4, c6.`],
      },
    ],
    [
      "a claim that reconciles its own conclusion's premise makes nothing stale",
      {
        steps: circle,
        stands: "c2 c4",
      },
    ],
    [
      "a conflict in that circle makes all of it stale",
      {
        steps: [...circle, ["20 agents", { contradicts: ["c2"] }]],
        stands: "",
        questions: ["conflict c2 stale c5", "stale c4 stale"],
        notes: [
          "c2 is now stale: it was derived from c1, which is reconciled only by a claim that does not stand; see c4.",
          "c4 is now stale: it was derived from c2, which is in a conflict.",
        ],
      },
    ],
  ])("%s", (_, { steps, stands, questions = [], notes = [] }) => {
    expect(read(interview(steps))).toEqual({ stands, questions, notes });
  });
});

describe("combinations the rows leave open", () => {
  test("a partial answer counts as settled for what is derived from it, and its details nest beneath it", () => {
    const result = interview([
      ...row19,
      ["pump repairs span a weekend", { ...proposed, derivedFrom: ["c2"] }],
      ["seals take longer", { entities: ["e2"], refines: ["c2"] }],
      ["what about old pumps", { status: "open", refines: ["c2"] }],
      ["old pumps are slower", { derivedFrom: ["c5"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c3",
      questions: ["open c1(c2(c4))", "open c5", "stale c6 stale"],
      notes: [],
    });
  });

  test("a claim refining both a question and a claim that stands is a partial answer", () => {
    const result = interview([
      ["how long do repairs take", { status: "open" }],
      ["repairs start at 8"],
      ["pumps take 2 days", { refines: both }],
    ]);
    expect(read(result)).toMatchObject({
      stands: "c2",
      questions: ["open c1(c3)"],
    });
  });

  test("a proposed reconciliation that lost an account is stale, not proposed", () => {
    const result = interview([
      ...row3,
      ["38/hr", { contradicts: ["c2"] }],
      ["transfers explain it", { ...proposed, reconciles: both }],
      ["45 was last year", { supersedes: ["c1"] }],
    ]);
    expect(read(result)).toMatchObject({
      stands: "c5",
      questions: ["conflict c2 c3", "stale c4 stale"],
    });
    expect(result.markdown).toContain(
      "It reconciles `c1`, which was superseded: see `c5`.",
    );
  });

  test("a proposal across two conflicts is shown once, under the earlier", () => {
    const result = interview([
      ["45/hr"],
      ["6m"],
      ["9m", { contradicts: ["c2"] }],
      ["52/hr", { contradicts: ["c1"] }],
      ["one bad export", { ...proposed, reconciles: ["c3", "c4"] }],
    ]);
    expect(read(result).questions).toEqual([
      "conflict c1 c4 + c5",
      "conflict c2 c3",
    ]);
    expect(result.markdown).toContain(
      "Proposed to reconcile `c3`, `c4`: one bad export",
    );
  });

  test("a proposal stays with its conflict when other claims come to stand for its accounts", () => {
    const steps: Step[] = [
      ["25"],
      ["30", { contradicts: ["c1"] }],
      ["25 domestic, 30 abroad", { ...tentative, reconciles: both }],
      ["January"],
      ["February"],
      ["25 in January", { reconciles: ["c1", "c4"] }],
      ["30 in February", { reconciles: ["c2", "c5"] }],
      ["domestic orders need 25", { derivedFrom: ["c3"] }],
    ];
    expect(read(interview(steps))).toEqual({
      stands: "",
      questions: ["conflict c6 c7 + c3", "stale c8 stale"],
      notes: [],
    });
    // The note names the claims the map shows in conflict, and the two that contradict each other beneath them.
    const settledThenLost = interview([
      ...steps,
      ["it varies by month", { reconciles: ["c6", "c7"] }],
      ["does it vary by month", { status: "open", supersedes: ["c9"] }],
    ]);
    expect(read(settledThenLost)).toEqual({
      stands: "",
      questions: ["conflict c6 c7 + c3", "stale c8 stale", "open c10"],
      notes: [
        "c8 is now stale: it was derived from c3, which only proposes to reconcile a conflict.",
        "c6 and c7 are now in conflict: c2's contradiction of c1 is no longer reconciled.",
      ],
    });
  });

  test("a proposal that also refines an open question is a proposal, not a partial answer", () => {
    const result = interview([
      ...row3,
      ["what are transfers", { status: "open" }],
      [
        "calls moved between queues",
        { ...tentative, reconciles: both, refines: ["c3"] },
      ],
      ["7 calls moved", { derivedFrom: ["c4"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["conflict c1 c2 + c4", "open c3", "stale c5 stale"],
      notes: [],
    });
  });

  test("a claim doesn't conflict with one it already stands for", () => {
    const result = interview([
      ...settled,
      ["there are 12 agents"],
      [
        "45 was never the total",
        { reconciles: ["c3", "c4"], contradicts: ["c1"] },
      ],
    ]);
    expect(read(result)).toEqual({ stands: "c5", questions: [], notes: [] });
  });

  test("an open claim that is stale or in a conflict is shown once and still reads as open", () => {
    const result = interview([
      ["45/hr"],
      ["is it 52", { status: "open", contradicts: ["c1"] }],
      ["48h"],
      ["on Fridays too?", { status: "open", refines: ["c3"] }],
      ["72h", { supersedes: ["c3"] }],
    ]);
    expect(read(result)).toMatchObject({
      stands: "c5",
      questions: ["conflict c1 c2", "stale c4 stale"],
    });
    expect(result.markdown).toContain("stated \u00b7 open `c2`");
    expect(result.markdown).toContain("stated \u00b7 open \u00b7 stale `c4`");
  });
});

describe("details of a proposed reconciliation", () => {
  const detailed: Step[] = [
    ...row5,
    ["transfers come from billing", { refines: ["c3"] }],
  ];

  test("they nest under the proposal while it waits", () => {
    const result = interview([
      ...detailed,
      ["mostly on Mondays", { refines: ["c4"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["conflict c1 c2 + c3(c4(c5))"],
      notes: [],
    });
    expect(result.markdown).toContain(
      [
        "  - Proposed to reconcile `c1`, `c2`: 45 external + 7 transfers = 52 \u2014 inferred \u00b7 tentative `c3`",
        "    - transfers come from billing \u2014 stated \u00b7 confirmed `c4`",
        "      - mostly on Mondays \u2014 stated \u00b7 confirmed `c5`",
      ].join("\n"),
    );
  });

  test("they stand with the proposal once another claim settles the conflict", () => {
    const result = interview([
      ...detailed,
      ["45 in winter, 52 in summer", { reconciles: both }],
    ]);
    expect(read(result)).toEqual({
      stands: "c3(c4) c5",
      questions: [],
      notes: [],
    });
  });

  test("superseding the proposal makes them stale", () => {
    const result = interview([
      ...detailed,
      ["there are no transfers", { supersedes: ["c3"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c5",
      questions: ["conflict c1 c2", "stale c4 stale"],
      notes: ["c4 is now stale: it refines c3, which was superseded; see c5."],
    });
  });

  test("so does the proposal losing an account", () => {
    const result = interview([
      ...detailed,
      ["45 was last year", { supersedes: ["c1"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c2 c5",
      questions: ["stale c3 stale", "stale c4 stale"],
      notes: [
        "c3 is now stale: it reconciles c1, which was superseded; see c5.",
        "c4 is now stale: it refines c3, which is stale.",
      ],
    });
  });

  test.each([
    [
      ["c3", "c4"],
      ["conflict c1 c2 + c3(c5)", "open c4"],
    ],
    [
      ["c4", "c3"],
      ["conflict c1 c2 + c3", "open c4(c5)"],
    ],
  ])(
    "a claim refining a proposal and an open question is shown once, under the first it names: %j",
    (refines, questions) => {
      const result = interview([
        ...row5,
        ["what are transfers", { status: "open" }],
        ["calls moved from billing", { refines }],
      ]);
      expect(read(result)).toEqual({ stands: "", questions, notes: [] });
    },
  );

  const adds = (address: string) =>
    `It was derived from \`${address}\`, which only adds to a proposal to reconcile a conflict.`;

  test("they support no conclusion, however deep", () => {
    const result = interview([
      ...detailed,
      ["billing needs 2 agents", { derivedFrom: ["c4"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["conflict c1 c2 + c3(c4)", "stale c5 stale"],
      notes: [],
    });
    expect(result.markdown).toContain(adds("c4"));

    const deeper = interview([
      ...detailed,
      ["mostly on Mondays", { refines: ["c4"] }],
      ["Mondays need 2 more agents", { derivedFrom: ["c5"] }],
    ]);
    expect(read(deeper)).toEqual({
      stands: "",
      questions: ["conflict c1 c2 + c3(c4(c5))", "stale c6 stale"],
      notes: [],
    });
    expect(deeper.markdown).toContain(adds("c5"));
  });

  test("a conclusion from one stands once another claim settles the conflict", () => {
    const result = interview([
      ...detailed,
      ["billing needs 2 agents", { derivedFrom: ["c4"] }],
      ["45 in winter, 52 in summer", { reconciles: both }],
    ]);
    expect(read(result)).toEqual({
      stands: "c3(c4) c5 c6",
      questions: [],
      notes: [],
    });
  });

  test.each([
    [
      ["c3", "c4"],
      ["conflict c1 c2 + c3(c5)", "open c4", "stale c6 stale"],
    ],
    [
      ["c4", "c3"],
      ["conflict c1 c2 + c3", "open c4(c5)", "stale c6 stale"],
    ],
  ])(
    "one that also partly answers an open question supports no conclusion: %j",
    (refines, questions) => {
      const result = interview([
        ...row5,
        ["what are transfers", { status: "open" }],
        ["calls moved from billing", { refines }],
        ["billing needs 2 agents", { derivedFrom: ["c5"] }],
      ]);
      expect(read(result)).toEqual({ stands: "", questions, notes: [] });
      expect(result.markdown).toContain(adds("c5"));
    },
  );

  test("a partial answer to an open question about the proposal supports a conclusion", () => {
    const result = interview([
      ...row5,
      ["where do transfers come from", { status: "open", refines: ["c3"] }],
      ["some come from billing", { refines: ["c4"] }],
      ["billing needs 2 agents", { derivedFrom: ["c5"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "c6",
      questions: ["conflict c1 c2 + c3", "open c4(c5)"],
      notes: [],
    });
  });

  test("one that reconciles a premise doesn't support its conclusion", () => {
    const result = interview([
      ...row5,
      ["billing moves 5 calls"],
      ["billing needs 2 agents", { derivedFrom: ["c4"] }],
      ["sales moves 2 calls"],
      ["7 calls move in all", { reconciles: ["c4", "c6"], refines: ["c3"] }],
    ]);
    expect(read(result)).toEqual({
      stands: "",
      questions: ["conflict c1 c2 + c3(c7)", "stale c5 stale"],
      notes: [
        "c5 is now stale: it was derived from c4, which is reconciled only by a claim that does not stand; see c7.",
      ],
    });
  });
});

describe("what a new call may say", () => {
  const issues = (fields: object) =>
    v
      .safeParse(claimSchema, { text: "52/hr", entities: ["e1"], ...fields })
      .issues?.map(({ message }) => message) ?? [];

  test("an edge that needs an origin or a status is refused without it", () => {
    const origin =
      "Give an origin for a claim with supersedes, contradicts, reconciles or derivedFrom.";
    const status = "Give a status for a claim with contradicts.";
    expect(issues({ refines: ["c1"] })).toEqual([]);
    expect(issues({ supersedes: ["c1"] })).toEqual([origin]);
    expect(issues({ reconciles: both })).toEqual([origin]);
    expect(issues({ derivedFrom: ["c1"] })).toEqual([origin]);
    expect(issues({ contradicts: ["c1"] })).toEqual([origin, status]);
    expect(issues({ origin: "stated", supersedes: ["c1"] })).toEqual([]);
    expect(issues({ origin: "stated", contradicts: ["c1"] })).toEqual([status]);
    expect(issues({ origin: "inferred", supersedes: ["c1"] })).toHaveLength(1);
  });

  test("conflicted, an empty edge and one account to reconcile are refused", () => {
    expect(issues({ status: "conflicted" })).toHaveLength(1);
    expect(issues({ origin: "stated", supersedes: [] })).toHaveLength(1);
    expect(issues({ origin: "stated", reconciles: ["c1"] })).toHaveLength(1);
    expect(
      v.safeParse(ledgerAppendSchema, {
        entries: [["entity/update/e1", { status: "conflicted" }]],
      }).success,
    ).toBe(false);
  });

  test.each(claimEdges)("%s names earlier claims, each once", (edge) => {
    const claimWith = (targets: string[]): Step => [
      "60/hr",
      { [edge]: targets },
    ];
    const [other] = claimEdges.filter((name) => name !== edge);
    expect(() => interview([...row1, claimWith(["c1", "c1"])])).toThrow(
      /names c1 more than once/,
    );
    expect(() =>
      interview([...row1, ["60/hr", { [edge]: both, [other ?? ""]: both }]]),
    ).toThrow(/names c1 more than once/);
    expect(() => interview([...row1, claimWith(["c1", "c9"])])).toThrow(
      `Claim c3 cannot name c9 in ${edge}; there is no claim c9.`,
    );
    expect(() => interview([...row1, claimWith(["c1", "c3"])])).toThrow(
      `Claim c3 cannot name c3 in ${edge}; ${edge} names an earlier claim.`,
    );
    expect(() => interview([...row1, claimWith(["c1", "$0"])])).toThrow(
      /expected an earlier claim/,
    );
  });

  test("an ID and a $index that name one claim are one name", () => {
    const history = {
      messages: [
        user("turn-1"),
        {
          id: "reply",
          role: "assistant" as const,
          parts: [
            {
              type: "dynamic-tool",
              toolName: "ledger_commit",
              toolCallId: "commit",
              state: "input-available",
            },
          ],
        },
      ],
    };
    const { entries } = v.parse(ledgerAppendSchema, {
      entries: [
        ["entity/create", { name: "Calls", kind: "thing" }],
        ["claim/create", { text: "45/hr", entities: ["$0"] }],
        [
          "claim/create",
          { text: "52/hr", entities: ["$0"], refines: ["$1", "c1"] },
        ],
      ],
    });
    expect(
      prepareAppend({ history, toolCallId: "commit", entries }),
    ).toMatchObject({ status: "refused", code: "repeated-claim" });
  });
});

test("recorded calls keep the claims and statuses new calls may no longer write", () => {
  const recorded = (id: string, entries: unknown[], ids: string[]) => ({
    id: `reply-${id}`,
    role: "assistant" as const,
    parts: [
      {
        type: "dynamic-tool",
        toolName: "ledger_commit",
        toolCallId: id,
        state: "output-available",
        input: { entries },
        output: { status: "recorded", commitId: id, revision: 1, ids },
      },
    ],
  });
  const claim = { text: "45/hr", entities: ["e1"] };
  const { state, rejected } = foldCommits({
    messages: [
      user("turn-1"),
      recorded(
        "one",
        [
          ["entity/create", { name: "Calls", kind: "thing" }],
          ["claim/create", { ...claim, supersedes: [] }],
          ["claim/create", { ...claim, supersedes: ["c1", "c1"] }],
          ["claim/create", { ...claim, status: "conflicted" }],
        ],
        ["e1", "c1", "c2", "c3"],
      ),
      recorded("two", [["entity/update/e1", { status: "conflicted" }]], ["e1"]),
    ],
  });
  expect(rejected).toEqual([]);
  expect(state.entities[0]?.status).toBe("conflicted");
  expect(state.claims).toMatchObject([
    { origin: "stated", status: "confirmed" },
    { origin: "stated", status: "confirmed", supersedes: ["c1", "c1"] },
    { origin: "stated", status: "conflicted" },
  ]);
  const { sections, questions } = projectLedger(state);
  expect(
    sections[0]?.kinds[0]?.entities[0]?.claims.map(
      ({ record }) => record.address,
    ),
  ).toEqual(["c2"]);
  expect(questions.map(({ kind }) => kind)).toEqual(["conflicted"]);
});

test("a claim that refines a recorded conflicted claim is stale, and one that partly answers an open question is not", () => {
  const { sections, questions } = projectLedger(
    ledgerOf(
      [
        { status: "conflicted" as const },
        { refines: ["c1"] },
        { refines: ["c2"] },
        { status: "open" as const },
        { refines: ["c4"] },
      ].map((fields, index) => claimRecord(index, fields)),
    ),
  );
  expect(sections[0]?.kinds[0]?.entities[0]?.claims).toEqual([]);
  expect(
    questions.map(({ kind, claims }) => [
      kind,
      ...claims.map(outline),
      ...claims.flatMap(({ stale }) =>
        stale.map(({ rests, on, problem }) =>
          [rests, on.address, problem].join(" "),
        ),
      ),
    ]),
  ).toEqual([
    ["conflicted", "c1"],
    ["stale", "c2 stale", "refines c1 has conflicting accounts"],
    ["stale", "c3 stale", "refines c2 is stale"],
    ["open", "c4(c5)"],
  ]);
});

test("a confirmed reconciliation is an update in the latest turn, a proposed one is new", () => {
  expect(
    Object.fromEntries(
      latestTurnChanges({ messages: interview(settled).messages }),
    ),
  ).toEqual({ c3: "updated" });
  expect(
    Object.fromEntries(
      latestTurnChanges({ messages: interview(row5).messages }),
    ),
  ).toEqual({ c3: "added" });
});

const ledgerOf = (claims: ClaimRecord[]) => ({
  title: "Ledger",
  turns: [],
  entities: [
    {
      address: "e1",
      name: "Calls",
      kind: "thing" as const,
      origin: "stated" as const,
      status: "confirmed" as const,
      turn: "turn-0",
    },
  ],
  claims,
  reflections: [],
  obligations: [],
  comments: [],
});

const claimRecord = (
  index: number,
  fields: Partial<ClaimRecord> = {},
): ClaimRecord => ({
  address: `c${index + 1}`,
  text: `Claim ${index + 1}`,
  entities: ["e1"],
  origin: "stated",
  status: "confirmed",
  turn: "turn-0",
  ...fields,
});

const addresses = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => `c${from + index}`);

test("a chain of 2,500 refinements renders with each claim one level below its base", () => {
  const depth = 2_500;
  const lines = renderLedgerMarkdown(
    projectLedger(
      ledgerOf(
        Array.from({ length: depth }, (_, index) =>
          claimRecord(index, index === 0 ? {} : { refines: [`c${index}`] }),
        ),
      ),
    ),
  ).split("\n");
  const levelOf = (address: string) =>
    (lines.find((line) => line.endsWith(` \`${address}\``))?.search(/\S/) ??
      NaN) / 2;
  expect(levelOf("c1")).toBe(1);
  expect(levelOf("c2")).toBe(2);
  expect(levelOf(`c${depth}`)).toBe(depth);
});

test("text of several lines is indented as md-pen indents a nested list", () => {
  const text = "First\r\nsecond\rthird\n\n  - last";
  const shown = `${text} \u2014 stated \u00b7 confirmed`;
  const markdown = renderLedgerMarkdown(
    projectLedger(
      ledgerOf([
        claimRecord(0, { text }),
        claimRecord(1, { text, refines: ["c1"] }),
        claimRecord(2, { text, refines: ["c2"] }),
        claimRecord(3, { text, refines: ["c1"] }),
        claimRecord(4, { text, status: "open" }),
        claimRecord(5, { text, refines: ["c5"] }),
        claimRecord(6, { text, refines: ["c6"] }),
      ]),
    ),
  );
  expect(markdown).toContain(
    ul([
      "**Calls** \u2014 stated \u00b7 confirmed `e1`",
      [
        `${shown} \`c1\``,
        [`${shown} \`c2\``, [`${shown} \`c3\``], `${shown} \`c4\``],
      ],
    ]),
  );
  expect(markdown).toContain(
    ul([
      `${text} \`c5\``,
      [
        "It matters and is not settled yet. Concerns: Calls.",
        `Partial answer: ${shown} \`c6\``,
        [`${shown} \`c7\``],
      ],
    ]),
  );
});

/** What each claim's history names, in order. */
const historyIn = (claims: readonly ClaimRecord[]) => {
  const { historyOf: compiledHistoryOf } = compileClaims(claims);
  return (index: number) =>
    compiledHistoryOf(claims[index] ?? claimRecord(index)).map(
      ({ record }) => record.address,
    );
};

test("claims that each supersede the whole layer before share one set and one history", () => {
  const width = 200;
  const layer = (index: number) => Math.floor(index / width);
  const claims = Array.from({ length: 3 * width }, (_, index) =>
    claimRecord(
      index,
      layer(index) === 0
        ? {}
        : { supersedes: addresses((layer(index) - 1) * width + 1, width) },
    ),
  );
  const compiled = compileClaims(claims);
  const last = addresses(2 * width + 1, width);
  const [set] = addresses(1, 1).map(compiled.standsUnder);
  expect([...(set ?? [])]).toEqual(last);
  for (const address of addresses(1, 2 * width))
    expect(compiled.standsUnder(address)).toBe(set);

  for (const [from, earlier] of [
    [width, width],
    [2 * width, 2 * width],
  ] as const) {
    const [first, ...others] = claims
      .slice(from, from + width)
      .map(compiled.historyOf);
    expect(first?.map(({ record }) => record.address)).toEqual(
      addresses(1, earlier),
    );
    for (const history of others) expect(history).toBe(first);
  }
});

test("claims with different successors or accounts keep their own sets and histories", () => {
  const width = 6;
  // Each claim of the second and third rows supersedes the row before but for the claim in its own column.
  const rows = Array.from({ length: 3 * width }, (_, index) => {
    const column = index % width;
    const before = addresses(index - column - width + 1, width);
    return claimRecord(
      index,
      index < width ? {} : { supersedes: before.toSpliced(column, 1) },
    );
  });
  const { standsUnder } = compileClaims(rows);
  const rowHistory = historyIn(rows);
  for (let column = 0; column < width; column += 1) {
    expect([...standsUnder(`c${width + column + 1}`)].toSorted()).toEqual(
      addresses(2 * width + 1, width)
        .toSpliced(column, 1)
        .toSorted(),
    );
    expect([...standsUnder(`c${column + 1}`)].toSorted()).toEqual(
      addresses(2 * width + 1, width).toSorted(),
    );
    expect(rowHistory(width + column)).toEqual(
      addresses(1, width).toSpliced(column, 1),
    );
    expect(rowHistory(2 * width + column)).toEqual([
      ...addresses(1, width),
      ...addresses(width + 1, width).toSpliced(column, 1),
    ]);
  }

  // A chain of four, split into four leaves that each also supersede a claim of their own.
  const split = Array.from({ length: 12 }, (_, index) => {
    if (index >= 8)
      return claimRecord(index, { supersedes: ["c4", `c${index - 3}`] });
    return claimRecord(
      index,
      index > 0 && index < 4 ? { supersedes: [`c${index}`] } : {},
    );
  });
  const compiled = compileClaims(split);
  const splitHistory = historyIn(split);
  for (const address of addresses(1, 4))
    expect([...compiled.standsUnder(address)]).toEqual(addresses(9, 4));
  for (let leaf = 8; leaf < 12; leaf += 1) {
    expect([...compiled.standsUnder(`c${leaf - 3}`)]).toEqual([`c${leaf + 1}`]);
    expect(splitHistory(leaf)).toEqual([...addresses(1, 4), `c${leaf - 3}`]);
  }
});

/** Conclusions from two claims that refine an open question about a proposal; the second refines the proposal too. */
const proposalDetails: Step[] = [
  ...row5,
  ["where do transfers come from", { status: "open", refines: ["c3"] }],
  ["some come from billing", { refines: ["c4"] }],
  ["billing needs 2 agents", { derivedFrom: ["c5"] }],
  ["some come from sales", { refines: ["c4", "c3"] }],
  ["sales needs 1 agent", { derivedFrom: ["c7"] }],
];
/** One contradicted claim reconciles a premise with its conclusion. */
const reconciledTogether: Step[] = [
  ["8-hour shift"],
  ["160 a shift", { derivedFrom: ["c1"] }],
  ["20 an hour", { reconciles: both }],
  ["15 an hour", { contradicts: ["c3"] }],
];

/** Graphs that random edges seldom make, for random claims to land on. */
const startingGraphs = [
  row5,
  proposalDetails,
  reconciledTogether,
  supportedTwice,
  supportedByConclusion,
  splitBeforeConflict,
  split,
  split,
  splitWithStale,
  splitWithStale,
  circle,
].map((steps) => steps.map(([, fields], index) => claimRecord(index, fields)));

/** Claims whose edges name any earlier claims, each at most once; most graphs start with one of those above. */
const claimGraphs = fc
  .tuple(
    fc.constantFrom([], ...startingGraphs),
    fc.array(
      fc.record({
        status: fc.constantFrom(
          "confirmed" as const,
          "confirmed" as const,
          "tentative" as const,
          "open" as const,
          "conflicted" as const,
          "out-of-scope" as const,
        ),
        named: fc.uniqueArray(
          fc.record({ back: fc.nat(11), edge: fc.constantFrom(...claimEdges) }),
          { selector: ({ back }) => back, maxLength: 5 },
        ),
      }),
      { minLength: 1, maxLength: 12 },
    ),
  )
  .map(([start, claims]) => [
    ...start,
    ...claims.map(({ status, named }, position) => {
      const index = start.length + position;
      const edges: Edges = {};
      for (const { back, edge } of named)
        if (back < index) (edges[edge] ??= []).push(`c${index - back}`);
      if (edges.reconciles?.length === 1) delete edges.reconciles;
      return claimRecord(index, { status, ...edges });
    }),
  ]);

test("any claim graph puts each claim in the one place the rules give it", () => {
  fc.assert(
    fc.property(claimGraphs, (claims) => {
      const projection = projectLedger(ledgerOf(claims));
      expect(projectLedger(ledgerOf(claims))).toEqual(projection);

      const nested = (claim: ProjectedClaim): string[] => [
        claim.record.address,
        ...claim.refinements.flatMap(nested),
      ];
      const beneath = ({ record, refinements }: ProjectedClaim): string[] =>
        refinements.flatMap((claim) => [
          `${claim.record.address} beneath ${record.address}`,
          ...beneath(claim),
        ]);
      const places = [
        ...projection.sections
          .flatMap(({ kinds }) => kinds.flatMap(({ entities }) => entities))
          .flatMap((entity) => entity.claims.flatMap(nested))
          .map((address) => `${address} stands`),
        ...projection.questions.flatMap(
          ({ kind, claims: asked, candidates }) => [
            ...asked.map(({ record }) => `${record.address} ${kind}`),
            ...candidates.map(({ record }) => `${record.address} candidate`),
            ...[...asked, ...candidates].flatMap(beneath),
          ],
        ),
      ];
      for (const { kind, claims: asked } of projection.questions)
        expect(asked.length).toBeGreaterThan(kind === "conflict" ? 1 : 0);
      expect(compileClaims(claims).questions).toHaveLength(
        projection.questions.length,
      );

      // Read straight from the rules, with no order or sharing to get wrong.
      const statusOf = (address: string) =>
        claims.find((claim) => claim.address === address)?.status;
      const names = (edge: ClaimEdge, address: string) =>
        claims.filter((claim) => claim[edge]?.includes(address));
      const namedBy = (edge: ClaimEdge, address: string) =>
        claims.find((claim) => claim.address === address)?.[edge] ?? [];
      const isRetired = (address: string) =>
        names("supersedes", address).length > 0;
      const foldedBy = (address: string) =>
        names("reconciles", address).filter(
          (claim) =>
            claim.status === "confirmed" &&
            !isRetired(claim.address) &&
            !claim.reconciles?.some(isRetired),
        );
      const isFolded = (address: string) =>
        !isRetired(address) && foldedBy(address).length > 0;
      const upFrom = (address: string): string[] => [
        address,
        ...foldedBy(address).flatMap((claim) => upFrom(claim.address)),
      ];
      /** For each live contradiction, its two claims and all that stand for either. */
      const contested = claims.flatMap(({ address, contradicts = [] }) =>
        contradicts.flatMap((target) => {
          if (isRetired(address) || isRetired(target)) return [];
          const one = upFrom(address);
          const other = upFrom(target);
          return one.some((up) => other.includes(up))
            ? []
            : [[...one, ...other]];
        }),
      );
      const isContestedItself = (address: string) =>
        contested.some((sides) => sides.includes(address));
      const conflicts = contested
        .map((sides) => sides.filter((up) => !isFolded(up)))
        .reduce<string[][]>((groups, sides) => {
          const meets = (group: string[]) =>
            group.some((address) => sides.includes(address));
          return [
            ...groups.filter((group) => !meets(group)),
            [...new Set([sides, ...groups.filter(meets)].flat())],
          ];
        }, []);
      const isContested = (address: string) =>
        conflicts.some((group) => group.includes(address));
      const isUnderConflict = (address: string) =>
        upFrom(address).some(isContested);
      const areJoint = (one: string, other: string) =>
        upFrom(one).some((up) => upFrom(other).includes(up));
      const isProposal = (address: string) =>
        statusOf(address) === "tentative" &&
        namedBy("reconciles", address).some(isUnderConflict);
      const addsToProposal = (address: string): boolean =>
        namedBy("refines", address).some(
          (base) =>
            statusOf(base) !== "open" &&
            (isProposal(base) || addsToProposal(base)),
        );

      // Both follow a chain of causes back from the claim. A question met
      // again on the way answers no, so a circle is no cause of itself.
      type Path = readonly string[];
      const isStale = (address: string, path: Path = []): boolean => {
        const question = `is ${address} stale`;
        if (path.includes(question)) return false;
        const on = [...path, question];
        const reconciles = namedBy("reconciles", address);
        return (
          reconciles.some(isRetired) ||
          (statusOf(address) === "confirmed" &&
            reconciles.some((account) => isStale(account, on))) ||
          namedBy("refines", address).some((base) =>
            isRetired(base)
              ? statusOf(base) !== "open"
              : (isFolded(base)
                  ? !isFolded(address)
                  : statusOf(base) === "conflicted") ||
                (isUnderConflict(base) && !areJoint(base, address)) ||
                isStale(base, on),
          ) ||
          namedBy("derivedFrom", address).some(
            (premise) =>
              isRetired(premise) ||
              isStale(premise, on) ||
              (!areJoint(premise, address) && isFailing(premise, on)),
          )
        );
      };
      const isFailing = (premise: string, path: Path = []): boolean => {
        const question = `does ${premise} fail`;
        if (path.includes(question)) return false;
        const on = [...path, question];
        return (
          isRetired(premise) ||
          isContestedItself(premise) ||
          (isFolded(premise)
            ? foldedBy(premise).every(({ address }) => isFailing(address, on))
            : ["open", "conflicted"].includes(statusOf(premise) ?? "") ||
              isProposal(premise) ||
              addsToProposal(premise)) ||
          isStale(premise, on)
        );
      };
      /** What is wrong with a premise, in the words of a stale reason. */
      const problemWith = (premise: string, conclusion: string) => {
        if (isRetired(premise)) return ["was superseded"];
        const fails = !areJoint(premise, conclusion) && isFailing(premise);
        if (fails && isUnderConflict(premise)) return ["is in a conflict"];
        if (isStale(premise)) return ["is stale"];
        if (!fails) return [];
        if (isFolded(premise))
          return ["is reconciled only by a claim that does not stand"];
        if (statusOf(premise) === "open") return ["is an open question"];
        if (statusOf(premise) === "conflicted")
          return ["has conflicting accounts"];
        return isProposal(premise)
          ? ["only proposes to reconcile a conflict"]
          : ["only adds to a proposal to reconcile a conflict"];
      };
      const placeOf = (address: string): string => {
        const claim = claims.find((other) => other.address === address);
        if (claim === undefined || isRetired(address) || isFolded(address))
          return "replaced";
        const { status, refines = [] } = claim;
        if (isContested(address)) return "conflict";
        if (isStale(address)) return "stale";
        if (isProposal(address)) return "candidate";
        if (status === "open" || status === "conflicted") return status;
        // A claim that adds to something unsettled is shown with it, and so is what adds to that claim.
        const base = refines.find((earlier) =>
          /^(?:open|candidate|beneath .*)$/.test(placeOf(earlier)),
        );
        return base === undefined ? "stands" : `beneath ${base}`;
      };
      const replaced = claims
        .map(({ address }) => address)
        .filter((address) => placeOf(address) === "replaced");

      expect(places.toSorted()).toEqual(
        claims
          .map(({ address }) => `${address} ${placeOf(address)}`)
          .filter((place) => !place.endsWith("replaced"))
          .toSorted(),
      );
      const inOrder = (groups: string[][]) =>
        groups.map((group) => group.toSorted().join(" ")).toSorted();
      const shownConflicts = projection.questions.filter(
        ({ kind }) => kind === "conflict",
      );
      expect(
        inOrder(
          shownConflicts.map((question) =>
            question.claims.map(({ record }) => record.address),
          ),
        ),
      ).toEqual(inOrder(conflicts));
      for (const { record, stale } of shownConflicts.flatMap(
        (question) => question.claims,
      ))
        expect(stale.length > 0).toBe(isStale(record.address));

      const { stale: compiledStale } = compileClaims(claims);
      for (const { address, derivedFrom = [] } of claims.filter(
        (claim) => !isRetired(claim.address),
      ))
        expect(
          (compiledStale.get(address) ?? [])
            .filter(({ rests }) => rests === "was derived from")
            .map(({ on, problem }) => `${on.address} ${problem}`),
        ).toEqual(
          derivedFrom.flatMap((premise) =>
            problemWith(premise, address).map(
              (problem) => `${premise} ${problem}`,
            ),
          ),
        );

      // Nothing recorded is unreachable: every replaced claim is in a history.
      const shown = projection.sections
        .flatMap(({ kinds }) => kinds.flatMap(({ entities }) => entities))
        .flatMap((entity) => entity.claims)
        .concat(
          projection.questions.flatMap((question) => [
            ...question.claims,
            ...question.candidates,
          ]),
        );
      const histories = (claim: ProjectedClaim): string[] => [
        ...claim.history.map(({ record }) => record.address),
        ...claim.refinements.flatMap(histories),
      ];
      expect([...new Set(shown.flatMap(histories))].toSorted()).toEqual(
        replaced.toSorted(),
      );
    }),
    { numRuns: 2000 },
  );
});

/** Ten kinds of claim in turn: six extend chains by naming the claim ten before, one proposes to reconcile two earlier claims, two name the claim just before, and one has no edge. */
const chains = (size: number) =>
  Array.from({ length: size }, (_, index) => {
    const back = (by: number) => [`c${index + 1 - by}`];
    if (index < 10) return claimRecord(index);
    const edges: Partial<ClaimRecord>[] = [
      { supersedes: back(10) },
      { reconciles: [...back(10), ...back(9)] },
      { contradicts: back(10) },
      { refines: back(10) },
      { derivedFrom: back(10) },
      { status: "tentative", reconciles: [...back(14), ...back(4)] },
      { status: "open", refines: back(10) },
      { refines: back(1) },
      { contradicts: back(1) },
      {},
    ];
    return claimRecord(index, edges[index % 10]);
  });

test("claims that share accounts are compared no more often than there are claims and edges", () => {
  const width = 100;
  const groupOf = (group: number) => addresses(group * width + 1, width);
  const [accounts, others] = [groupOf(0), groupOf(1)];
  const edges: Edges[] = [
    {},
    { contradicts: accounts },
    { reconciles: accounts },
    { reconciles: others },
  ];
  const claims = Array.from({ length: 4 * width }, (_, index) =>
    claimRecord(index, edges[Math.floor(index / width)]),
  );

  const compare = vi.spyOn(Set.prototype, "isDisjointFrom");
  let compared = 0;
  const compile = () => {
    try {
      return compileClaims(claims);
    } finally {
      const { calls, contexts } = compare.mock;
      for (const [index, [other]] of calls.entries())
        compared += Math.min(
          (contexts[index] as ReadonlySet<unknown>).size,
          other.size,
        );
      compare.mockRestore();
    }
  };
  const compiled = compile();
  expect(compiled.questions.map(({ address }) => address)).toEqual(["c201"]);
  expect([...compiled.standsUnder("c1")]).toEqual(groupOf(2));
  expect(compiled.disputes).toHaveLength(width ** 2);
  expect(compared).toBeLessThanOrEqual(claims.length + 3 * width ** 2);
});

test("Markdown, which shows no history, reads few edges to supersede, and each history is still complete", () => {
  const width = 800;
  let reads = 0;
  // A chain, as many claims with no edge, and as many that each supersede the chain's last claim and one of those.
  const claims = Array.from({ length: 3 * width }, (_, index): ClaimRecord => {
    const supersedes =
      index >= 2 * width
        ? [`c${width}`, `c${index + 1 - width}`]
        : index > 0 && index < width
          ? [`c${index}`]
          : undefined;
    return {
      ...claimRecord(index),
      get supersedes() {
        reads += 1;
        return supersedes;
      },
    };
  });
  const limit = 20 * claims.length;
  const projection = projectLedger(ledgerOf(claims));
  const markdown = renderLedgerMarkdown(projection);
  const readForMarkdown = reads;
  expect(markdown.match(/`c\d+`$/gm)).toHaveLength(width);
  expect(readForMarkdown).toBeLessThanOrEqual(limit);

  const shown = projection.sections.flatMap(({ kinds }) =>
    kinds.flatMap(({ entities }) =>
      entities.flatMap((entity) => entity.claims),
    ),
  );
  const chain = addresses(1, width).join(" ");
  expect(
    shown.map(({ history }) =>
      history.map(({ record }) => record.address).join(" "),
    ),
  ).toEqual(addresses(width + 1, width).map((own) => `${chain} ${own}`));
  expect(reads - readForMarkdown).toBeGreaterThan(limit);
});

/** Two accounts: a third of the claims reconcile them, a third contradict one, a third propose to reconcile them. */
const sharedAccounts = (size: number) =>
  Array.from({ length: size }, (_, index) => {
    if (index < 2) return claimRecord(index);
    if (index % 3 === 0) return claimRecord(index, { contradicts: ["c1"] });
    const status = index % 3 === 1 ? "confirmed" : "tentative";
    return claimRecord(index, { status, reconciles: both });
  });

test.each([
  ["long chains", chains],
  ["many claims on the same two accounts", sharedAccounts],
])(
  "a graph of %s takes time roughly proportional to its size, up to 20,000 claims",
  { timeout: 30_000 },
  (_, graph) => {
    const timed = (size: number) => {
      const ledger = ledgerOf(graph(size));
      return () => {
        const start = performance.now();
        projectLedger(ledger);
        traceLedger(ledger, { records: [`c${size}`, `c${size - 8}`] });
        return performance.now() - start;
      };
    };
    const [small, large] = [timed(2_500), timed(20_000)];
    // Other suites run beside this one, so it compares the best times of
    // alternating runs, and for a while takes more of them before it fails.
    const started = performance.now();
    let [least, most, runs] = [Infinity, Infinity, 0];
    do {
      least = Math.min(least, small());
      most = Math.min(most, large());
      runs += 1;
    } while (
      (runs < 5 || most / least >= 24) &&
      performance.now() - started < 8_000
    );
    // Eight times the claims: about 8 times as long if linear, 64 if quadratic.
    expect(most / least).toBeLessThan(24);
  },
);
