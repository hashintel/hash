/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { foldLedgerHistory } from "./history";
import { LedgerPane, type LedgerCanvas } from "./pane";
import { reflectionsSwitchLabel } from "./wording";

import type { LedgerCitation } from "../chat/markdown/ledger-record-link";

// jsdom does not implement scrolling.
const scrollIntoView = vi.fn();
Element.prototype.scrollIntoView = scrollIntoView;

beforeEach(() => scrollIntoView.mockClear());
afterEach(cleanup);

const entity = (name: string, status = "confirmed") => [
  "entity/create",
  { name, kind: "resource", origin: "stated", status },
];
const claim = (
  text: string,
  entities: string[],
  {
    status = "confirmed",
    ...edges
  }: {
    status?: string;
    supersedes?: string[];
    refines?: string[];
    contradicts?: string[];
    reconciles?: string[];
  } = {},
) => [
  "claim/create",
  {
    text,
    entities,
    origin: "stated",
    status,
    ...edges,
  },
];
const obligation = (text: string) => [
  "obligation/create",
  { text, entities: ["$0"] },
];
const reflection = (text: string, references: Record<string, unknown>) => [
  "reflection/create",
  { text, ...references },
];

const recorded = (entries: unknown[], ids: string[]) =>
  foldLedgerHistory([
    {
      id: "user",
      role: "user",
      purpose: "user",
      parts: [{ type: "text", text: "The reservoir holds a day of supply." }],
    },
    {
      id: "assistant",
      role: "assistant",
      purpose: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "ledger_commit",
          toolCallId: "ledger-1",
          state: "output-available",
          input: {
            entries,
          },
          output: {
            status: "recorded",
            commitId: "ledger-1",
            revision: 1,
            ids,
          },
        },
      ],
    },
  ]);

const history = recorded(
  [
    entity("Reservoir"),
    entity("Old pump", "out-of-scope"),
    claim("It holds a day.", ["$0"]),
    claim("It holds two days.", ["$0"], { supersedes: ["$2"] }),
    claim("How fast does it drain?", ["$0"], { status: "open" }),
    claim("It never overflows.", ["$0"]),
    claim("Does it overflow?", [], {
      status: "open",
      supersedes: ["$5"],
    }),
    obligation("Run a dry day."),
    obligation("Run a normal day."),
    reflection("The normal day ran.", { discharges: ["$8"] }),
    reflection("The place is the stored volume.", {
      entities: ["$0"],
      netElements: [{ id: "reservoir" }],
    }),
    reflection("The overflow is left out.", {
      netElements: [{ id: "overflow" }],
    }),
  ],
  ["e1", "e2", "c1", "c2", "c3", "c4", "c5", "o1", "o2", "r1", "r2", "r3"],
);

const selected = { type: "place", id: toPetrinautId("reservoir") } as const;

const canvas = (selection: LedgerCanvas["selection"] = []): LedgerCanvas => ({
  net: {
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
  },
  selection,
  select: vi.fn(),
});

const pane = (
  citation?: LedgerCitation,
  selection?: LedgerCanvas["selection"],
) => (
  <LedgerPane
    history={history}
    citation={citation}
    canvas={canvas(selection)}
  />
);

const addressesOf = (selector: string) => [
  ...new Set(
    [...document.querySelectorAll<HTMLElement>(selector)].map(
      ({ dataset }) => dataset.ledgerAddress,
    ),
  ),
];
const traced = () => addressesOf("[data-traced]");
const reflectionsSwitch = () =>
  screen.getByRole<HTMLInputElement>("checkbox", {
    name: (name) =>
      name.startsWith(reflectionsSwitchLabel({ held: 0, added: 0 })),
  });
const reflectionsShown = () => reflectionsSwitch().checked;
const clearControl = () =>
  screen.queryByRole("button", { name: "Clear highlight" });

/** The record a cited one is drawn beneath. */
const citedBeneath = () =>
  document
    .querySelector("[data-traced]")
    ?.closest("li")
    ?.parentElement?.closest("li")
    ?.querySelector<HTMLElement>("[data-ledger-address]")?.dataset
    .ledgerAddress;

const disputed = recorded(
  [
    entity("Reservoir"),
    claim("It holds a day.", ["$0"]),
    claim("It holds two days.", ["$0"], {
      status: "tentative",
      contradicts: ["$1"],
    }),
    claim("It holds two days in winter.", ["$0"], {
      status: "tentative",
      reconciles: ["$1", "$2"],
    }),
    claim("Winter ends in March.", ["$0"], { refines: ["$3"] }),
  ],
  ["e1", "c1", "c2", "c3", "c4"],
);
const settled = recorded(
  [
    entity("Reservoir"),
    claim("It holds a day.", ["$0"]),
    claim("It holds two days.", ["$0"], { supersedes: ["$1"] }),
  ],
  ["e1", "c1", "c2"],
);

test.each([
  ["a claim an open question replaced", history, "c4", "c5", true],
  ["a detail of a proposed reconciliation", disputed, "c4", "c3", true],
  ["a claim a standing one replaced", settled, "c1", "c2", false],
])(
  "marks %s, without showing reflections",
  (_, ledgerHistory, address, beneath, hasQuestions) => {
    render(
      <LedgerPane
        history={ledgerHistory}
        citation={{ address }}
        canvas={canvas()}
      />,
    );
    expect(traced()).toEqual([address]);
    expect(citedBeneath()).toBe(beneath);
    expect(reflectionsShown()).toBe(false);
    expect(screen.queryByText("Open questions") !== null).toBe(hasQuestions);
  },
);

test("a canvas selection scrolls no further than it must, and clearing a citation without one scrolls nowhere", () => {
  const { rerender } = render(pane(undefined, [selected]));
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({
    block: "nearest",
    behavior: "smooth",
  });

  rerender(pane({ address: "c5" }));
  scrollIntoView.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Clear highlight" }));
  expect(traced()).toEqual([]);
  expect(scrollIntoView).not.toHaveBeenCalled();
});

test("marks and scrolls to the cited record, moves focus to the Ledger, and does so again for the same record", () => {
  const { rerender } = render(pane());
  expect(clearControl()).toBeNull();
  rerender(pane({ address: "c2" }));
  expect(traced()).toEqual(["c2"]);
  const ledger = screen.getByRole("region", { name: "Ledger" });
  expect(document.activeElement).toBe(ledger);
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({
    block: "center",
    behavior: "smooth",
  });

  scrollIntoView.mockClear();
  ledger.blur();
  rerender(pane({ address: "c2" }));
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({
    block: "center",
    behavior: "smooth",
  });
  expect(scrollIntoView.mock.contexts[0]).toBe(
    document.querySelector('[data-ledger-address="c2"]'),
  );
  expect(document.activeElement).toBe(ledger);
});

test("shows reflections only for a cited record they hide", () => {
  const { rerender } = render(pane());
  // Shown under Checks met, whatever the switch says.
  rerender(pane({ address: "r1" }));
  expect(traced()).toEqual(["r1"]);
  expect(reflectionsShown()).toBe(false);

  scrollIntoView.mockClear();
  rerender(pane({ address: "r3" }));
  expect(traced()).toEqual(["r3"]);
  expect(reflectionsShown()).toBe(true);
  expect(scrollIntoView).toHaveBeenCalled();
});

test("the citation outlasts a render, and ends for good when the canvas selection changes", () => {
  const citation = { address: "c5" };
  const { rerender } = render(pane(citation, [selected]));
  expect(traced()).toEqual(["c5"]);
  rerender(pane(citation, [{ ...selected }]));
  expect(traced()).toEqual(["c5"]);

  rerender(pane(citation, []));
  expect(traced()).toEqual([]);
  expect(clearControl()).toBeNull();
  rerender(pane(citation, [selected]));
  expect(traced()).toContain("e1");
  expect(traced()).not.toContain("c5");
});

test("clearing the citation shows the canvas trace again and keeps focus in the Ledger", () => {
  const { rerender } = render(pane(undefined, [selected]));
  const canvasTrace = traced();
  expect(canvasTrace).toContain("e1");
  rerender(pane({ address: "c5" }, [selected]));
  expect(traced()).toEqual(["c5"]);

  const clear = screen.getByRole("button", { name: "Clear highlight" });
  clear.focus();
  fireEvent.click(clear);
  expect(traced()).toEqual(canvasTrace);
  expect(clearControl()).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("region", { name: "Ledger" }),
  );
});

test("a citation withdrawn by the chat ends", () => {
  const { rerender } = render(pane({ address: "c5" }));
  expect(traced()).toEqual(["c5"]);
  rerender(pane());
  expect(traced()).toEqual([]);
  expect(clearControl()).toBeNull();
});

/** Works the reflections switch and waits until the Ledger draws or drops them. */
const showReflections = async (shown: boolean) => {
  fireEvent.click(reflectionsSwitch());
  await waitFor(() =>
    expect(addressesOf("[data-ledger-address]").includes("r3")).toBe(shown),
  );
};

test("hiding reflections ends the citation of one they hid, until it is cited again", async () => {
  const { rerender } = render(pane(undefined, [selected]));
  const canvasTrace = traced();
  expect(canvasTrace).toContain("e1");
  rerender(pane({ address: "r3" }, [selected]));
  expect(traced()).toEqual(["r3"]);

  await showReflections(false);
  expect(clearControl()).toBeNull();
  expect(traced()).toEqual(canvasTrace);

  rerender(pane({ address: "r3" }, [selected]));
  expect(reflectionsShown()).toBe(true);
  expect(traced()).toEqual(["r3"]);
  expect(clearControl()).not.toBeNull();
});

test("hiding reflections keeps the citation of one still shown under Checks met", async () => {
  render(pane({ address: "r1" }, [selected]));
  await showReflections(true);
  await showReflections(false);
  expect(traced()).toEqual(["r1"]);
  expect(clearControl()).not.toBeNull();
});
