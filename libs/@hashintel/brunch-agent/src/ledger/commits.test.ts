import { expect, test } from "vitest";

import { foldCommits, type LedgerHistory } from "./commits";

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

test("a commit recorded with kinded addresses is rejected without derailing the commits after it", () => {
  const { state, commits, rejected } = foldCommits(historyWithKindedAddresses);

  // The commit citing its claim refers to a record the Ledger does not hold,
  // so it is refused whole; the commit standing on its own is kept.
  expect(rejected).toEqual(["ledger-1", "ledger-2"]);
  expect(commits.map(({ commitId }) => commitId)).toEqual(["ledger-3"]);
  expect(
    state.entities.map(({ address, name }) => ({ address, name })),
  ).toEqual([{ address: "e2", name: "Clerk" }]);
  expect(state.claims).toEqual([]);
  expect(state.reflections).toEqual([]);
});
