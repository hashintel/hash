/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import {
  brunchSignals,
  generatedArcId,
  ledgerCommentsMessage,
  parseLedgerComments,
  type LedgerHistoryMessage,
} from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { pendingCommentsFor } from "./comments";
import { LedgerCommentsBar } from "./comments-bar";
import { foldLedgerHistory } from "./history";
import { LedgerPane, type LedgerCanvas } from "./pane";
import {
  changedAgainWithoutReasoning,
  changedWithoutReasoning,
  namedThroughNote,
  reasoningAboutTheNetHeading,
  reflectionsSwitchLabel,
} from "./wording";

import type { HostSend } from "../../flue/open-session";
import type { SDCPN } from "@hashintel/petrinaut-core";

// jsdom does not implement scrolling or layout.
const scrollIntoView = vi.fn();
Element.prototype.scrollIntoView = scrollIntoView;
Range.prototype.getBoundingClientRect = () =>
  window.document.body.getBoundingClientRect();

afterEach(cleanup);

/** The reflections switch, whatever count its label carries. */
const reflectionsSwitchName = (name: string) =>
  name.startsWith(reflectionsSwitchLabel({ held: 0, added: 0 }));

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
    <LedgerPane
      canvas={beside()}
      history={foldLedgerHistory([assistant(commit("c1"))])}
    />,
  );
  const document = screen.getByTestId("ledger-document");
  expect(document.textContent).toContain("Hillcrest service reservoir");
  expect(document.textContent).not.toContain("e1");
  expect(document.querySelector('[data-ledger-address="e1"]')).not.toBeNull();
});

test("shows a constraint's stated timing under it, and the timing nobody has given under Open questions", () => {
  const entries = [
    [
      "entity/create",
      {
        name: "30 °C inlet limit",
        kind: "constraint",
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
    <LedgerPane
      canvas={beside()}
      history={foldLedgerHistory([
        assistant(commit("ledger-1", {}, entries, ["e1", "c1", "c2"])),
      ])}
    />,
  );
  const sectionUnder = (name: string) =>
    screen.getByRole("heading", { name }).closest("section")?.textContent ?? "";
  const limits = sectionUnder("Limits");
  expect(limits).toContain(
    "Rack inlet stays at or below 30 °C throughout the incident.",
  );
  expect(limits).not.toContain("When the 30 °C limit must hold: unasked");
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
      <LedgerPane
        canvas={beside()}
        history={foldLedgerHistory([assistant(part)])}
      />,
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
    foldLedgerHistory([assistant(commit("c1"), settledChange, unchangedRead)])
      .activityIdentities,
  ).toEqual(["c1"]);
});

test("explains a selected net element from the reflection naming it, and marks the records behind it", () => {
  render(
    <LedgerPane
      history={foldLedgerHistory(reflected)}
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
  const document = screen.getByTestId("ledger-document");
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
    <LedgerPane
      history={foldLedgerHistory(reflected)}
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
    screen.getByTestId("ledger-document").querySelector("[data-traced]"),
  ).toBeNull();
});

test("shows reflections under their entities only when switched on, and selects their net elements", async () => {
  const onSelectNetElements = vi.fn();
  render(
    <LedgerPane
      history={foldLedgerHistory(reflected)}
      canvas={beside({ select: onSelectNetElements })}
    />,
  );
  const document = screen.getByTestId("ledger-document");
  expect(document.querySelector('[data-ledger-address="r1"]')).toBeNull();

  fireEvent.click(
    screen.getByRole("checkbox", { name: reflectionsSwitchName }),
  );
  await waitFor(() =>
    expect(document.querySelector('[data-ledger-address="r1"]')).not.toBeNull(),
  );

  fireEvent.click(screen.getByRole("button", { name: "Show in net" }));
  expect(onSelectNetElements).toHaveBeenCalledWith([reservoirPlace]);
});

test("offers no selection for a reflection whose element the open net lacks", async () => {
  render(
    <LedgerPane
      history={foldLedgerHistory(reflected)}
      canvas={beside({ net: { ...earlierVersion, places: [] } })}
    />,
  );
  fireEvent.click(
    screen.getByRole("checkbox", { name: reflectionsSwitchName }),
  );
  await waitFor(() =>
    expect(
      screen
        .getByTestId("ledger-document")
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

/** The canvas with the overflow place a later turn added. */
const besideOverflow = (canvas: Partial<LedgerCanvas> = {}): LedgerCanvas =>
  beside({
    net: {
      ...earlierVersion,
      places: [...earlierVersion.places, place("overflow")],
    },
    ...canvas,
  });

test("marks reflections on elements the open version lacks, and leaves the records unchanged", async () => {
  const { rerender } = render(
    <LedgerPane
      history={foldLedgerHistory(reflectedAcrossVersions)}
      canvas={beside()}
    />,
  );
  const document = screen.getByTestId("ledger-document");
  fireEvent.click(
    screen.getByRole("checkbox", { name: reflectionsSwitchName }),
  );
  await waitFor(() =>
    expect(document.querySelector('[data-ledger-address="r3"]')).not.toBeNull(),
  );
  const before = document.textContent;
  expect(before).not.toContain("not in this version");

  // The open net alone marks nothing until another saved version is loaded.
  rerender(
    <LedgerPane
      history={foldLedgerHistory(reflectedAcrossVersions)}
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

test("marks a reflection on a type's attribute once that type lost it, though another type holds its ID", async () => {
  const type = (id: string, attributes: string[]) => ({
    id: toPetrinautId(id),
    name: id,
    iconSlug: "circle",
    displayColor: "#000",
    elements: attributes.map((attribute) => ({
      id: toPetrinautId(attribute),
      name: attribute,
      type: "real" as const,
    })),
  });
  const onSizeOf = (typeId: string) => [
    "reflection/create",
    { text: `Sized ${typeId}.`, netElements: [{ id: "size", typeId }] },
  ];
  render(
    <LedgerPane
      history={foldLedgerHistory([
        ...reflected,
        assistant(
          commit(
            "ledger-2",
            {},
            [onSizeOf("order"), onSizeOf("package")],
            ["r2", "r3"],
          ),
        ),
      ])}
      canvas={beside({
        net: {
          ...earlierVersion,
          types: [type("order", []), type("package", ["size"])],
        },
      })}
      versionLoaded
    />,
  );
  fireEvent.click(
    screen.getByRole("checkbox", { name: reflectionsSwitchName }),
  );
  const row = async (text: string) =>
    (await screen.findByText(text)).closest("li")?.textContent;
  expect(await row("Sized order.")).toContain("not in this version");
  expect(await row("Sized package.")).not.toContain("not in this version");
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
    <LedgerPane
      history={foldLedgerHistory(messages)}
      canvas={beside()}
      versionLoaded
    />,
  );
  const document = screen.getByTestId("ledger-document");
  expect(document.textContent).toContain("Overflow channel");
  expect(document.textContent).toContain("Hillcrest service reservoir");
  expect(document.textContent).toContain(
    "The reservoir holds a day of supply.",
  );

  fireEvent.click(
    screen.getByRole("checkbox", { name: reflectionsSwitchName }),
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
    <LedgerPane
      canvas={beside()}
      history={foldLedgerHistory(reflected)}
      comments={comments}
    />,
  );
  const document = screen.getByTestId("ledger-document");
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
  const submitText = vi.fn<HostSend>(
    () =>
      new Promise((resolve) => {
        failSend = () => resolve("not-admitted");
      }),
  );
  const context = { status: "ready" } as const;
  const view = (paneKey: string) => (
    <>
      <LedgerPane
        canvas={beside()}
        key={paneKey}
        history={foldLedgerHistory(reflected)}
        comments={comments}
      />
      <LedgerCommentsBar
        context={context}
        owner="conversation"
        send={submitText}
        net={net}
      />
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
    <LedgerPane
      canvas={beside()}
      history={foldLedgerHistory([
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
      ])}
      comments={comments}
    />,
  );
  const document = screen.getByTestId("ledger-document");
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
      <LedgerPane
        canvas={beside()}
        history={foldLedgerHistory(messages)}
        comments={comments}
      />,
    );
    const document = screen.getByTestId("ledger-document");
    expect(document.textContent).toContain(
      mergeBranches ? "Seasonal capacity" : "Summer capacity",
    );
    expect(
      document.querySelectorAll('[data-ledger-address="c1"]'),
    ).toHaveLength(mergeBranches ? 1 : 2);
    expect(document.querySelectorAll("[data-pending-comment]")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getAllByRole("textbox", { name: "Comment" })).toHaveLength(1);
  },
);

test("shows a conflict's accounts, what is proposed for them, stale claims and every claim's history", () => {
  const claim = (text: string, fields: object = {}) => [
    "claim/create",
    {
      text,
      entities: ["e1"],
      origin: "stated",
      status: "confirmed",
      ...fields,
    },
  ];
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  render(
    <LedgerPane
      canvas={beside()}
      history={foldLedgerHistory([
        assistant(
          commit(
            "ledger-1",
            {},
            [
              [
                "entity/create",
                { name: "Calls", kind: "thing", origin: "stated" },
              ],
              claim("45 an hour"),
              claim("52 an hour", { contradicts: ["$1"] }),
              claim("Transfers explain it", { reconciles: ["$1", "$2"] }),
              claim("Fridays add 5", { refines: ["$1"] }),
              claim("Transfers are off", { contradicts: ["$3"] }),
              claim("Transfers are off since May", { supersedes: ["$5"] }),
              claim("38 an hour", { contradicts: ["$6"] }),
              claim("Holidays differ", {
                status: "tentative",
                reconciles: ["$6", "$7"],
              }),
            ],
            ["e1", "c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8"],
          ),
        ),
      ])}
    />,
  );
  const document = screen.getByTestId("ledger-document");
  const itemOf = (address: string) =>
    [...document.querySelectorAll(`[data-ledger-address="${address}"]`)].map(
      (mark) => mark.closest("li"),
    );
  // Settled claims are under the entity, with the accounts they reconcile unstruck.
  const [settled] = itemOf("c3");
  expect(settled?.textContent).toContain("45 an hour — reconciled");
  expect(settled?.querySelector("s")).toBeNull();
  const questions = screen
    .getByRole("heading", { name: "Open questions" })
    .closest("section");
  // Each account is a record of its own, and keeps what it superseded.
  const [account] = itemOf("c6");
  expect(questions?.contains(account ?? null)).toBe(true);
  expect(account?.querySelector("s")?.textContent).toBe("Transfers are off");
  expect(itemOf("c7")).toHaveLength(1);
  expect(itemOf("c8")[0]?.textContent).toContain(
    "Proposed reconciliation: Holidays differ",
  );
  expect(itemOf("c4")[0]?.textContent).toContain(
    "It refines “45 an hour”, which was reconciled.",
  );
  // React reports a repeated key as an error.
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});

test("offers no comment on a selection outside the records", () => {
  render(
    <LedgerPane
      canvas={beside()}
      history={foldLedgerHistory(reflected)}
      comments={pendingCommentsFor({}, "conversation")}
    />,
  );
  const heading = screen.getByTestId("ledger-document").querySelector("h1");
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
    <LedgerPane
      canvas={beside()}
      history={foldLedgerHistory([...reflected, sent])}
    />,
  );
  expect(
    screen.getByRole("button", {
      name: "Comments waiting for Brunch: Only in winter.",
    }),
  ).not.toBeNull();
  unmount();

  render(
    <LedgerPane
      canvas={beside()}
      history={foldLedgerHistory([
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
      ])}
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
      .getByTestId("ledger-document")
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
    <LedgerPane canvas={beside()} history={foldLedgerHistory(latestTurn)} />,
  );
  expect(latestTurnMarks()).toEqual(expected);
  const document = screen.getByTestId("ledger-document");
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

  // A next turn clears the marks until it changes something.
  render(
    <LedgerPane
      canvas={beside()}
      history={foldLedgerHistory([
        ...latestTurn,
        user("user-3", "That is all for now."),
      ])}
    />,
  );
  expect(latestTurnMarks()).toEqual([]);
});

/** A turn whose commit records only reflections that cite net elements. */
const netOnly = [
  ...reflected,
  user("user-2", "Add the overflow."),
  assistant(
    commit(
      "ledger-2",
      {},
      [
        [
          "reflection/create",
          {
            text: "The Overflow place holds what the reservoir sheds.",
            netElements: [{ id: "overflow" }],
          },
        ],
      ],
      ["r2"],
    ),
  ),
];

test("lists reflections that cite only net elements in their own section when switched on, and selects their net elements", async () => {
  const onSelectNetElements = vi.fn();
  render(
    <LedgerPane
      history={foldLedgerHistory(netOnly)}
      canvas={besideOverflow({ select: onSelectNetElements })}
    />,
  );
  const document = screen.getByTestId("ledger-document");
  expect(document.querySelector('[data-ledger-address="r2"]')).toBeNull();
  expect(
    screen.queryByRole("heading", { name: reasoningAboutTheNetHeading }),
  ).toBeNull();

  fireEvent.click(
    screen.getByRole("checkbox", { name: reflectionsSwitchName }),
  );
  const heading = await screen.findByRole("heading", {
    name: reasoningAboutTheNetHeading,
  });
  const section = heading.closest("section");
  expect(section?.querySelector('[data-ledger-address="r2"]')).not.toBeNull();
  // The reflection under the reservoir entity stays there, not in this section.
  expect(section?.querySelector('[data-ledger-address="r1"]')).toBeNull();
  expect(document.querySelector('[data-ledger-address="r1"]')).not.toBeNull();

  const showInNet = section?.querySelector("button");
  expect(showInNet?.textContent).toBe("Show in net");
  if (showInNet) fireEvent.click(showInNet);
  expect(onSelectNetElements).toHaveBeenCalledWith([
    { type: "place", id: toPetrinautId("overflow") },
  ]);
});

test("has no section for reasoning about the net when every reflection sits under a record", async () => {
  render(
    <LedgerPane history={foldLedgerHistory(reflected)} canvas={beside()} />,
  );
  fireEvent.click(
    screen.getByRole("checkbox", { name: reflectionsSwitchName }),
  );
  await waitFor(() =>
    expect(
      screen
        .getByTestId("ledger-document")
        .querySelector('[data-ledger-address="r1"]'),
    ).not.toBeNull(),
  );
  expect(
    screen.queryByRole("heading", { name: reasoningAboutTheNetHeading }),
  ).toBeNull();
});

test("labels the reflections switch with how many reflections the Ledger holds and how many the latest turn added", () => {
  const reflectionsSwitch = (count: { held: number; added: number }) =>
    screen.getByRole("checkbox", { name: reflectionsSwitchLabel(count) });

  const { unmount } = render(
    <LedgerPane
      history={foldLedgerHistory([assistant(commit("c1"))])}
      canvas={beside()}
    />,
  );
  expect(reflectionsSwitch({ held: 0, added: 0 })).toBeTruthy();
  unmount();

  const { rerender } = render(
    <LedgerPane history={foldLedgerHistory(netOnly)} canvas={beside()} />,
  );
  expect(reflectionsSwitch({ held: 2, added: 1 })).toBeTruthy();
  // Once the user has moved past the latest turn, nothing is new.
  rerender(
    <LedgerPane
      history={foldLedgerHistory(netOnly)}
      canvas={beside()}
      highlightChanges={false}
    />,
  );
  expect(reflectionsSwitch({ held: 2, added: 0 })).toBeTruthy();
});

test("announces a commit of reflections that cite no claim or entity where the Ledger shows them", async () => {
  // The tab's badge counts the commit as something new to read.
  expect(foldLedgerHistory(netOnly).activityIdentities).toEqual([
    ...foldLedgerHistory(reflected).activityIdentities,
    "ledger-2",
  ]);

  const { rerender } = render(
    <LedgerPane
      history={foldLedgerHistory(reflected)}
      canvas={beside()}
      highlightChanges={false}
    />,
  );
  const reflectionsSwitch = screen.getByRole("checkbox", {
    name: reflectionsSwitchLabel({ held: 1, added: 0 }),
  });
  rerender(
    <LedgerPane
      history={foldLedgerHistory(netOnly)}
      canvas={besideOverflow()}
    />,
  );
  // With the switch off, its label counts the new reflection.
  expect((reflectionsSwitch as HTMLInputElement).checked).toBe(false);
  expect(reflectionsSwitch).toBe(
    screen.getByRole("checkbox", {
      name: reflectionsSwitchLabel({ held: 2, added: 1 }),
    }),
  );

  // With it on, the section lists the reflection with a way to find its elements.
  fireEvent.click(reflectionsSwitch);
  const heading = await screen.findByRole("heading", {
    name: reasoningAboutTheNetHeading,
  });
  const items = [...(heading.closest("section")?.querySelectorAll("li") ?? [])];
  expect(items.map((item) => item.textContent)).toEqual([
    "The Overflow place holds what the reservoir sheds. Show in net",
  ]);
});

const emptyNet = (items: object = {}) => ({
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  ...items,
});

const queuePlace = { id: "queue", name: "Queue", colorId: null };

const serveTransition = {
  id: "serve",
  name: "Serve",
  inputArcs: [{ endpoint: { kind: "place", placeId: "queue" }, weight: 1 }],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "return true;",
  transitionKernelCode: "",
};

const netRead = (toolCallId: string, revision: string, definition: object) => ({
  type: "dynamic-tool",
  toolName: "getLatestNetDefinition",
  toolCallId,
  state: "output-available",
  input: {},
  output: {
    brunchBrowserResult: true,
    output: { title: "Net", definition },
    metadata: { documentRevision: { before: revision } },
  },
});

const netChange = (
  toolCallId: string,
  toolName: string,
  revisions: { before: string; after: string },
  readBack: object,
) => ({
  type: "dynamic-tool",
  toolName,
  toolCallId,
  state: "output-available",
  input: {},
  output: {
    brunchBrowserResult: true,
    output: { applied: true, title: toolName },
    metadata: { documentRevision: revisions, readBack },
  },
});

/** A turn that adds the Queue place, and one that adds the Serve transition with its arc from Queue; neither commits. */
const queueBuilt = [
  user("user-queue", "Customers wait in a queue."),
  assistant(
    netRead("read-0", "n0", emptyNet()),
    netChange(
      "add-queue",
      "addPlace",
      { before: "n0", after: "n1" },
      emptyNet({ places: [queuePlace] }),
    ),
  ),
  user("user-serve", "A clerk serves them one at a time."),
  assistant(
    netChange(
      "add-serve",
      "addTransition",
      { before: "n1", after: "n2" },
      emptyNet({ places: [queuePlace], transitions: [serveTransition] }),
    ),
  ),
];

const queueItem = { type: "place", id: "queue" } as const;
const serveArcItem = {
  type: "arc",
  id: generatedArcId({
    transitionId: "serve",
    arcDirection: "input",
    placeId: "queue",
  }),
} as const;

const selectionBasis = () =>
  screen.getByRole("complementary", { name: "Basis of the selection" });

test("says which turn changed a selected element no reflection names, before the first commit", () => {
  render(
    <LedgerPane
      history={foldLedgerHistory(queueBuilt)}
      canvas={beside({ selection: [queueItem] })}
    />,
  );
  expect(selectionBasis().textContent).toBe(
    changedWithoutReasoning("Customers wait in a queue."),
  );
  expect(
    screen.getByText("Nothing is recorded in the Ledger yet."),
  ).toBeTruthy();
});

test("says once for each turn that changed selected elements no reflection names", () => {
  render(
    <LedgerPane
      history={foldLedgerHistory([...queueBuilt, ...reflected])}
      canvas={beside({
        selection: [
          queueItem,
          serveArcItem,
          { type: "transition", id: "serve" },
        ],
      })}
    />,
  );
  expect(
    [...selectionBasis().querySelectorAll("p")].map(
      ({ textContent }) => textContent,
    ),
  ).toEqual([
    changedWithoutReasoning("Customers wait in a queue."),
    changedWithoutReasoning("A clerk serves them one at a time."),
  ]);
});

/** A commit of a reflection naming the Serve transition. */
const serveReflected = [
  user("user-why", "Why a single clerk?"),
  assistant(
    commit(
      "ledger-serve",
      {},
      [
        [
          "reflection/create",
          {
            text: "One Serve transition stands for the single clerk.",
            netElements: [{ id: "serve" }],
          },
        ],
      ],
      ["r1"],
    ),
  ),
];

test("explains a selected arc through the reflection naming its transition, and says it names the transition", () => {
  render(
    <LedgerPane
      history={foldLedgerHistory([...queueBuilt, ...serveReflected])}
      canvas={beside({ selection: [serveArcItem] })}
    />,
  );
  const item = within(selectionBasis()).getByRole("listitem");
  expect(item.textContent).toContain(
    "One Serve transition stands for the single clerk.",
  );
  expect(item.textContent).toContain(
    namedThroughNote({ kind: "transition", name: "Serve" }),
  );
  expect(selectionBasis().textContent).not.toContain(
    changedWithoutReasoning("A clerk serves them one at a time."),
  );
});

test("finds what a selected element is stored on in the open net when history never changed it", () => {
  const openNet = emptyNet({
    places: [queuePlace],
    transitions: [serveTransition],
  }) as unknown as SDCPN;
  render(
    <LedgerPane
      history={foldLedgerHistory(serveReflected)}
      canvas={beside({ net: openNet, selection: [serveArcItem] })}
    />,
  );
  expect(selectionBasis().textContent).toContain(
    namedThroughNote({ kind: "transition", name: "Serve" }),
  );
});

test("explains a selected element inside a component through the reflection naming the component", () => {
  const openNet = emptyNet({
    components: [
      {
        ...emptyNet({ places: [{ id: "tray", name: "Tray", colorId: null }] }),
        id: "desk",
        name: "Desk",
      },
    ],
  }) as unknown as SDCPN;
  const deskReflected = [
    user("user-why", "Why does every desk have a tray?"),
    assistant(
      commit(
        "ledger-desk",
        {},
        [
          [
            "reflection/create",
            {
              text: "Each desk keeps its own tray of waiting forms.",
              netElements: [{ id: "desk" }],
            },
          ],
        ],
        ["r1"],
      ),
    ),
  ];
  render(
    <LedgerPane
      history={foldLedgerHistory(deskReflected)}
      canvas={beside({
        net: openNet,
        selection: [{ type: "place", id: "tray" }],
      })}
    />,
  );
  const item = within(selectionBasis()).getByRole("listitem");
  expect(item.textContent).toContain(
    "Each desk keeps its own tray of waiting forms.",
  );
  expect(item.textContent).toContain(
    namedThroughNote({ kind: "component", name: "Desk" }),
  );
});

test("shows the reflections of a mixed selection, then the turns that changed the rest", () => {
  render(
    <LedgerPane
      history={foldLedgerHistory([...queueBuilt, ...reflected])}
      canvas={beside({ selection: [reservoirPlace, queueItem] })}
    />,
  );
  const basis = selectionBasis();
  expect(within(basis).getAllByRole("listitem")[0]?.textContent).toBe(
    "The Reservoir place stands in for the stored volume.",
  );
  const lines = [...basis.querySelectorAll("p")];
  expect(lines.map(({ textContent }) => textContent)).toEqual([
    changedWithoutReasoning("Customers wait in a queue."),
  ]);
  // The recorded change follows the reflections and what they rest on.
  expect(
    [...basis.querySelectorAll("li, blockquote, p")].at(-1)?.textContent,
  ).toBe(changedWithoutReasoning("Customers wait in a queue."));
});

/** A reflection naming the Serve transition, then a turn that reweights its arc from Queue, reflecting on Serve again or not. */
const serveReflectedThenReweighted = (reflectedAgain: boolean) => [
  ...queueBuilt,
  ...serveReflected,
  user("user-reweight", "Each service takes two customers."),
  assistant(
    netChange(
      "reweight-serve",
      "updateArcWeight",
      { before: "n2", after: "n3" },
      emptyNet({
        places: [queuePlace],
        transitions: [
          {
            ...serveTransition,
            inputArcs: [
              { endpoint: { kind: "place", placeId: "queue" }, weight: 2 },
            ],
          },
        ],
      }),
    ),
    ...(reflectedAgain
      ? [
          commit(
            "ledger-serve-again",
            {},
            [
              [
                "reflection/create",
                {
                  text: "Serve takes two customers because the clerk batches them.",
                  netElements: [{ id: "serve" }],
                },
              ],
            ],
            ["r2"],
          ),
        ]
      : []),
  ),
];

test("says which turn changed a selected arc again after the reflection naming its transition, without recorded reasoning", () => {
  render(
    <LedgerPane
      history={foldLedgerHistory(serveReflectedThenReweighted(false))}
      canvas={beside({ selection: [serveArcItem] })}
    />,
  );
  const basis = selectionBasis();
  const item = within(basis).getByRole("listitem");
  expect(item.textContent).toContain(
    "One Serve transition stands for the single clerk.",
  );
  expect(item.textContent).toContain(
    namedThroughNote({ kind: "transition", name: "Serve" }),
  );
  expect(
    [...basis.querySelectorAll("p")].map(({ textContent }) => textContent),
  ).toEqual([
    changedAgainWithoutReasoning("Each service takes two customers."),
  ]);
});

test("says nothing of a selected arc's later change when a reflection naming its transition followed it", () => {
  render(
    <LedgerPane
      history={foldLedgerHistory(serveReflectedThenReweighted(true))}
      canvas={beside({ selection: [serveArcItem] })}
    />,
  );
  expect(selectionBasis().textContent).toContain(
    "Serve takes two customers because the clerk batches them.",
  );
  expect(selectionBasis().querySelectorAll("p")).toHaveLength(0);
});

/** A reflection naming the Queue place, then a turn that renames it without one. */
const queueReflectedThenRenamed = (renamed: boolean) => [
  ...queueBuilt,
  user("user-why-queue", "Why one queue?"),
  assistant(
    commit(
      "ledger-queue",
      {},
      [
        [
          "reflection/create",
          {
            text: "One Queue place holds every waiting customer.",
            netElements: [{ id: "queue" }],
          },
        ],
      ],
      ["r1"],
    ),
  ),
  ...(renamed
    ? [
        user("user-rename", "Call it the waiting line."),
        assistant(
          netChange(
            "rename-queue",
            "updatePlace",
            { before: "n2", after: "n3" },
            emptyNet({
              places: [{ ...queuePlace, name: "Waiting line" }],
              transitions: [serveTransition],
            }),
          ),
        ),
      ]
    : []),
];

test("says which turn changed a selected element again after the reflections it shows, without recorded reasoning", () => {
  render(
    <LedgerPane
      history={foldLedgerHistory(queueReflectedThenRenamed(true))}
      canvas={beside({ selection: [queueItem] })}
    />,
  );
  const basis = selectionBasis();
  expect(within(basis).getByRole("listitem").textContent).toBe(
    "One Queue place holds every waiting customer.",
  );
  expect(
    [...basis.querySelectorAll("p")].map(({ textContent }) => textContent),
  ).toEqual([changedAgainWithoutReasoning("Call it the waiting line.")]);
});

test("says nothing of later changes when none followed the reflections it shows", () => {
  render(
    <LedgerPane
      history={foldLedgerHistory(queueReflectedThenRenamed(false))}
      canvas={beside({ selection: [queueItem] })}
    />,
  );
  expect(selectionBasis().querySelectorAll("p")).toHaveLength(0);
});

/** A turn that read a net with no definition and then changed it: its recorded net changes cannot be derived. */
const queueBuiltFromUnreadNet = [
  user("user-queue", "Customers wait in a queue."),
  assistant(
    netRead("read-0", "n0", {}),
    netChange(
      "add-queue",
      "addPlace",
      { before: "n0", after: "n1" },
      emptyNet({ places: [queuePlace] }),
    ),
  ),
];

test("shows the Ledger's records and reflections without recorded changes when they cannot be derived, and logs the failure", () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(
      <LedgerPane
        history={foldLedgerHistory([...queueBuiltFromUnreadNet, ...reflected])}
        canvas={beside({ selection: [reservoirPlace, queueItem] })}
      />,
    );
    expect(screen.getByTestId("ledger-document").textContent).toContain(
      "Hillcrest service reservoir",
    );
    const basis = selectionBasis();
    expect(within(basis).getAllByRole("listitem")[0]?.textContent).toBe(
      "The Reservoir place stands in for the stored volume.",
    );
    expect(basis.querySelectorAll("p")).toHaveLength(0);
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls[0]).toContainEqual(expect.any(Error));
  } finally {
    consoleError.mockRestore();
  }
});

test("shows the recorded change of a selected element and logs nothing when the changes can be derived", () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(
      <LedgerPane
        history={foldLedgerHistory([...queueBuilt, ...reflected])}
        canvas={beside({ selection: [queueItem] })}
      />,
    );
    expect(selectionBasis().textContent).toBe(
      changedWithoutReasoning("Customers wait in a queue."),
    );
    expect(consoleError).not.toHaveBeenCalled();
  } finally {
    consoleError.mockRestore();
  }
});
