import * as v from "valibot";
import { expect, test } from "vitest";

import { ledgerAppendSchema } from "./append";
import { ledgerCommentsMessage } from "./comments";
import {
  foldCommits,
  prepareAppend,
  type LedgerHistory,
  type LedgerHistoryMessage,
} from "./commits";

const commit = (toolCallId: string, entries: unknown[], ids: string[]) => ({
  type: "dynamic-tool",
  toolName: "ledger_commit",
  toolCallId,
  state: "output-available",
  input: { entries },
  output: { status: "recorded", commitId: toolCallId, revision: 1, ids },
});

/**
 * A conversation recorded while a net element address also carried its kind:
 * a commit whose reflection names elements by kind and ID, a later commit
 * citing a claim of it, and a later commit standing on its own.
 */
const historyWithKindedAddresses: LedgerHistory = {
  messages: [
    {
      id: "user-1",
      role: "user",
      parts: [{ type: "text", text: "Every desk works the same way." }],
    },
    {
      id: "assistant-1",
      role: "assistant",
      parts: [
        commit(
          "ledger-1",
          [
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
                text: "Every desk works the same way.",
                entities: ["$0"],
                origin: "stated",
                status: "confirmed",
              },
            ],
            [
              "reflection/create",
              {
                text: "One net stands for every desk.",
                netElements: [
                  { kind: "subnet", id: "desk" },
                  { kind: "place", id: "queue" },
                ],
                claims: ["$1"],
              },
            ],
          ],
          ["e1", "c1", "r1"],
        ),
        commit(
          "ledger-2",
          [
            [
              "reflection/create",
              {
                text: "The queue is shared by every desk.",
                netElements: [{ id: "queue" }],
                claims: ["c1"],
              },
            ],
          ],
          ["r2"],
        ),
        commit(
          "ledger-3",
          [
            [
              "entity/create",
              {
                name: "Clerk",
                kind: "actor",
                origin: "stated",
                status: "confirmed",
              },
            ],
          ],
          ["e2"],
        ),
      ],
    },
  ],
};

test("a commit recorded with kinded addresses folds, and so do the commits citing it", () => {
  const { state, commits, rejected } = foldCommits(historyWithKindedAddresses);

  expect(rejected).toEqual([]);
  expect(commits.map(({ commitId }) => commitId)).toEqual([
    "ledger-1",
    "ledger-2",
    "ledger-3",
  ]);
  expect(
    state.entities.map(({ address, name }) => ({ address, name })),
  ).toEqual([
    { address: "e1", name: "Desk" },
    { address: "e2", name: "Clerk" },
  ]);
  expect(state.claims.map(({ address }) => address)).toEqual(["c1"]);
  // The kind is dropped as the commit is read, a recorded `subnet` included.
  expect(
    state.reflections.map(({ address, netElements }) => ({
      address,
      netElements,
    })),
  ).toEqual([
    { address: "r1", netElements: [{ id: "desk" }, { id: "queue" }] },
    { address: "r2", netElements: [{ id: "queue" }] },
  ]);
});

test("a recorded input that is not a batch is still rejected", () => {
  const notABatch = (toolCallId: string, input: unknown) => ({
    ...commit(toolCallId, [], ["r1"]),
    input,
  });
  const { commits, rejected } = foldCommits({
    messages: [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          notABatch("ledger-1", "One net stands for every desk."),
          notABatch("ledger-2", { entries: "reflection/create" }),
          notABatch("ledger-3", {
            entries: [
              [
                "reflection/create",
                { text: "One net per desk.", netElements: ["desk"] },
              ],
            ],
          }),
        ],
      },
    ],
  });

  expect(commits).toEqual([]);
  expect(rejected).toEqual(["ledger-1", "ledger-2", "ledger-3"]);
});

test("a conversation recorded with kinded addresses can be continued", () => {
  const entries = v.parse(ledgerAppendSchema, {
    entries: [
      [
        "reflection/create",
        {
          text: "Each desk drains the shared queue.",
          netElements: [{ id: "queue" }],
          claims: ["c1"],
        },
      ],
    ],
  }).entries;
  const output = prepareAppend({
    history: {
      messages: [
        ...historyWithKindedAddresses.messages,
        {
          id: "assistant-2",
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "ledger_commit",
              toolCallId: "pending",
              state: "input-available",
              input: { entries },
            },
          ],
        },
      ],
    },
    toolCallId: "pending",
    entries,
  });

  expect(output).toMatchObject({ status: "recorded", ids: ["r3"] });
});

const retiredKinds = {
  threshold: "constraint",
  limit: "constraint",
  direction: "objective",
  target: "constraint",
  optimum: "lever",
  externality: "metric",
  flow: "sequence",
  actor: "person",
  location: "resource",
};

test("creates and updates recorded with retired kinds fold with the same IDs under the kinds that cover them", () => {
  const names = Object.keys(retiredKinds);
  const ids = names.map((_, index) => `e${index + 1}`);
  const entity = (name: string, kind: string) => ({
    name,
    kind,
    origin: "stated",
    status: "confirmed",
  });
  const user = (id: string) => ({ id, role: "user" as const, parts: [] });
  const assistant = (id: string, part: unknown) => ({
    id,
    role: "assistant" as const,
    parts: [part],
  });
  const created = [
    user("user-1"),
    assistant(
      "assistant-1",
      commit(
        "ledger-1",
        names.map((kind) => ["entity/create", entity(kind, kind)]),
        ids,
      ),
    ),
  ];
  // Four along, so that each update changes the current kind too.
  const updatedKind = (index: number) =>
    names[(index + 4) % names.length] ?? "";
  const updated = [
    ...created,
    user("user-2"),
    assistant(
      "assistant-2",
      commit(
        "ledger-2",
        names.map((name, index) => [
          `entity/update/e${index + 1}`,
          entity(name, updatedKind(index)),
        ]),
        ids,
      ),
    ),
  ];
  const current = new Map(Object.entries(retiredKinds));
  const expected = (kindOf: (index: number) => string) =>
    names.map((name, index) => ({
      address: `e${index + 1}`,
      ...entity(name, current.get(kindOf(index)) ?? ""),
      turn: "user-1",
    }));

  const afterCreates = foldCommits({ messages: created });
  expect(afterCreates.rejected).toEqual([]);
  expect(afterCreates.state.entities).toEqual(
    expected((index) => names[index] ?? ""),
  );
  const afterUpdates = foldCommits({ messages: updated });
  expect(afterUpdates.rejected).toEqual([]);
  expect(afterUpdates.state.entities).toEqual(expected(updatedKind));
});

const userMessage = (id: string): LedgerHistoryMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text: id }],
});
const reply = (id: string, parts: unknown[]): LedgerHistoryMessage => ({
  id,
  role: "assistant",
  parts,
});
const commentTurn = (id: string, commentIds: string[]) => {
  const { tagName = "", body } = ledgerCommentsMessage(
    commentIds.map((commentId) => ({
      id: commentId,
      records: ["e1"],
      text: `${commentId} in ${id}`,
    })),
  );
  return {
    id,
    role: "system",
    signal: { tagName },
    parts: [{ type: "text", text: body }],
  } satisfies LedgerHistoryMessage;
};
const thing = (name: string, fields: object = {}) => ({
  name,
  kind: "thing",
  origin: "stated",
  status: "confirmed",
  ...fields,
});

test("updates to one entity in a batch build on each other, and it keeps its place and turn", () => {
  const { state, rejected } = foldCommits({
    messages: [
      userMessage("user-1"),
      reply("reply-1", [
        commit(
          "created",
          [
            ["entity/create", thing("Desk")],
            ["entity/create", thing("Clerk")],
          ],
          ["e1", "e2"],
        ),
      ]),
      userMessage("user-2"),
      reply("reply-2", [
        commit(
          "updated",
          [
            ["entity/create", thing("Phone")],
            ["entity/update/e1", { name: "Front desk" }],
            ["entity/update/e1", { kind: "resource" }],
          ],
          ["e3", "e1", "e1"],
        ),
      ]),
    ],
  });
  expect(rejected).toEqual([]);
  expect(state.entities).toEqual([
    {
      address: "e1",
      ...thing("Front desk", { kind: "resource" }),
      turn: "user-1",
    },
    { address: "e2", ...thing("Clerk"), turn: "user-1" },
    { address: "e3", ...thing("Phone"), turn: "user-2" },
  ]);
});

test("an update to an entity its own batch creates is refused, and rejected if recorded", () => {
  const entries = [
    ["entity/create", thing("Desk")],
    ["entity/update/e1", { name: "Front desk" }],
  ];
  const recorded = commit("ledger-1", entries, ["e1", "e1"]);
  expect(
    prepareAppend({
      history: {
        messages: [
          reply("reply-1", [{ ...recorded, state: "input-available" }]),
        ],
      },
      toolCallId: "ledger-1",
      entries: v.parse(ledgerAppendSchema, { entries }).entries,
    }),
  ).toMatchObject({ status: "refused", code: "unknown-address" });
  const { state, rejected } = foldCommits({
    messages: [
      reply("reply-1", [
        recorded,
        commit("ledger-2", [["entity/create", thing("Clerk")]], ["e2"]),
      ]),
    ],
  });
  expect(rejected).toEqual(["ledger-1"]);
  expect(state.entities.map(({ name }) => name)).toEqual(["Clerk"]);
});

test("a rejected commit leaves no record, update, turn or resolved comment behind", () => {
  const { state, rejected } = foldCommits({
    messages: [
      userMessage("user-1"),
      reply("reply-1", [
        commit("created", [["entity/create", thing("Desk")]], ["e1"]),
      ]),
      commentTurn("comments-1", ["n1"]),
      reply("reply-2", [
        commit(
          "tampered",
          [
            ["entity/update/e1", { name: "Front desk", resolves: ["n1"] }],
            ["entity/create", thing("Clerk")],
          ],
          ["e1", "e9"],
        ),
      ]),
    ],
  });
  expect(rejected).toEqual(["tampered"]);
  expect(state.entities.map(({ name }) => name)).toEqual(["Desk"]);
  expect(state.turns.map(({ id }) => id)).toEqual(["user-1"]);
  expect(state.comments.map(({ resolvedBy }) => resolvedBy)).toEqual([
    undefined,
  ]);
});

test("resolving a shared comment ID resolves those sent so far, by the first entry naming it", () => {
  const resolving = (address: string) => [
    `entity/update/${address}`,
    { name: "Renamed", resolves: ["n1"] },
  ];
  const { state, rejected } = foldCommits({
    messages: [
      reply("reply-1", [
        commit(
          "created",
          [
            ["entity/create", thing("Desk")],
            ["entity/create", thing("Clerk")],
          ],
          ["e1", "e2"],
        ),
      ]),
      commentTurn("comments-1", ["n1", "n2"]),
      commentTurn("comments-2", ["n1"]),
      reply("reply-2", [
        commit("first", [resolving("e2"), resolving("e1")], ["e2", "e1"]),
      ]),
      commentTurn("comments-3", ["n1"]),
      reply("reply-3", [commit("second", [resolving("e1")], ["e1"])]),
      commentTurn("comments-4", ["n1"]),
    ],
  });
  expect(rejected).toEqual([]);
  expect(
    state.comments.map(({ id, turn, resolvedBy }) => [id, turn, resolvedBy]),
  ).toEqual([
    ["n1", "comments-1", "e2"],
    ["n2", "comments-1", undefined],
    ["n1", "comments-2", "e2"],
    ["n1", "comments-3", "e1"],
    ["n1", "comments-4", undefined],
  ]);
});

test("a fold up to a call holds what came before it and not the call", () => {
  const history = {
    messages: [
      reply("reply-1", [
        commit("ledger-1", [["entity/create", thing("Desk")]], ["e1"]),
        commit("ledger-2", [["entity/create", thing("Clerk")]], ["e2"]),
        commit("ledger-3", [["entity/create", thing("Phone")]], ["e3"]),
      ]),
    ],
  };
  const { state, commits } = foldCommits(history, "ledger-2");
  expect(commits.map(({ commitId }) => commitId)).toEqual(["ledger-1"]);
  expect(state.entities.map(({ name }) => name)).toEqual(["Desk"]);
});

test("changing the records of one fold leaves another fold of the history as it was", () => {
  const history = {
    messages: [
      userMessage("user-1"),
      reply("reply-1", [
        commit(
          "ledger-1",
          [
            ["entity/create", thing("Desk")],
            [
              "claim/create",
              {
                text: "It opens at nine.",
                entities: ["$0"],
                origin: "stated",
                status: "confirmed",
              },
            ],
            [
              "reflection/create",
              { text: "One net.", netElements: [{ id: "desk" }] },
            ],
            ["obligation/create", { text: "Run it.", entities: ["$0"] }],
          ],
          ["e1", "c1", "r1", "o1"],
        ),
      ]),
      commentTurn("comments-1", ["n1"]),
    ],
  };
  const [first, second] = [foldCommits(history), foldCommits(history)];
  const before = structuredClone(second);
  const overwrite = (value: object) => {
    for (const [key, held] of Object.entries<unknown>({ ...value }))
      if (typeof held === "object" && held !== null) overwrite(held);
      else Reflect.set(value, key, "changed");
  };
  overwrite(first);
  expect(first).not.toEqual(before);
  expect(second).toEqual(before);
  expect(foldCommits(history)).toEqual(before);
});

/** Each builds a history of `size` calls and says how many the fold accepts and rejects. */
type SizedHistory = (size: number) => {
  history: LedgerHistory;
  accepted: number;
  rejected: number;
};
const numbered = <Value>(size: number, item: (index: number) => Value) =>
  Array.from({ length: size }, (_, index) => item(index));
const entityCall = (index: number) =>
  commit(
    `call-${index}`,
    [["entity/create", thing(`Thing ${index}`)]],
    [`e${index + 1}`],
  );

const inOneMessage: SizedHistory = (size) => ({
  history: { messages: [reply("reply", numbered(size, entityCall))] },
  accepted: size,
  rejected: 0,
});

const inTurnsOfTheirOwn: SizedHistory = (size) => ({
  history: {
    messages: numbered(size, (index) => [
      userMessage(`user-${index}`),
      reply(`reply-${index}`, [entityCall(index)]),
    ]).flat(),
  },
  accepted: size,
  rejected: 0,
});

const recordingNothing: SizedHistory = (size) => ({
  history: {
    messages: [
      reply(
        "reply",
        numbered(size, (index) => ({
          ...entityCall(index),
          ...(index === size - 1
            ? { state: "input-available", output: undefined }
            : { output: { status: "refused" } }),
        })),
      ),
    ],
  },
  accepted: 0,
  rejected: 0,
});

const resolvingOneId: SizedHistory = (size) => ({
  history: {
    messages: [
      reply("reply", [entityCall(0)]),
      commentTurn(
        "comments",
        numbered(size, () => "n0"),
      ),
      ...numbered(size - 1, (index) =>
        reply(`reply-${index}`, [
          commit(
            `resolve-${index}`,
            [["entity/update/e1", { name: "Renamed", resolves: ["n0"] }]],
            ["e1"],
          ),
        ]),
      ),
    ],
  },
  accepted: size,
  rejected: 0,
});

/** Eight calls in turn, after two comments: one creates an entity, one updates it, two record claims on it, and there is a reflection, an obligation, a rejected call and a refused one. */
const mixed: SizedHistory = (size) => ({
  history: {
    messages: numbered(Math.floor(size / 8), (round) => {
      // Each round creates an entity, and its rejected call reserves another.
      const entity = `e${round * 2 + 1}`;
      const claim = (at: number) => `c${round * 2 + at}`;
      const claiming = (edges: object) => [
        "claim/create",
        {
          text: "It waits.",
          entities: [entity],
          origin: "stated",
          status: "confirmed",
          ...edges,
        },
      ];
      const calls: [entries: unknown[], ids: string[]][] = [
        [[["entity/create", thing("Desk", { resolves: ["n0"] })]], [entity]],
        [
          [
            [
              `entity/update/${entity}`,
              { name: "Front desk", resolves: ["n0", `n${round + 1}`] },
            ],
          ],
          [entity],
        ],
        [[claiming(round === 0 ? {} : { refines: [claim(0)] })], [claim(1)]],
        [[claiming({ derivedFrom: [claim(1)] })], [claim(2)]],
        [
          [["reflection/create", { text: "One net.", claims: [claim(1)] }]],
          [`r${round + 1}`],
        ],
        [
          [["obligation/create", { text: "Run it.", entities: [entity] }]],
          [`o${round + 1}`],
        ],
        [[["entity/create", thing("Clerk")]], ["e0"]],
      ];
      return [
        commentTurn(`comments-${round}`, ["n0", `n${round + 1}`]),
        reply(`reply-${round}`, [
          ...calls.map(([entries, ids], index) =>
            commit(`call-${round}-${index}`, entries, ids),
          ),
          {
            ...commit(`call-${round}-refused`, [], []),
            output: { status: "refused" },
          },
        ]),
      ];
    }).flat(),
  },
  accepted: Math.floor(size / 8) * 6,
  rejected: Math.floor(size / 8),
});

test.each([
  ["accepted calls in one message", inOneMessage],
  ["accepted calls each after a user message", inTurnsOfTheirOwn],
  ["calls in one message that recorded nothing", recordingNothing],
  ["updates naming one comment ID, which the first resolves", resolvingOneId],
  [
    "comments, resolutions, updates, claims with edges and rejected calls",
    mixed,
  ],
])(
  "folding takes time roughly proportional to the number of calls, up to 50,000: %s",
  { timeout: 30_000 },
  (_, sized) => {
    const timed = (size: number) => {
      const { history, accepted, rejected } = sized(size);
      return () => {
        const start = performance.now();
        const folded = foldCommits(history);
        const took = performance.now() - start;
        expect(folded.revision).toBe(accepted);
        expect(folded.rejected).toHaveLength(rejected);
        return took;
      };
    };
    const [small, large] = [timed(6_250), timed(50_000)];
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
    // Eight times the calls: about 8 times as long if linear, 64 if quadratic.
    expect(most / least).toBeLessThan(24);
  },
);
