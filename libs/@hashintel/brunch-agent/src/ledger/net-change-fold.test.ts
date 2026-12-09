import { expect, test } from "vitest";

import { generateArcId, toPetrinautId } from "@hashintel/petrinaut-core";

import { namesId } from "../petrinaut/net-element-ids";
import { traceCanvasSelection } from "../ui/ledger/brunch-ledger-selection";
import { foldCommits, prepareAppend, type LedgerHistory } from "./commits";
import { traceLedger } from "./trace";

const userTurn = {
  id: "user-1",
  role: "user",
  parts: [{ type: "text", text: "Clerks serve the queue at one desk." }],
} as const;

const accountCommit = {
  type: "dynamic-tool",
  toolName: "ledger_commit",
  toolCallId: "account",
  state: "output-available",
  input: {
    entries: [
      [
        "entity/create",
        {
          name: "Desk",
          kind: "location",
          origin: "stated",
          status: "confirmed",
        },
      ],
      [
        "claim/create",
        {
          text: "Clerks serve the queue at one desk.",
          entities: ["$0"],
          origin: "stated",
          status: "confirmed",
        },
      ],
    ],
  },
  output: {
    status: "recorded",
    commitId: "account",
    revision: 1,
    ids: ["e1", "c1"],
  },
};

const changes = [
  [
    "addPlace",
    {
      id: "queue",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
      targetComponentId: null,
    },
  ],
  [
    "addTransition",
    {
      id: "serve",
      name: "Serve",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
      targetComponentId: null,
    },
  ],
  [
    "addArc",
    {
      transitionId: "serve",
      arcDirection: "input",
      placeId: "queue",
      weight: 1,
      targetComponentId: null,
    },
  ],
];

const applied = (title: string) => ({ status: "applied", title });

const netChangePart = ({
  toolCallId,
  reflections,
  ledger,
  outcomes = [
    applied("Added place Queue"),
    applied("Added transition Serve"),
    applied("Added arc"),
  ],
}: {
  toolCallId: string;
  reflections: unknown[];
  ledger: unknown;
  outcomes?: unknown[];
}) => ({
  type: "dynamic-tool",
  toolName: "net_change",
  toolCallId,
  state: "output-available",
  input: { changes, reflections },
  output: {
    brunchBrowserResult: true,
    output: { changes: outcomes, ledger },
    metadata: { documentRevision: { before: "a", after: "b" } },
  },
});

const reasons = [
  {
    text: "The queue is where clerks pick up work.",
    netElements: [{ id: "$m0" }],
    claims: ["c1"],
  },
  {
    text: "Serving takes one from the queue.",
    netElements: [{ id: "$m1" }, { id: "$m2" }],
    entities: ["e1"],
  },
];

const closingCommit = {
  type: "dynamic-tool",
  toolName: "ledger_commit",
  toolCallId: "closing",
  state: "output-available",
  input: {
    endTurn: true,
    entries: [
      ["obligation/create", { text: "Inspect the desk.", claims: ["c1"] }],
      [
        "reflection/create",
        {
          text: "Inspected: one desk serves the queue.",
          netElements: [{ id: "queue" }],
          discharges: ["$0"],
        },
      ],
    ],
  },
  output: {
    status: "recorded",
    commitId: "closing",
    revision: 3,
    ids: ["o1", "r3"],
  },
};

/** One turn in three moves: the account, a change with two reasons, the closing commit. */
const threeMoveTurn: LedgerHistory = {
  messages: [
    userTurn,
    {
      id: "assistant-1",
      role: "assistant",
      parts: [
        accountCommit,
        netChangePart({
          toolCallId: "change-1",
          reflections: reasons,
          ledger: {
            status: "recorded",
            commitId: "change-1",
            revision: 2,
            ids: ["r1", "r2"],
          },
        }),
        { type: "text", text: "One desk, one queue." },
        closingCommit,
      ],
    },
  ],
};

const queue = toPetrinautId("queue");
const serve = toPetrinautId("serve");
const queueArc = generateArcId({
  inputId: `place:${queue}`,
  outputId: serve,
});

test("a three-move turn folds with no rejection, its IDs chaining across the calls", () => {
  const { state, commits, rejected, revision } = foldCommits(threeMoveTurn);
  expect(rejected).toEqual([]);
  expect(revision).toBe(3);
  expect(commits.map(({ commitId, ids }) => ({ commitId, ids }))).toEqual([
    { commitId: "account", ids: ["e1", "c1"] },
    { commitId: "change-1", ids: ["r1", "r2"] },
    { commitId: "closing", ids: ["o1", "r3"] },
  ]);
  expect(
    state.reflections.map(({ address, netElements, claims, entities }) => ({
      address,
      netElements,
      claims,
      entities,
    })),
  ).toEqual([
    {
      address: "r1",
      netElements: [{ id: queue }],
      claims: ["c1"],
      entities: undefined,
    },
    {
      address: "r2",
      netElements: [{ id: serve }, { id: queueArc }],
      claims: undefined,
      entities: ["e1"],
    },
    {
      address: "r3",
      netElements: [{ id: "queue" }],
      claims: undefined,
      entities: undefined,
    },
  ]);
  expect(state.reflections.every(({ turn }) => turn === "user-1")).toBe(true);
});

test("a net_change whose receipt is a refusal contributes nothing and reserves nothing", () => {
  const history: LedgerHistory = {
    messages: [
      userTurn,
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          accountCommit,
          {
            ...netChangePart({
              toolCallId: "refused",
              reflections: [{ text: "Why.", claims: ["c9"] }],
              ledger: {
                status: "refused",
                applied: false,
                code: "unknown-address",
                message: "Unknown claim c9.",
                revision: 1,
              },
              outcomes: changes.map(() => ({ status: "not-attempted" })),
            }),
            // Refused before the browser was asked: no envelope.
            output: {
              changes: changes.map(() => ({ status: "not-attempted" })),
              ledger: {
                status: "refused",
                applied: false,
                code: "unknown-address",
                message: "Unknown claim c9.",
                revision: 1,
              },
            },
          },
          netChangePart({
            toolCallId: "change-2",
            reflections: [reasons[0]],
            ledger: {
              status: "recorded",
              commitId: "change-2",
              revision: 2,
              ids: ["r1"],
            },
          }),
        ],
      },
    ],
  };
  const { state, commits, rejected } = foldCommits(history);
  expect(rejected).toEqual([]);
  expect(commits.map(({ commitId }) => commitId)).toEqual([
    "account",
    "change-2",
  ]);
  expect(state.reflections.map(({ address }) => address)).toEqual(["r1"]);
});

test("a net_change records only the reflections whose changes were applied, as its receipt says", () => {
  const history: LedgerHistory = {
    messages: [
      userTurn,
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          accountCommit,
          netChangePart({
            toolCallId: "change-1",
            reflections: reasons,
            outcomes: [
              applied("Added place Queue"),
              { status: "failed", reason: "Unknown transition." },
              { status: "not-attempted" },
            ],
            ledger: {
              status: "recorded",
              commitId: "change-1",
              revision: 2,
              ids: ["r1"],
              notRecorded: [
                {
                  reflection: 1,
                  reason: "$m1 failed: Unknown transition.",
                },
              ],
            },
          }),
        ],
      },
    ],
  };
  const { state, rejected } = foldCommits(history);
  expect(rejected).toEqual([]);
  expect(state.reflections.map(({ address }) => address)).toEqual(["r1"]);
});

test("a reflection naming by ID an element a failed change targets, or a change left unchanged, is left out of the fold as the run left it out", () => {
  const history: LedgerHistory = {
    messages: [
      userTurn,
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          accountCommit,
          netChangePart({
            toolCallId: "change-1",
            reflections: [
              reasons[0],
              {
                text: "Serving takes one from the queue.",
                netElements: [{ id: "serve" }],
                entities: ["e1"],
              },
              {
                text: "One clerk at a time.",
                netElements: [{ id: "$m2" }],
                entities: ["e1"],
              },
            ],
            outcomes: [
              applied("Added place Queue"),
              { status: "failed", reason: "Unknown transition." },
              {
                status: "unchanged",
                reason: "Added input arc left the document unchanged.",
              },
            ],
            ledger: {
              status: "recorded",
              commitId: "change-1",
              revision: 2,
              ids: ["r1"],
              notRecorded: [
                {
                  reflection: 1,
                  reason:
                    "serve is a target of $m1, which failed: Unknown transition.",
                },
                {
                  reflection: 2,
                  reason:
                    "$m2 left the net unchanged: Added input arc left the document unchanged.",
                },
              ],
            },
          }),
        ],
      },
    ],
  };
  const { state, rejected } = foldCommits(history);
  expect(rejected).toEqual([]);
  expect(state.reflections.map(({ address, text }) => [address, text])).toEqual(
    [["r1", "The queue is where clerks pick up work."]],
  );
});

test("the Ledger pane's selection and a trace by element find a reflection by the elements its positions named", () => {
  const { state } = foldCommits(threeMoveTurn);
  // As the canvas selects them: the document's stored IDs.
  expect(
    traceCanvasSelection(state, [
      { type: "arc", id: queueArc },
    ])?.reflections.map(({ address }) => address),
  ).toEqual(["r2"]);
  expect(
    traceCanvasSelection(state, [
      { type: "place", id: queue },
    ])?.reflections.map(({ address }) => address),
  ).toEqual(["r1", "r3"]);
  // As `query_basis` names them: an ID the model wrote.
  expect(
    traceLedger(state, {
      netElement: (address) => namesId(address.id, serve),
    }).reflections.map(({ address }) => address),
  ).toEqual(["r2"]);
});

test("an unsettled net_change that gives reasons is a call the Ledger check finds", () => {
  const history: LedgerHistory = {
    messages: [
      userTurn,
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          accountCommit,
          {
            type: "dynamic-tool",
            toolName: "net_change",
            toolCallId: "change-1",
            state: "input-available",
            input: { changes, reflections: reasons },
          },
        ],
      },
    ],
  };
  const receipt = prepareAppend({
    history,
    toolCallId: "change-1",
    entries: [],
  });
  expect(receipt).toMatchObject({ status: "recorded", revision: 2, ids: [] });
});

const unsettled = (part: { toolCallId: string }) => ({
  ...part,
  state: "input-available",
  output: undefined,
});

const unsettledNetChange = {
  type: "dynamic-tool",
  toolName: "net_change",
  toolCallId: "change-1",
  state: "input-available",
  input: { changes, reflections: reasons },
};

test("a call refused beside an unsettled net_change is told a net_change has not settled", () => {
  const history: LedgerHistory = {
    messages: [
      userTurn,
      {
        id: "assistant-1",
        role: "assistant",
        parts: [accountCommit, unsettledNetChange, unsettled(closingCommit)],
      },
    ],
  };
  expect(
    prepareAppend({ history, toolCallId: "closing", entries: [] }),
  ).toEqual({
    status: "refused",
    applied: false,
    code: "concurrent-commit",
    message:
      "An earlier net_change in this response has not settled; wait for its result.",
    revision: 1,
  });
});

test("a net_change refused beside an unsettled ledger_commit is told a ledger_commit has not settled", () => {
  const history: LedgerHistory = {
    messages: [
      userTurn,
      {
        id: "assistant-1",
        role: "assistant",
        parts: [unsettled(accountCommit), unsettledNetChange],
      },
    ],
  };
  expect(
    prepareAppend({ history, toolCallId: "change-1", entries: [] }),
  ).toEqual({
    status: "refused",
    applied: false,
    code: "concurrent-commit",
    message:
      "An earlier ledger_commit in this response has not settled; wait for its result.",
    revision: 0,
  });
});
