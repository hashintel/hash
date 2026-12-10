/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import {
  brunchSignals,
  ledgerCommentsMessage,
  parseLedgerComments,
  type LedgerHistoryMessage,
} from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { pendingCommentsFor } from "./brunch-ledger-comments";
import { BrunchLedgerCommentsBar } from "./brunch-ledger-comments-bar";
import { foldBrunchLedgerHistory } from "./brunch-ledger-history";
import { BrunchLedgerPane, type LedgerCanvas } from "./brunch-ledger-pane";

import type { PetrinautAiComposerControlContext } from "../chat/ai-assistant-composer-control";
import type { SDCPN } from "@hashintel/petrinaut-core";

// jsdom does not implement scrolling or layout.
const scrollIntoView = vi.fn();
Element.prototype.scrollIntoView = scrollIntoView;
Range.prototype.getBoundingClientRect = () =>
  window.document.body.getBoundingClientRect();

afterEach(cleanup);

const reservoir = [
  "entity/create",
  {
    name: "Hillcrest service reservoir",
    kind: "resource",
    origin: "stated",
    status: "confirmed",
  },
];

const commit = (
  toolCallId: string,
  overrides: Record<string, unknown> = {},
  entries: unknown[] = [reservoir],
  ids: string[] = ["e1"],
) => ({
  type: "dynamic-tool",
  toolName: "ledger_commit",
  toolCallId,
  state: "output-available",
  input: { entries },
  output: {
    status: "recorded",
    commitId: toolCallId,
    revision: 1,
    ids,
  },
  ...overrides,
});

const assistant = (...parts: unknown[]): LedgerHistoryMessage => ({
  id: "assistant",
  role: "assistant",
  purpose: "assistant",
  parts,
});

const user = (id: string, text: string): LedgerHistoryMessage => ({
  id,
  role: "user",
  purpose: "user",
  parts: [{ type: "text", text }],
});

/** One turn whose commit records the reservoir, a claim about it and a reflection naming the Reservoir place. */
const reflected = [
  user("user-1", "The reservoir holds a day of supply."),
  assistant(
    commit(
      "ledger-1",
      {},
      [
        reservoir,
        [
          "claim/create",
          {
            text: "The reservoir holds a day of supply.",
            entities: ["$0"],
            origin: "stated",
            status: "confirmed",
          },
        ],
        [
          "reflection/create",
          {
            text: "The Reservoir place stands in for the stored volume.",
            netElements: [{ id: "reservoir" }],
            claims: ["$1"],
          },
        ],
      ],
      ["e1", "c1", "r1"],
    ),
  ),
];

const reservoirPlace = {
  type: "place",
  id: toPetrinautId("reservoir"),
} as const;

test("renders accepted commits as a document whose records carry their addresses, not as visible IDs", () => {
  render(
    <BrunchLedgerPane canvas={beside()} messages={[assistant(commit("c1"))]} />,
  );
  const document = screen.getByTestId("brunch-ledger-document");
  expect(document.textContent).toContain("Hillcrest service reservoir");
  expect(document.textContent).not.toContain("e1");
  expect(document.querySelector('[data-ledger-address="e1"]')).not.toBeNull();
});

test("shows a threshold's stated timing beside the timing nobody has given yet", () => {
  const entries = [
    [
      "entity/create",
      {
        name: "30 °C inlet limit",
        kind: "threshold",
        origin: "stated",
        status: "confirmed",
      },
    ],
    [
      "claim/create",
      {
        text: "Rack inlet stays at or below 30 °C throughout the incident.",
        entities: ["$0"],
        origin: "stated",
        status: "confirmed",
      },
    ],
    [
      "claim/create",
      {
        text: "When the 30 °C limit must hold: unasked, whether any reading above it counts or only a sustained one.",
        entities: ["$0"],
        origin: "inferred",
        status: "open",
      },
    ],
  ];
  render(
    <BrunchLedgerPane
      canvas={beside()}
      messages={[
        assistant(commit("ledger-1", {}, entries, ["e1", "c1", "c2"])),
      ]}
    />,
  );
  const sectionUnder = (name: string) =>
    screen.getByRole("heading", { name }).closest("section")?.textContent ?? "";
  const thresholds = sectionUnder("Thresholds");
  expect(thresholds).toContain(
    "Rack inlet stays at or below 30 °C throughout the incident.",
  );
  expect(thresholds).toContain("When the 30 °C limit must hold: unasked");
  const questions = sectionUnder("Open questions");
  expect(questions).toContain("When the 30 °C limit must hold: unasked");
  expect(questions).toContain("Concerns: 30 °C inlet limit.");
});

test("never shows refused, failed, pending or unbound commits", () => {
  for (const part of [
    commit("refused", {
      output: {
        status: "refused",
        applied: false,
        code: "unknown-address",
        message: "No such record.",
        revision: 0,
      },
    }),
    commit("failed", { state: "output-error", output: undefined }),
    commit("pending", { state: "input-available", output: undefined }),
    commit("unbound", {
      output: {
        status: "recorded",
        commitId: "another-call",
        revision: 1,
        ids: ["e1"],
      },
    }),
  ]) {
    const { container, unmount } = render(
      <BrunchLedgerPane canvas={beside()} messages={[assistant(part)]} />,
    );
    expect(container.textContent).toContain(
      "Nothing is recorded in the Ledger yet.",
    );
    expect(container.textContent).not.toContain("Hillcrest service reservoir");
    unmount();
  }
});

test("counts accepted commits as activity, not net changes or reads", () => {
  const settledChange = {
    type: "dynamic-tool",
    toolName: "addPlace",
    toolCallId: "canonical-call",
    state: "output-available",
    input: { id: "queue" },
    output: {
      brunchBrowserResult: true,
      output: { applied: true },
      metadata: { documentRevision: { before: "one", after: "two" } },
    },
  };
  const unchangedRead = {
    ...settledChange,
    toolName: "getLatestNetDefinition",
    toolCallId: "read-call",
    output: {
      brunchBrowserResult: true,
      output: {},
      metadata: { documentRevision: { before: "two" } },
    },
  };
  expect(
    foldBrunchLedgerHistory([
      assistant(commit("c1"), settledChange, unchangedRead),
    ]).activityIdentities,
  ).toEqual(["c1"]);
});

test("explains a selected net element from the reflection naming it, and marks the records behind it", () => {
  render(
    <BrunchLedgerPane
      messages={reflected}
      canvas={beside({ selection: [reservoirPlace] })}
    />,
  );
  const basis = screen.getByRole("complementary", {
    name: "Basis of the selection",
  });
  expect(basis.textContent).toContain(
    "The Reservoir place stands in for the stored volume.",
  );
  expect(basis.textContent).toContain("The reservoir holds a day of supply.");
  expect(basis.textContent).toContain("“The reservoir holds a day of supply.”");
  const document = screen.getByTestId("brunch-ledger-document");
  expect(document.hasAttribute("data-tracing")).toBe(true);
  expect(scrollIntoView).toHaveBeenCalled();
  for (const address of ["e1", "c1"])
    expect(
      document
        .querySelector(`[data-ledger-address="${address}"]`)
        ?.hasAttribute("data-traced"),
    ).toBe(true);
});

test("says no reasoning was recorded for a selected element no reflection names", () => {
  render(
    <BrunchLedgerPane
      messages={reflected}
      canvas={beside({
        selection: [{ type: "place", id: toPetrinautId("elsewhere") }],
      })}
    />,
  );
  expect(
    screen.getByRole("complementary", { name: "Basis of the selection" })
      .textContent,
  ).toContain("Brunch recorded no reasoning for the selected net elements.");
  expect(
    screen.getByTestId("brunch-ledger-document").querySelector("[data-traced]"),
  ).toBeNull();
});

test("shows reflections under their entities only when switched on, and selects their net elements", async () => {
  const onSelectNetElements = vi.fn();
  render(
    <BrunchLedgerPane
      messages={reflected}
      canvas={beside({ select: onSelectNetElements })}
    />,
  );
  const document = screen.getByTestId("brunch-ledger-document");
  expect(document.querySelector('[data-ledger-address="r1"]')).toBeNull();

  fireEvent.click(
    screen.getByRole("checkbox", { name: "Show Brunch’s reflections" }),
  );
  await waitFor(() =>
    expect(document.querySelector('[data-ledger-address="r1"]')).not.toBeNull(),
  );

  fireEvent.click(screen.getByRole("button", { name: "Show in net" }));
  expect(onSelectNetElements).toHaveBeenCalledWith([reservoirPlace]);
});

test("offers no selection for a reflection whose element the open net lacks", async () => {
  render(
    <BrunchLedgerPane
      messages={reflected}
      canvas={beside({ net: { ...earlierVersion, places: [] } })}
    />,
  );
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Show Brunch’s reflections" }),
  );
  await waitFor(() =>
    expect(
      screen
        .getByTestId("brunch-ledger-document")
        .querySelector('[data-ledger-address="r1"]'),
    ).not.toBeNull(),
  );
  expect(screen.queryByRole("button", { name: "Show in net" })).toBeNull();
});

/** The reflected turn, plus a reflection on an arc and one on a place only a later version has. */
const reflectedAcrossVersions = [
  ...reflected,
  assistant(
    commit(
      "ledger-2",
      {},
      [
        [
          "reflection/create",
          {
            text: "The draw arc takes supply out of the reservoir.",
            netElements: [
              {
                id: `$A_${toPetrinautId("draw")}___place:${toPetrinautId("reservoir")}`,
              },
            ],
            entities: ["e1"],
          },
        ],
        [
          "reflection/create",
          {
            text: "The Overflow place holds what the reservoir sheds.",
            netElements: [{ id: "reservoir" }, { id: "overflow" }],
            entities: ["e1"],
          },
        ],
      ],
      ["r2", "r3"],
    ),
  ),
];

const place = (id: string) => ({
  id: toPetrinautId(id),
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

/** The earlier version: the reservoir and the draw transition, without the overflow. */
const earlierVersion = {
  places: [place("reservoir")],
  transitions: [
    {
      id: toPetrinautId("draw"),
      name: "Draw",
      inputArcs: [],
      outputArcs: [
        {
          endpoint: { kind: "place", placeId: toPetrinautId("reservoir") },
          weight: 1,
        },
      ],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
} satisfies SDCPN;

/** The canvas beside the pane: the earlier version open, nothing selected. */
const beside = (canvas: Partial<LedgerCanvas> = {}): LedgerCanvas => ({
  net: earlierVersion,
  selection: [],
  select: vi.fn(),
  ...canvas,
});

test("marks reflections on elements the open version lacks, and leaves the records unchanged", async () => {
  const { rerender } = render(
    <BrunchLedgerPane messages={reflectedAcrossVersions} canvas={beside()} />,
  );
  const document = screen.getByTestId("brunch-ledger-document");
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Show Brunch’s reflections" }),
  );
  await waitFor(() =>
    expect(document.querySelector('[data-ledger-address="r3"]')).not.toBeNull(),
  );
  const before = document.textContent;
  expect(before).not.toContain("not in this version");

  // The open net alone marks nothing until another saved version is loaded.
  rerender(
    <BrunchLedgerPane
      messages={reflectedAcrossVersions}
      canvas={beside()}
      versionLoaded
    />,
  );
  const marked = (address: string) =>
    document
      .querySelector(`[data-ledger-address="${address}"]`)
      ?.closest("li")
      ?.textContent.includes("not in this version");
  expect(marked("r1")).toBe(false);
  expect(marked("r2")).toBe(false);
  expect(marked("r3")).toBe(true);
  expect(document.textContent.match(/not in this version/g)).toHaveLength(1);
  // Entities and claims read as before; only the mark is added.
  expect(document.textContent.replace(" not in this version", "")).toBe(before);
});

test("renders a history recorded with kinded addresses with all of its records", async () => {
  const messages = [
    user("user-1", "The reservoir holds a day of supply."),
    assistant(
      commit(
        "ledger-1",
        {},
        [
          reservoir,
          [
            "claim/create",
            {
              text: "The reservoir holds a day of supply.",
              entities: ["$0"],
              origin: "stated",
              status: "confirmed",
            },
          ],
          [
            "reflection/create",
            {
              text: "The Reservoir place stands in for the stored volume.",
              netElements: [{ kind: "place", id: "reservoir" }],
              claims: ["$1"],
            },
          ],
        ],
        ["e1", "c1", "r1"],
      ),
      commit(
        "ledger-2",
        {},
        [
          [
            "reflection/create",
            {
              text: "The draw empties the reservoir.",
              netElements: [{ id: "draw" }],
              claims: ["c1"],
            },
          ],
        ],
        ["r2"],
      ),
      commit(
        "ledger-3",
        {},
        [
          [
            "entity/create",
            {
              name: "Overflow channel",
              kind: "resource",
              origin: "stated",
              status: "confirmed",
            },
          ],
        ],
        ["e2"],
      ),
    ),
  ];
  render(
    <BrunchLedgerPane messages={messages} canvas={beside()} versionLoaded />,
  );
  const document = screen.getByTestId("brunch-ledger-document");
  expect(document.textContent).toContain("Overflow channel");
  expect(document.textContent).toContain("Hillcrest service reservoir");
  expect(document.textContent).toContain(
    "The reservoir holds a day of supply.",
  );

  fireEvent.click(
    screen.getByRole("checkbox", { name: "Show Brunch’s reflections" }),
  );
  await waitFor(() =>
    expect(document.querySelector('[data-ledger-address="r1"]')).not.toBeNull(),
  );
  expect(document.querySelector('[data-ledger-address="r2"]')).not.toBeNull();
});

const selectText = (element: Element) => {
  const range = window.document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  act(() => {
    window.document.dispatchEvent(new Event("selectionchange"));
  });
};

test("comments on the records a selection touches, and keeps the comment pending under the first of them", async () => {
  const comments = pendingCommentsFor({}, "conversation");
  render(
    <BrunchLedgerPane
      canvas={beside()}
      messages={reflected}
      comments={comments}
    />,
  );
  const document = screen.getByTestId("brunch-ledger-document");
  const claim = document.querySelector('[data-ledger-address="c1"]');
  if (!claim) throw new Error("The claim is not rendered.");

  selectText(claim);
  fireEvent.click(screen.getByRole("button", { name: "Comment" }));
  const form = screen.getByRole("dialog", { name: "Comment on the Ledger" });
  expect(form.textContent).toContain("“The reservoir holds a day of supply.");
  fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
    target: { value: "Only in winter." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add comment" }));

  const [added] = comments.get().comments;
  expect(added).toMatchObject({
    records: ["c1"],
    text: "Only in winter.",
  });
  expect(added?.quote).toContain("The reservoir holds a day of supply.");
  await waitFor(() =>
    expect(document.querySelector("[data-pending-comment]")).not.toBeNull(),
  );
  expect(claim.hasAttribute("data-commented")).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
    target: { value: "  Only in summer.  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.queryByRole("textbox", { name: "Comment" })).toBeNull();
  expect(comments.get().comments[0]?.text).toBe("Only in summer.");

  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() =>
    expect(document.querySelector("[data-pending-comment]")).toBeNull(),
  );
});

test("Send uses the current edit without Save, keeps it on failure, and Cancel before Send restores the original", async () => {
  const net = createPetrinaut({
    document: createJsonDocHandle({
      initial: { places: [], transitions: [] },
    }),
  }).definition;
  const comments = pendingCommentsFor(net, "conversation");
  const added = comments.add({ records: ["c1"], text: "Only in winter." });
  let failSend = () => {};
  const submitText = vi.fn<PetrinautAiComposerControlContext["submitText"]>(
    () =>
      new Promise((_resolve, reject) => {
        failSend = () => reject(new Error("offline"));
      }),
  );
  const context: PetrinautAiComposerControlContext = {
    conversationId: "conversation",
    messages: [],
    status: "ready",
    submitText,
    stop: async () => {},
  };
  const view = (paneKey: string) => (
    <>
      <BrunchLedgerPane
        canvas={beside()}
        key={paneKey}
        messages={reflected}
        comments={comments}
      />
      <BrunchLedgerCommentsBar context={context} net={net} />
    </>
  );
  const { rerender } = render(view("original"));

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
    target: { value: "An abandoned change." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText("Only in winter.")).not.toBeNull();
  expect(comments.get().comments[0]?.text).toBe("Only in winter.");

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
    target: { value: "Only in summer." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(submitText).toHaveBeenCalledOnce();
  expect(parseLedgerComments(submitText.mock.calls[0]?.[0].text ?? "")).toEqual(
    [{ ...added, text: "Only in summer." }],
  );
  expect(screen.getByRole("textbox", { name: "Comment" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty(
    "disabled",
    true,
  );

  await act(async () => failSend());
  expect(screen.getByRole("button", { name: "Retry" })).not.toBeNull();
  expect(screen.getByRole("textbox", { name: "Comment" })).toHaveProperty(
    "value",
    "Only in summer.",
  );
  expect(screen.getByRole("textbox", { name: "Comment" })).toHaveProperty(
    "disabled",
    false,
  );
  rerender(view("remounted"));
  expect(screen.getByText("Only in summer.")).not.toBeNull();
});

test("shows a pending comment once, though its record appears under several entities", () => {
  const comments = pendingCommentsFor({}, "conversation");
  comments.add({ records: ["c1"], text: "Only in winter." });
  render(
    <BrunchLedgerPane
      canvas={beside()}
      messages={[
        assistant(
          commit(
            "ledger-1",
            {},
            [
              reservoir,
              [
                "entity/create",
                {
                  name: "Supply mains",
                  kind: "resource",
                  origin: "stated",
                  status: "confirmed",
                },
              ],
              [
                "claim/create",
                {
                  text: "The reservoir feeds the mains for a day.",
                  entities: ["$0", "$1"],
                  origin: "stated",
                  status: "confirmed",
                },
              ],
              [
                "obligation/create",
                { text: "Check the day's supply in a run.", claims: ["$2"] },
              ],
            ],
            ["e1", "e2", "c1", "o1"],
          ),
        ),
      ]}
      comments={comments}
    />,
  );
  const document = screen.getByTestId("brunch-ledger-document");
  expect(document.querySelectorAll('[data-ledger-address="c1"]')).toHaveLength(
    2,
  );
  expect(document.querySelectorAll("[data-pending-comment]")).toHaveLength(1);
});

test.each([false, true])(
  "shows one pending note for a shared ancestor, including a merged history DAG (%s)",
  (mergeBranches) => {
    const comments = pendingCommentsFor({}, "conversation");
    comments.add({ records: ["c1"], text: "Check the original capacity." });
    const replacement = (text: string, supersedes: string[]) => [
      "claim/create",
      {
        text,
        entities: ["e1"],
        origin: "stated",
        status: "confirmed",
        supersedes,
      },
    ];
    const messages = [
      ...reflected,
      assistant(
        commit(
          "branches",
          {},
          [
            replacement("Winter capacity", ["c1"]),
            replacement("Summer capacity", ["c1"]),
            ...(mergeBranches
              ? [replacement("Seasonal capacity", ["$0", "$1"])]
              : []),
          ],
          mergeBranches ? ["c2", "c3", "c4"] : ["c2", "c3"],
        ),
      ),
    ];
    render(
      <BrunchLedgerPane
        canvas={beside()}
        messages={messages}
        comments={comments}
      />,
    );
    const document = screen.getByTestId("brunch-ledger-document");
    expect(document.textContent).toContain(
      mergeBranches ? "Seasonal capacity" : "Summer capacity",
    );
    expect(
      document.querySelectorAll('[data-ledger-address="c1"]'),
    ).toHaveLength(2);
    expect(document.querySelectorAll("[data-pending-comment]")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getAllByRole("textbox", { name: "Comment" })).toHaveLength(1);
  },
);

test("offers no comment on a selection outside the records", () => {
  render(
    <BrunchLedgerPane
      canvas={beside()}
      messages={reflected}
      comments={pendingCommentsFor({}, "conversation")}
    />,
  );
  const heading = screen
    .getByTestId("brunch-ledger-document")
    .querySelector("h1");
  if (!heading) throw new Error("The title is not rendered.");
  selectText(heading);
  expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
});

test("marks the records of a sent comment until Brunch resolves it", () => {
  const sent = {
    id: "signal-1",
    role: "system",
    purpose: "dispatch",
    signal: { tagName: brunchSignals.ledgerComments },
    parts: [
      {
        type: "text",
        text: ledgerCommentsMessage([
          { id: "n1", records: ["c1"], text: "Only in winter." },
        ]).body,
        state: "done",
      },
    ],
  } satisfies LedgerHistoryMessage;
  const { unmount } = render(
    <BrunchLedgerPane canvas={beside()} messages={[...reflected, sent]} />,
  );
  expect(
    screen.getByRole("button", {
      name: "Comments waiting for Brunch: Only in winter.",
    }),
  ).not.toBeNull();
  unmount();

  render(
    <BrunchLedgerPane
      canvas={beside()}
      messages={[
        ...reflected,
        sent,
        assistant(
          commit(
            "ledger-2",
            {},
            [
              [
                "claim/create",
                {
                  text: "The reservoir holds a day of supply in winter.",
                  entities: ["e1"],
                  origin: "stated",
                  status: "confirmed",
                  supersedes: ["c1"],
                  resolves: ["n1"],
                },
              ],
            ],
            ["c2"],
          ),
        ),
      ]}
    />,
  );
  expect(
    screen.queryByRole("button", { name: /Comments waiting for Brunch/ }),
  ).toBeNull();
});

/** Each marked record occurrence, in document order, with how the latest turn changed it. */
const latestTurnMarks = () =>
  [
    ...screen
      .getByTestId("brunch-ledger-document")
      .querySelectorAll<HTMLElement>("[data-ledger-change]"),
  ].map(({ dataset }) => `${dataset.ledgerAddress} ${dataset.ledgerChange}`);

test("marks every occurrence the latest turn added or changed, but not what a replacement superseded", () => {
  const owed = [
    "obligation/create",
    { text: "A run shows a day of supply.", entities: ["e1"] },
  ];
  const latestTurn = [
    ...reflected,
    assistant(commit("ledger-owed", {}, [owed], ["o1"])),
    user("user-2", "It holds two days, and a pump fills it."),
    assistant(
      commit(
        "ledger-2",
        {},
        [
          [
            "entity/create",
            {
              name: "Booster pump",
              kind: "resource",
              origin: "stated",
              status: "confirmed",
            },
          ],
          [
            "claim/create",
            {
              text: "The reservoir and its pump hold two days of supply.",
              entities: ["e1", "$0"],
              origin: "stated",
              status: "confirmed",
              supersedes: ["c1"],
            },
          ],
          [
            "reflection/create",
            {
              text: "A run held two days of supply.",
              discharges: ["o1"],
            },
          ],
        ],
        ["e2", "c2", "r2"],
      ),
      commit("refused-2", {
        output: {
          status: "refused",
          applied: false,
          code: "unknown-address",
          message: "No such record.",
          revision: 3,
        },
      }),
    ),
  ];
  // The replacement shows under both its entities; the met obligation and
  // the reflection meeting it show under Checks met.
  const expected = [
    "c2 updated",
    "e2 added",
    "c2 updated",
    "o1 updated",
    "r2 added",
  ];
  const { unmount } = render(
    <BrunchLedgerPane canvas={beside()} messages={latestTurn} />,
  );
  expect(latestTurnMarks()).toEqual(expected);
  const document = screen.getByTestId("brunch-ledger-document");
  // The superseded claim stays as struck-through context, without a mark.
  const superseded = [
    ...document.querySelectorAll<HTMLElement>('[data-ledger-address="c1"]'),
  ];
  expect(superseded).toHaveLength(2);
  for (const occurrence of superseded) {
    expect(occurrence.textContent).toContain(
      "The reservoir holds a day of supply.",
    );
    expect(occurrence.dataset.ledgerChange).toBeUndefined();
  }
  unmount();

  // Remounted from the same history, as after a reload or a tab switch.
  const { unmount: unmountAgain } = render(
    <BrunchLedgerPane canvas={beside()} messages={latestTurn} />,
  );
  expect(latestTurnMarks()).toEqual(expected);
  unmountAgain();

  // A dismissed latest turn keeps its records and drops only their marks.
  const { unmount: unmountDismissed } = render(
    <BrunchLedgerPane
      canvas={beside()}
      messages={latestTurn}
      highlightChanges={false}
    />,
  );
  expect(latestTurnMarks()).toEqual([]);
  expect(screen.getByTestId("brunch-ledger-document").textContent).toContain(
    "Booster pump",
  );
  unmountDismissed();

  // A next turn clears the marks until it changes something.
  render(
    <BrunchLedgerPane
      canvas={beside()}
      messages={[...latestTurn, user("user-3", "That is all for now.")]}
    />,
  );
  expect(latestTurnMarks()).toEqual([]);
});
