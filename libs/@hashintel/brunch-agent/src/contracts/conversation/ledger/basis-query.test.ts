import * as v from "valibot";
import { expect, test } from "vitest";

import {
  basisDeclaredThroughParentReason,
  basisQueryAmbiguousTypeElementReason,
  basisQueryReasons,
  queryBasisToolDescription,
  vBasisQueryInput,
} from "./basis-query";

test("the basis query's description and reasons are pinned", () => {
  expect(queryBasisToolDescription).toMatchInlineSnapshot(
    `"Use when the USER asks why a visible net element exists or is modelled as it is, instead of answering from memory. Finds the element in the latest net read, or in the net read back after a later change, and returns its recorded basis: the reflections that name the element and, behind them, the claims, entities and discharged obligations they rest on, each with its ID, and the conversation turns those records came from, each with its ID and the opening of the USER's words. Answer from that basis and cite its record IDs. Cite every returned turn too, by quoting the opening of the USER's words, never by its ID, so the USER can see what they said that the answer rests on. A claim under \`superseded\` was later replaced: say so, and give its replacement. The claims are given as they were recorded: one may by now be in a conflict or stale, which the Ledger map shows under its open questions. It also lists the recorded changes to the element: what each did to it (added, updated or removed), its document and Ledger revisions, and the turn it was made in. Under changesWithoutReasoning it lists those changes no reflection explains, made after the reflections it returns: say that the element was changed again in answer to the USER's words, quoting the opening of that turn, and that no reasoning was recorded for that change. A basis-recorded disposition means no reflection names the element but you changed it: say what was changed and in answer to which of the USER's words, quoting the opening of that turn, say plainly that no reasoning was recorded for it, and offer none of your own. A basis-absent disposition means no reflection names the element and you did not change it in this conversation: say plainly that its basis was not recorded rather than reconstructing one. You may point to related records, but do not offer a rationale of your own for it. A stale-read disposition means the net changed after the latest net view, a read or a change's read-back, without a later read-back: read it again, then query."`,
  );
  expect(basisQueryReasons).toMatchInlineSnapshot(`
    {
      "basis-absent": "No reflection names this element, and Brunch did not change it in this conversation, so its basis was not recorded.",
      "basis-declared": "Reflections name this element; the basis is what they rest on.",
      "basis-recorded": "No reflection names this element; its recorded changes say what Brunch changed and in which turn, not why.",
      "not-found": "The named element is absent or ambiguous in the latest net view.",
      "stale-read": "The net changed after the latest net view without a subsequent read-back; read it again, then query.",
    }
  `);
  expect(basisQueryAmbiguousTypeElementReason).toMatchInlineSnapshot(
    `"More than one type holds an element of this ID or name in the latest net view; name its type with typeId."`,
  );
  expect(basisDeclaredThroughParentReason).toMatchInlineSnapshot(
    `"No reflection names this element itself; reflections name the element Petrinaut stores it on (namedThrough), which names it. The basis is what they rest on."`,
  );
});

test("the basis query takes one element by its selector", () => {
  expect(
    v.parse(vBasisQueryInput, { selector: { kind: "place", name: "Queue" } }),
  ).toEqual({ selector: { kind: "place", name: "Queue" } });
  expect(
    v.parse(vBasisQueryInput, {
      selector: { kind: "typeElement", id: "size", typeId: "order" },
    }),
  ).toEqual({ selector: { kind: "typeElement", id: "size", typeId: "order" } });
  expect(() =>
    v.parse(vBasisQueryInput, { selector: { kind: "nothing" } }),
  ).toThrow(/Invalid/u);
});
