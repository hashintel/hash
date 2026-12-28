import * as v from "valibot";
import { expect, test } from "vitest";

import { ledgerAppendSchema } from "./append";
import { foldCommits, prepareAppend, type LedgerHistory } from "./commits";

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
  target: "objective",
  optimum: "lever",
  externality: "metric",
  flow: "sequence",
  actor: "person",
  location: "resource",
};

test("a commit recorded with retired kinds folds with the same IDs under the kinds that cover them", () => {
  const names = Object.keys(retiredKinds);
  const entity = (kind: string) => ({
    name: kind,
    kind,
    origin: "stated",
    status: "confirmed",
  });
  const { state, rejected } = foldCommits({
    messages: [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          commit(
            "ledger-1",
            [...names, "event"].map((kind) => ["entity/create", entity(kind)]),
            [...names, "event"].map((_, index) => `e${index + 1}`),
          ),
          commit(
            "ledger-2",
            [["entity/update/e10", { ...entity("actor"), name: "event" }]],
            ["e10"],
          ),
        ],
      },
    ],
  });

  expect(rejected).toEqual([]);
  expect(
    state.entities.map(({ address, name, kind }) => [address, name, kind]),
  ).toEqual([
    ...Object.entries(retiredKinds).map(([name, kind], index) => [
      `e${index + 1}`,
      name,
      kind,
    ]),
    ["e10", "event", "person"],
  ]);
});
