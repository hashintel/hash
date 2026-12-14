import { describe, expect, test } from "vitest";

import { foldLedger, readLedgerWithin } from "./ledger-read.ts";
import {
  captureHintMaxChars,
  captureHintMaxClaimChars,
  captureHintMaxEntities,
} from "./limits.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";
import type { FoldedLedger } from "@hashintel/brunch-agent";

type LedgerState = FoldedLedger["state"];

const state = (fields: Partial<LedgerState>): LedgerState => ({
  title: "",
  turns: [],
  entities: [],
  claims: [],
  reflections: [],
  obligations: [],
  comments: [],
  ...fields,
});

const entity = (index: number): LedgerState["entities"][number] => ({
  address: `e${index}`,
  name: `Tank ${index}`,
  kind: "resource",
  origin: "stated",
  status: "confirmed",
  turn: "u1",
});

const claim = (index: number, text: string): LedgerState["claims"][number] => ({
  address: `c${index}`,
  text,
  entities: ["e1"],
  origin: "stated",
  status: "confirmed",
  turn: "u1",
});

describe("readLedgerWithin", () => {
  test("reads every record of a Ledger within its budgets, as it is", () => {
    const ledger = state({
      entities: [entity(1), entity(2)],
      claims: [claim(1, "It runs.")],
    });
    const read = readLedgerWithin(ledger);
    expect(read.state).toEqual(ledger);
    expect(read.entities).toEqual({ read: 2, of: 2 });
  });

  test("past a count, reads the newest, in their order", () => {
    const entities = Array.from(
      { length: captureHintMaxEntities + 3 },
      (_entity, index) => entity(index + 1),
    );
    const read = readLedgerWithin(state({ entities }));
    expect(read.entities).toEqual({
      read: captureHintMaxEntities,
      of: captureHintMaxEntities + 3,
    });
    expect(read.state.entities).toEqual(entities.slice(3));
  });

  test("counts a claim's text only to the character limit, and stops at the first that does not fit", () => {
    const long = "x".repeat(10 * captureHintMaxChars);
    // Each counts the limit, its address of five characters and its
    // entity's of two.
    const fit = Math.floor(
      captureHintMaxClaimChars / (captureHintMaxChars + 7),
    );
    const claims = Array.from({ length: fit + 5 }, (_claim, index) =>
      claim(index + 1000, long),
    );
    const read = readLedgerWithin(state({ claims }));
    expect(read.claims).toEqual({ read: fit, of: fit + 5 });
    expect(read.state.claims).toEqual(claims.slice(5));
  });
});

describe("foldLedger", () => {
  test("folds the same records from a history with a long message from the person", () => {
    const commit = {
      type: "dynamic-tool",
      toolName: "ledger_commit",
      toolCallId: "commit-1",
      state: "output-available",
      input: {
        entries: [
          [
            "entity/create",
            {
              name: "Tank",
              kind: "resource",
              origin: "stated",
              status: "confirmed",
            },
          ],
        ],
        endTurn: true,
      },
      output: {
        status: "recorded",
        commitId: "commit-1",
        revision: 1,
        ids: ["e1"],
      },
    };
    const history = {
      messages: [
        {
          id: "u1",
          role: "user",
          purpose: "user",
          parts: [
            { type: "text", text: `The tank. ${"Words. ".repeat(100_000)}` },
          ],
        },
        {
          id: "a1",
          role: "assistant",
          purpose: "assistant",
          parts: [commit],
        },
      ],
    } as unknown as FlueConversationSnapshot;
    const folded = foldLedger(history);
    expect(folded.entities).toEqual([
      expect.objectContaining({ address: "e1", name: "Tank", turn: "u1" }),
    ]);
  });
});
