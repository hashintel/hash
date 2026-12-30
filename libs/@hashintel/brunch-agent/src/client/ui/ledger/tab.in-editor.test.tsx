/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { brunchTools, parseLedgerComments } from "@hashintel/brunch-agent";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import {
  composerField,
  readComposerText,
  replaceComposerText,
} from "../../../testing/composer-field";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../../../testing/petrinaut-jsdom";
import { hostTurnOwnerOf } from "../panel/use-brunch-assistant";
import {
  brunchPageConversationId,
  openBrunch,
  renderBrunchPage,
  reply,
  sentMessageId,
  settle,
  userTurn,
  type BrunchPage,
} from "../testing/render-brunch-page";
import { pendingCommentsFor } from "./comments";
import { reflectionsSwitchLabel } from "./wording";

const server = await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../../../testing/petrinaut-jsdom");
  installPetrinautDomShims();
  const { createFakeFlueServer } = await import("../testing/fake-flue-server");
  return createFakeFlueServer();
});
vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (options: { url: string; fetch?: typeof fetch }) =>
    server.createFlueClient(options),
}));

const scrollIntoView = vi.fn();

// Kept until the environment is disposed: the language server starts lazily.
beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  Element.prototype.scrollIntoView = scrollIntoView;
  await preloadLanguageServer();
}, 30_000);

afterEach(() => {
  cleanup();
  server.reset();
  localStorage.clear();
});

/** The reflections switch, whatever count its label carries. */
const reflectionsSwitchName = (name: string) =>
  name.startsWith(reflectionsSwitchLabel({ held: 0, added: 0 }));

const reservoirId = toPetrinautId("reservoir");
const withReservoir = {
  places: [
    {
      id: reservoirId,
      name: "Reservoir",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
};

type RecordParts = Parameters<typeof reply>[2];

/** A Ledger commit as the record shows it: accepted, or still pending. */
const ledgerCommit = (
  toolCallId: string,
  entries: unknown[],
  ids: string[],
  settled = true,
): RecordParts[number] =>
  ({
    type: "dynamic-tool",
    toolName: brunchTools.ledgerCommit,
    toolCallId,
    state: settled ? "output-available" : "input-available",
    input: { entries },
    ...(settled
      ? {
          output: {
            status: "recorded",
            commitId: toolCallId,
            revision: 1,
            ids,
          },
        }
      : {}),
  }) as RecordParts[number];

const hillcrest = [
  "entity/create",
  {
    name: "Hillcrest service reservoir",
    kind: "resource",
    origin: "stated",
    status: "confirmed",
  },
];

/** The first turn: the reservoir and a reflection naming its place by the id Brunch wrote. */
const firstTurn = [
  userTurn("user-1", "submission-0", "The reservoir holds a day of supply."),
  reply("assistant-1", "submission-0", [
    ledgerCommit(
      "ledger-1",
      [
        hillcrest,
        [
          "reflection/create",
          {
            text: "The Reservoir place stands in for the stored volume.",
            netElements: [{ id: "reservoir" }],
            entities: ["$0"],
          },
        ],
      ],
      ["e1", "r1"],
    ),
  ]),
];
const firstSettled = {
  submissionId: "submission-0",
  outcome: "completed" as const,
};

const showLedger = async () => {
  await openBrunch();
  const ledgerTab = await screen.findByRole("tab", { name: /Ledger/u });
  await act(async () => fireEvent.click(ledgerTab));
  return ledgerTab;
};

const showReflections = async () =>
  act(async () =>
    fireEvent.click(
      await screen.findByRole("checkbox", { name: reflectionsSwitchName }),
    ),
  );

test("a reflection's net elements become the editor's selection, which the Ledger then explains", async () => {
  server.holdHistory();
  const page = renderBrunchPage({ server, initial: withReservoir });
  await page.publish({ messages: firstTurn, settlements: [firstSettled] });
  act(() => server.releaseHistory());
  await showLedger();
  expect(
    screen.queryByRole("complementary", { name: "Basis of the selection" }),
  ).toBeNull();

  await showReflections();
  await act(async () =>
    fireEvent.click(await screen.findByRole("button", { name: "Show in net" })),
  );

  const basis = await screen.findByRole("complementary", {
    name: "Basis of the selection",
  });
  expect(basis.textContent).toContain(
    "The Reservoir place stands in for the stored volume.",
  );
  expect(page.api().editor.navigation.get().selection).toEqual([
    { type: "place", id: reservoirId },
  ]);
});

test("clicking a record ID in a reply opens the Ledger at that record", async () => {
  server.holdHistory();
  const page = renderBrunchPage({ server, initial: withReservoir });
  const [question, ledgerReply] = firstTurn;
  if (!question || !ledgerReply)
    throw new Error("The first turn has two messages.");
  const answered = [
    question,
    reply("assistant-1", "submission-0", [
      ...ledgerReply.parts,
      ledgerCommit(
        "ledger-2",
        [
          [
            "claim/create",
            {
              text: "How fast does it drain?",
              origin: "inferred",
              status: "open",
              entities: ["e1"],
            },
          ],
        ],
        ["c1"],
      ),
      {
        type: "text",
        state: "done",
        text: "The place follows r1, not r9, and c1 is still open.",
      },
    ]),
  ];
  await page.publish({ messages: answered, settlements: [firstSettled] });
  act(() => server.releaseHistory());
  await openBrunch();
  const link = await screen.findByRole("button", {
    name: "Show r1 in the Ledger",
  });
  expect(
    screen.getByRole("button", { name: "Show c1 in the Ledger" }),
  ).not.toBeNull();
  expect(
    screen.queryByRole("button", { name: "Show r9 in the Ledger" }),
  ).toBeNull();
  await act(async () => fireEvent.click(link));

  expect(
    screen.getByRole("tab", { name: /Ledger/u }).getAttribute("aria-selected"),
  ).toBe("true");
  const ledger = screen.getByRole("region", { name: "Ledger" });
  expect(
    [...ledger.querySelectorAll<HTMLElement>("[data-traced]")].map(
      ({ dataset }) => dataset.ledgerAddress,
    ),
  ).toEqual(["r1"]);
  expect(document.activeElement).toBe(ledger);

  // The same link again scrolls to the record again.
  const scrollsToRecord = () =>
    scrollIntoView.mock.contexts.filter(
      (element) => (element as HTMLElement).dataset.ledgerAddress === "r1",
    ).length;
  const scrolls = scrollsToRecord();
  expect(scrolls).toBeGreaterThan(0);
  await act(async () =>
    fireEvent.click(screen.getByRole("tab", { name: /Chat/u })),
  );
  await act(async () => fireEvent.click(link));
  expect(scrollsToRecord()).toBe(scrolls + 1);

  // The editor's navigation changes, but not its selection.
  await act(async () =>
    page.api().editor.navigate((current) => ({ ...current, mode: "simulate" })),
  );
  expect(
    screen.getByRole("button", { name: "Clear highlight" }),
  ).not.toBeNull();

  // The record leaves the Ledger while another stays, then returns: the
  // citation has ended.
  const cleared = () =>
    waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Clear highlight" }),
      ).toBeNull(),
    );
  await page.publish({
    messages: [
      question,
      reply("assistant-1", "submission-0", [
        ledgerCommit("ledger-1", [hillcrest], ["e1"]),
      ]),
    ],
    settlements: [firstSettled],
  });
  await cleared();
  expect(ledger.querySelector('[data-ledger-address="e1"]')).not.toBeNull();
  await page.publish({ messages: answered, settlements: [firstSettled] });
  await screen.findByRole("button", {
    name: "Show r1 in the Ledger",
    hidden: true,
  });
  await cleared();
  expect(document.querySelector("[data-traced]")).toBeNull();
});

test("after a version load, the Ledger marks the reflection on an element the open net lacks", async () => {
  server.holdHistory();
  const page = renderBrunchPage({
    server,
    initial: withReservoir,
    session: {
      versionLoad: {
        id: "version-2",
        decisionTime: "2026-11-16T00:00:00.000Z",
      },
    },
  });
  await page.publish({
    messages: [
      ...firstTurn,
      userTurn("user-2", "submission-1", "What overflows?"),
      reply("assistant-2", "submission-1", [
        ledgerCommit(
          "ledger-2",
          [
            [
              "reflection/create",
              {
                text: "The Overflow place holds what the reservoir sheds.",
                netElements: [{ id: "overflow" }],
                entities: ["e1"],
              },
            ],
          ],
          ["r2"],
        ),
      ]),
    ],
    settlements: [
      firstSettled,
      { submissionId: "submission-1", outcome: "completed" as const },
    ],
  });
  act(() => server.releaseHistory());
  await showLedger();
  await showReflections();

  const reflectionItem = async (text: string) =>
    (await screen.findByText(text)).closest("li");
  const overflowItem = await reflectionItem(
    "The Overflow place holds what the reservoir sheds.",
  );
  expect(overflowItem?.textContent).toContain("not in this version");
  // The latest turn's change marks still apply to the marked reflection.
  expect(
    overflowItem?.querySelector<HTMLElement>("[data-ledger-change]")?.dataset
      .ledgerChange,
  ).toBe("added");
  expect(
    (
      await reflectionItem(
        "The Reservoir place stands in for the stored volume.",
      )
    )?.textContent,
  ).not.toContain("not in this version");
});

/** The comments the page's Ledger comments bar sends for its conversation. */
const commentsOf = (page: BrunchPage) =>
  pendingCommentsFor(
    page.api().document.net,
    hostTurnOwnerOf(
      { actorKey: "test-owner", chatEndpoint: "/agents/petrinaut" },
      brunchPageConversationId,
    ),
  );

test("the Ledger reviews without the chat composer, keeping its comments, Stop and the Chat draft", async () => {
  const page = renderBrunchPage({ server });
  await openBrunch();
  await page.conversationUrl();
  await replaceComposerText(composerField(), "Unsent draft");
  const ledgerTab = screen.getByRole("tab", { name: /Ledger/u });
  await act(async () => fireEvent.click(ledgerTab));

  expect(ledgerTab.getAttribute("aria-selected")).toBe("true");
  expect(
    screen.queryByRole("textbox", { name: "Message AI assistant" }),
  ).toBeNull();

  // An explicit Ledger comment still sends from the Ledger tab, as its own turn.
  await act(async () => {
    commentsOf(page).add({
      records: ["e1"],
      text: "Is this the only reservoir?",
    });
  });
  const commentsBar = await screen.findByRole("group", {
    name: "Ledger comments",
  });
  await act(async () =>
    fireEvent.click(within(commentsBar).getByRole("button", { name: "Send" })),
  );
  await waitFor(() => expect(server.sends).toHaveLength(1));
  const sent = server.sends[0]?.message as {
    readonly kind?: string;
    readonly body?: string;
  };
  expect(sent.kind).toBe("signal");
  expect(parseLedgerComments(sent.body ?? "")?.[0]?.text).toBe(
    "Is this the only reservoir?",
  );
  // Its turn runs.
  const turn = userTurn(
    sentMessageId(server, 0),
    "submission-1",
    "Is this the only reservoir?",
  );
  await page.publish({ messages: [turn], settlements: [] });

  // The running turn can still be stopped from the Ledger.
  const stop = await screen.findByRole("button", { name: "Stop AI response" });
  expect(
    screen.queryByRole("textbox", { name: "Message AI assistant" }),
  ).toBeNull();
  await act(async () => fireEvent.click(stop));
  await waitFor(() => expect(server.clients[0]?.aborts).toBe(1));
  await page.publish({
    messages: [turn],
    settlements: [
      { submissionId: "submission-1", outcome: "aborted" as const },
    ],
  });
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Stop AI response" }),
    ).toBeNull(),
  );
  expect(ledgerTab.getAttribute("aria-selected")).toBe("true");

  // Chat keeps the conversation and the unsent draft.
  await act(async () =>
    fireEvent.click(screen.getByRole("tab", { name: /Chat/u })),
  );
  expect(await readComposerText()).toBe("Unsent draft");
  expect(server.sends).toHaveLength(1);
});

const boosterPump = [
  "entity/create",
  {
    name: "Booster pump",
    kind: "resource",
    origin: "stated",
    status: "confirmed",
  },
];

test("the Ledger marks the latest turn's changes as they are accepted, keeps them across tab switches, and clears them on the next send", async () => {
  server.holdHistory();
  const page = renderBrunchPage({ server });
  // Earlier turns came from another page: none is the submission Flue admits
  // this page's next send as.
  const secondTurn = [
    ...firstTurn,
    userTurn("user-2", "submission-9", "A booster pump fills it."),
  ];
  const settlements = [firstSettled];
  await page.publish({ messages: secondTurn, settlements });
  act(() => server.releaseHistory());
  const ledgerTab = await showLedger();
  const marks = () =>
    [
      ...screen
        .getByTestId("ledger-document")
        .querySelectorAll<HTMLElement>("[data-ledger-change]"),
    ].map(({ dataset }) => `${dataset.ledgerAddress} ${dataset.ledgerChange}`);
  // The second turn has opened and changed nothing yet.
  await waitFor(() =>
    expect(screen.getByTestId("ledger-document").textContent).toContain(
      "Hillcrest service reservoir",
    ),
  );
  expect(marks()).toEqual([]);

  // While the response runs, each accepted commit adds to the marks; a call
  // still pending adds nothing.
  const pumpAdded = ledgerCommit("ledger-2", [boosterPump], ["e2"]);
  await page.publish({
    messages: [
      ...secondTurn,
      reply("assistant-2", "submission-9", [
        pumpAdded,
        ledgerCommit("ledger-3", [], [], false),
      ]),
    ],
    settlements,
  });
  await waitFor(() => expect(marks()).toEqual(["e2 added"]));
  const renamed = [
    ...secondTurn,
    reply("assistant-2", "submission-9", [
      pumpAdded,
      ledgerCommit(
        "ledger-3",
        [
          [
            "entity/update/e1",
            {
              name: "Hillcrest reservoir",
              kind: "resource",
              origin: "stated",
              status: "confirmed",
            },
          ],
        ],
        ["e1"],
      ),
    ]),
  ];
  await page.publish({
    messages: renamed,
    settlements: [
      ...settlements,
      { submissionId: "submission-9", outcome: "completed" as const },
    ],
  });
  await waitFor(() => expect(marks()).toEqual(["e1 updated", "e2 added"]));

  await act(async () =>
    fireEvent.click(screen.getByRole("tab", { name: /Chat/u })),
  );
  await act(async () => fireEvent.click(ledgerTab));
  expect(marks()).toEqual(["e1 updated", "e2 added"]);

  // Once the person sends again, the marks clear while the records stay.
  await act(async () =>
    fireEvent.click(screen.getByRole("tab", { name: /Chat/u })),
  );
  await replaceComposerText(composerField(), "And the pump's rate?");
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(server.sends).toHaveLength(1));
  await settle();
  await act(async () => fireEvent.click(ledgerTab));
  expect(marks()).toEqual([]);
  expect(screen.getByTestId("ledger-document").textContent).toContain(
    "Booster pump",
  );
});
