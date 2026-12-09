import { expect, test } from "vitest";

import { supportDeskLedger } from "./fixtures/support-desk-ledger";
import { renderLedgerView } from "./render-ledger-view";

import type { LedgerState } from "./records";

const view = renderLedgerView({ state: supportDeskLedger, revision: 7 }) ?? "";

const section = (heading: string) => {
  const start = view.indexOf(`${heading} (`);
  const lines = view.slice(start).split("\n");
  const end = lines.findIndex((line) => line === "" || line.startsWith("</"));
  return lines.slice(1, end);
};

test("the view opens with its revision and closes its tag", () => {
  expect(view.split("\n").slice(0, 4)).toEqual([
    '<ledger-view revision="7">',
    "The system supplied this view; it lists what the Ledger holds before this message.",
    "",
    "Entities (id · name · kind):",
  ]);
  expect(view.endsWith("\n</ledger-view>")).toBe(true);
});

test("every entity lists as id, name and kind, in address order", () => {
  const entities = section("Entities");
  expect(entities).toHaveLength(supportDeskLedger.entities.length);
  expect(entities[0]).toBe(
    `e1 · ${supportDeskLedger.entities[0]?.name} · purpose`,
  );
  expect(entities.map((line) => line.split(" · ")[0])).toEqual(
    supportDeskLedger.entities.map(({ address }) => address),
  );
});

test("current claims carry origin and status; a superseded claim is absent", () => {
  const claims = section("Current claims");
  expect(claims).toContain(
    "c5 · evidenced, confirmed · The phone-system export shows about 50 calls an hour in the peak, arriving unevenly; off-peak is closer to 15.",
  );
  expect(view).not.toMatch(/^c4 · /m);
});

test("open and conflicted claims list only as questions, by id and text", () => {
  const claims = section("Current claims");
  const questions = section("Open questions and gaps");
  expect(questions).toEqual([
    "c10 · Is the current six one agent too many on the peak block?",
    "c11 · Is there a pattern inside the two-hour block beyond “it builds after ten”?",
  ]);
  expect(claims.some((line) => /^c1[01] · /.test(line))).toBe(false);
});

test("an empty Ledger renders nothing", () => {
  const empty: LedgerState = {
    title: "Ledger",
    turns: [],
    entities: [],
    claims: [],
    reflections: [],
    obligations: [],
    comments: [],
  };
  expect(renderLedgerView({ state: empty, revision: 0 })).toBeUndefined();
});
