/**
 * What a client sees of a `ledger_commit` receipt: everything today's code writes, unchanged; and of an older or
 * altered one, its listed fields alone. Receipts stored in Postgres are proved in the integration tests.
 */
import { expect, test } from "vitest";

import { publicReceiptOf } from "./public-receipt.ts";

import type { JsonObject } from "@earendil-works/pi-durable";

const recorded = {
  status: "recorded",
  commitId: "tool:9",
  revision: 3,
  ids: ["c1", "e1"],
  exchanges: 2,
  openQuestions: 1,
  owed: [{ id: "o1", text: "Ask about the dryer." }],
  unexplainedChanges: [
    {
      kind: "transition",
      id: "t-1",
      name: "Dry",
      change: "updated",
      arcs: 1,
      arcIds: ["a-1"],
    },
    { kind: "type", id: "y-1", typeElements: 1, typeElementIds: ["l-1"] },
    { operation: "applyPatch", toolCallId: "tool:7" },
  ] as JsonObject[],
  openComments: [{ id: "n1", text: "Call it the kiln." }],
  notes: ["A note."],
} satisfies JsonObject;

const refused = {
  status: "refused",
  applied: false,
  code: "unknown-address",
  message: "Unknown entity e9.",
  revision: 3,
} satisfies JsonObject;

/** The receipt as a frame's JSON holds it. */
const shown = (output: JsonObject): unknown =>
  JSON.parse(JSON.stringify(publicReceiptOf(output)));

test("a receipt of today's shape is shown byte for byte", () => {
  for (const receipt of [recorded, refused]) {
    expect(JSON.stringify(publicReceiptOf(receipt))).toBe(
      JSON.stringify(receipt),
    );
  }
});

test("an unlisted field is not shown at any depth, nor one listed for the other status", () => {
  const legacy = { legacy: "hidden" };
  expect(
    shown({
      ...recorded,
      ...legacy,
      message: "hidden",
      owed: recorded.owed.map((item) => ({ ...item, ...legacy })),
      openComments: recorded.openComments.map((item) => ({
        ...item,
        ...legacy,
      })),
      unexplainedChanges: recorded.unexplainedChanges.map((item) => ({
        ...item,
        ...legacy,
      })),
    }),
  ).toEqual(recorded);
  expect(shown({ ...refused, ...legacy, notes: ["hidden"] })).toEqual(refused);
});

test("a listed field that is missing or malformed is left out, and the rest shown", () => {
  const { status, commitId, ids } = recorded;
  expect(
    shown({
      ...recorded,
      revision: "3",
      exchanges: null,
      openQuestions: {},
      owed: [{ id: "o1" }],
      openComments: "none",
      notes: ["A note.", 23],
      unexplainedChanges: [
        { kind: "transition", id: "t-1", name: 4, arcs: 1, arcIds: [2] },
      ],
    }),
  ).toEqual({
    status,
    commitId,
    ids,
    unexplainedChanges: [{ kind: "transition", id: "t-1", arcs: 1 }],
  });
  expect(shown({ status, commitId, ids })).toEqual({ status, commitId, ids });
  // A refusal never shows that it applied.
  const { applied: _applied, ...refusal } = refused;
  expect(shown({ ...refused, applied: true })).toEqual(refusal);
});

test("a refusal's retired code, an element's retired kind and an unknown status are shown as stored", () => {
  const retired = { ...refused, code: "retired-code" };
  expect(shown(retired)).toEqual(retired);
  const unexplainedChanges = [
    { kind: "retired-kind", id: "x", change: "moved" },
  ];
  expect(shown({ ...recorded, unexplainedChanges })).toEqual({
    ...recorded,
    unexplainedChanges,
  });
  expect(
    shown({ status: "deferred", message: "Later.", revision: 2, legacy: 1 }),
  ).toEqual({ status: "deferred", message: "Later.", revision: 2 });
});
