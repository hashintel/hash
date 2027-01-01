/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { projectLedger } from "@hashintel/brunch-agent";

import { firstShownIn, LedgerDocument } from "./document";

afterEach(cleanup);

type Ledger = Parameters<typeof projectLedger>[0];
type Claim = Ledger["claims"][number];

const turn = "turn-1";
const settled = { origin: "stated", status: "confirmed" } as const;

const claim = (number: number, fields: Partial<Claim> = {}): Claim => ({
  address: `c${number}`,
  text: `Claim ${number}`,
  entities: ["e1"],
  ...settled,
  turn,
  ...fields,
});

const ledger: Ledger = {
  title: "Ledger",
  turns: [],
  entities: [
    { address: "e1", name: "Calls", kind: "thing", ...settled, turn },
    { address: "e2", name: "Transfers", kind: "thing", ...settled, turn },
    {
      address: "e3",
      name: "Cost",
      kind: "metric",
      origin: "stated",
      status: "out-of-scope",
      turn,
    },
  ],
  claims: [
    claim(1),
    claim(2, { supersedes: ["c1"], entities: ["e1", "e2"] }),
    claim(3, { refines: ["c2"] }),
    claim(4, { refines: ["c3"] }),
    claim(5, { refines: ["c2"], entities: ["e1", "e2"] }),
    claim(6, { status: "open" }),
    claim(7, { refines: ["c6"] }),
    claim(8),
    claim(9, { contradicts: ["c8"] }),
    claim(10, { status: "tentative", reconciles: ["c8", "c9"] }),
    claim(11, { refines: ["c10"] }),
    claim(12, { refines: ["c11"] }),
    claim(13, { entities: ["e3"] }),
    // Two claims that stand for the same earlier one, so its history shows twice.
    claim(14, { supersedes: ["c1"] }),
  ],
  obligations: [
    { address: "o1", text: "Check the peak", entities: ["e1"], turn },
    { address: "o2", text: "Check the floor", entities: ["e1"], turn },
  ],
  reflections: [
    { address: "r1", text: "Calls are tokens", entities: ["e1"], turn },
    { address: "r2", text: "The peak holds", discharges: ["o1"], turn },
    { address: "r3", text: "A place", netElements: [{ id: "queue" }], turn },
  ],
  comments: [],
};

const renderDocument = (
  projection: ReturnType<typeof projectLedger>,
  showReflections: boolean,
) =>
  render(
    <LedgerDocument
      projection={projection}
      options={{
        traced: new Set(),
        changed: new Map(),
        showReflections,
        onSelectNetElements: () => {},
        openNetElements: () => [],
      }}
    />,
  ).container;

test.each([true, false])(
  "first occurrences are listed in the order the document shows them, with reflections shown: %s",
  (showReflections) => {
    const projection = projectLedger(ledger);
    const shown = [
      ...renderDocument(projection, showReflections).querySelectorAll(
        "[data-ledger-address]",
      ),
    ].map((element) => element.getAttribute("data-ledger-address"));
    const first = [...firstShownIn(projection, showReflections).keys()];
    expect(first).toEqual([...new Set(shown)]);
    // Everything in the Ledger is there, but for reflections while they are hidden.
    expect(first.toSorted()).toEqual(
      [
        ...ledger.entities,
        ...ledger.claims,
        ...ledger.obligations,
        ...ledger.reflections.filter(
          ({ discharges }) => showReflections || discharges !== undefined,
        ),
      ]
        .map(({ address }) => address)
        .toSorted(),
    );
  },
);

test("a detail of a proposed reconciliation is drawn beneath it", () => {
  const container = renderDocument(projectLedger(ledger), false);
  const parentOf = (address: string) =>
    container
      .querySelector(`[data-ledger-address="${address}"]`)
      ?.closest("li")
      ?.parentElement?.closest("li")
      ?.querySelector("[data-ledger-address]")
      ?.getAttribute("data-ledger-address");
  expect(parentOf("c11")).toBe("c10");
  expect(parentOf("c12")).toBe("c11");
});

test("first occurrences are found 10,000 refinements deep", () => {
  const depth = 10_000;
  const first = firstShownIn(
    projectLedger({
      ...ledger,
      claims: Array.from({ length: depth }, (_, index) =>
        claim(index + 1, index === 0 ? {} : { refines: [`c${index}`] }),
      ),
      obligations: [],
      reflections: [],
    }),
    false,
  );
  expect(first.get("c3")).toBe("e1/c1/c2/c3");
  expect([...first.keys()].slice(0, depth + 1)).toEqual([
    "e1",
    ...Array.from({ length: depth }, (_, index) => `c${index + 1}`),
  ]);
});
