// @vitest-environment jsdom
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { setProvider } from "@flue/runtime";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { loadBuiltBrunchApplication } from "@apps/brunch-agent/testing/load-built-application";
import { assistantSelectionStorageKey } from "@apps/petrinaut-website/src/main/app/local-storage-demo/assistant-selection";
import { LocalStorageDemoApp } from "@apps/petrinaut-website/src/main/app/local-storage-demo/local-storage-demo-app";
import {
  composerField,
  composerText,
  findComposerField,
  replaceComposerText,
} from "@hashintel/brunch-agent/testing/composer-field";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadMonaco,
} from "@hashintel/brunch-agent/testing/petrinaut-jsdom";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import type { FlueClient, FlueConversationPart } from "@flue/sdk";
import type { SDCPN } from "@hashintel/petrinaut-core";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

const fixture = vi.hoisted(() => ({
  fetch: null as typeof fetch | null,
  client: null as FlueClient | null,
  /** Every Flue client the browser made, with what it asked of the server. */
  browserClients: [] as { wait: number; observe: number; history: number }[],
}));
vi.mock("@flue/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flue/sdk")>();
  return {
    ...actual,
    createFlueClient: (
      options: Parameters<typeof actual.createFlueClient>[0],
    ) => {
      const client = actual.createFlueClient(options);
      // The server's own in-process history client passes its own fetch.
      if (options.fetch === undefined) {
        fixture.client = client;
        const calls = { wait: 0, observe: 0, history: 0 };
        fixture.browserClients.push(calls);
        // What the browser asks of the client; the test's own reads go
        // through `fixture.client` after it reads these.
        const counted = <
          Method extends "wait" | "read" | "observe" | "history",
        >(
          method: Method,
          count: keyof typeof calls,
        ) => {
          const original = client[method].bind(client) as (
            ...args: unknown[]
          ) => unknown;
          Object.assign(client, {
            [method]: (...args: unknown[]) => {
              calls[count] += 1;
              return original(...args);
            },
          });
        };
        // `read` waits for the submission, as `wait` does.
        counted("wait", "wait");
        counted("read", "wait");
        counted("observe", "observe");
        counted("history", "history");
      }
      return client;
    },
  };
});
vi.mock(
  "@apps/petrinaut-website/src/main/app/local-storage-demo/brunch-preview-config",
  () => ({
    resolveBrunchPreviewConfig: () => ({
      chatEndpoint: "/agents/petrinaut",
      isBrunchConfigured: true,
    }),
  }),
);
vi.mock(
  "@apps/petrinaut-website/src/main/app/local-storage-demo/brunch-actor-key",
  () => ({
    getOrCreateBrunchActorKey: () => "test-owner",
  }),
);

const originalFetch = globalThis.fetch;
beforeAll(async () => {
  await preloadMonaco();
  globalThis.fetch = (resource, options) => {
    const request =
      resource instanceof Request ? resource : new Request(resource, options);
    if (
      fixture.fetch &&
      new URL(request.url).pathname.startsWith("/agents/petrinaut/")
    )
      return fixture.fetch(request);
    return Promise.reject(new Error("External fetch forbidden"));
  };
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
}, 30_000);
afterEach(() => {
  cleanup();
  localStorage.clear();
  fixture.browserClients = [];
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});

const noResultLabel = "No result — response failed";
/** A non-transient provider error, so Flue settles the response `failed`. */
const providerFailure = {
  stopReason: "error",
  errorMessage: "400 Bad Request: invalid input",
} as const;

const initialDefinition: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const startServer = async (
  responses: Parameters<ReturnType<typeof fauxProvider>["setResponses"]>[0],
) => {
  process.env.BRUNCH_CHAT_MODEL = "openai/faux-model";
  process.env.BRUNCH_CHAT_THINKING = "medium";
  process.env.BRUNCH_DEV_DB_PATH = ":memory:";
  // Scripted turns here end without a commit; the commit check has its own test.
  process.env.BRUNCH_COMMIT_CHECK = "false";
  process.env.OTEL_SDK_DISABLED = "true";
  const faux = fauxProvider({
    provider: "openai",
    models: [{ id: "faux-model", reasoning: true }],
  });
  faux.setResponses(responses);
  const server = await loadBuiltBrunchApplication();
  setProvider(faux.provider);
  fixture.fetch = async (input, init) =>
    server.fetch(input instanceof Request ? input : new Request(input, init));
  return { server, faux };
};

const openPanel = async () => {
  const documentId = toPetrinautId("net-1");
  localStorage.setItem(assistantSelectionStorageKey, "brunch");
  localStorage.setItem(
    "petrinaut:plugin:website.walkthrough",
    JSON.stringify({ showOnInit: false }),
  );
  localStorage.setItem(
    "petrinaut-sdcpn",
    JSON.stringify({
      [documentId]: {
        id: documentId,
        revisionId: "initial-revision",
        title: "Queue",
        sdcpn: initialDefinition,
        lastUpdated: new Date(0).toISOString(),
      },
    }),
  );
  const view = render(
    <LocalStorageDemoApp
      netId={documentId}
      onOpenNet={() => {}}
      search={{}}
      onSearchChange={() => {}}
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Show AI assistant" }),
  );
  return view;
};

const send = async (text: string) => {
  await replaceComposerText(await findComposerField(), text);
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
};

/** Each tool row's status and text, folded or not. */
const toolRows = () =>
  [...document.querySelectorAll("[data-tool-status]")].map((dot) => ({
    status: dot.getAttribute("data-tool-status"),
    busy: dot.closest("button")?.getAttribute("aria-busy") ?? null,
    text: dot.closest("button")?.textContent ?? "",
  }));

const rowContaining = (text: string) =>
  toolRows().find((row) => row.text.includes(text));

/** The failed call's row once the panel has its response's ending. */
const findNoResultRow = (text: string) =>
  waitFor(
    () => {
      const row = rowContaining(text);
      expect(row?.status).toBe("no-result");
      return row;
    },
    { timeout: 20_000 },
  );

const expectNotWaiting = () => {
  expect(screen.queryByRole("button", { name: "Stop AI response" })).toBeNull();
  expect(screen.queryByText("Waiting for your decision")).toBeNull();
  expect(screen.queryByText(/Running…|Preparing…/u)).toBeNull();
  expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
};

/** Flue's own record: the call stays unanswered and the response failed. */
const expectFailedWithUnansweredCall = async (toolCallId: string) => {
  const history = await fixture.client?.history();
  expect(history?.settlements.map(({ outcome }) => outcome)).toEqual([
    "failed",
  ]);
  const call = history?.messages
    .flatMap((message) => message.parts)
    .find(
      (part) => part.type === "dynamic-tool" && part.toolCallId === toolCallId,
    );
  expect(call).toMatchObject({ state: "input-available" });
};

test("Brunch and the stock assistant keep their own histories for the same net", async () => {
  const stockQuestion = "Stock-only question about the queue.";
  const stockAnswer = "Stock-only answer about the queue.";
  const brunchQuestion = "Brunch question about the queue.";
  const brunchReply = "Brunch reply about the queue.";
  const modelContexts: string[] = [];
  const { server, faux } = await startServer([
    (context) => {
      modelContexts.push(JSON.stringify(context));
      return fauxAssistantMessage(brunchReply);
    },
  ]);
  // Petrinaut AI keeps its transcript in local storage, under the net's id:
  // the same id Brunch's conversation is opened for.
  const stockMessagesKey = "petrinaut-ai-messages";
  const stockMessages = JSON.stringify({
    [toPetrinautId("net-1")]: [
      {
        id: "stock-user",
        role: "user",
        parts: [{ type: "text", text: stockQuestion }],
      },
      {
        id: "stock-assistant",
        role: "assistant",
        parts: [{ type: "text", text: stockAnswer }],
      },
    ],
  });
  localStorage.setItem(stockMessagesKey, stockMessages);
  let unmount = () => {};
  try {
    ({ unmount } = await openPanel());
    await send(brunchQuestion);
    const reply = await screen.findByText(brunchReply, undefined, {
      timeout: 20_000,
    });
    expect(reply.closest('[data-role="assistant"]')).not.toBeNull();
    await waitFor(expectNotWaiting);
    expect(faux.state.callCount).toBe(1);
    // One browser client, observing the conversation once and never waiting
    // on a submission: the reply arrived through the observation. The first
    // read found no conversation, so the one refresh after the first send is
    // the only other read; the test's own reads below are not counted.
    expect(fixture.browserClients).toHaveLength(1);
    expect(fixture.browserClients[0]).toMatchObject({ wait: 0, observe: 1 });
    expect(fixture.browserClients[0]?.history).toBeLessThanOrEqual(1);
    const browserCalls = { ...fixture.browserClients[0] };

    // Brunch's model and its server's record saw only Brunch's own turn.
    expect(modelContexts).toHaveLength(1);
    expect(modelContexts[0]).toContain(brunchQuestion);
    const history = await fixture.client?.history();
    const recordedText = (history?.messages ?? []).flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "text" ? [part.text] : [],
      ),
    );
    expect(recordedText).toEqual([brunchQuestion, brunchReply]);
    for (const stockText of [stockQuestion, stockAnswer]) {
      expect(modelContexts[0]).not.toContain(stockText);
      expect(JSON.stringify(history)).not.toContain(stockText);
      expect(document.body.textContent).not.toContain(stockText);
    }
    // The stock transcript is untouched by Brunch's turn.
    expect(localStorage.getItem(stockMessagesKey)).toBe(stockMessages);
    expect(fixture.browserClients).toEqual([
      {
        ...browserCalls,
        history: (browserCalls.history ?? 0) + 1,
      },
    ]);
  } finally {
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    fixture.browserClients = [];
    await server.stop();
  }
}, 60_000);

test("a durable Stop after a tool result is not an empty reply", async () => {
  let waitingForReply = false;
  let releaseReply: (() => void) | undefined;
  const { server, faux } = await startServer([
    fauxAssistantMessage(
      [fauxToolCall("getLatestNetDefinition", {}, { id: "stopped-read" })],
      { stopReason: "toolUse" },
    ),
    async (_context, options) => {
      await new Promise<void>((resolve) => {
        releaseReply = resolve;
        options?.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        });
        waitingForReply = true;
      });
      return fauxAssistantMessage([]);
    },
  ]);
  let unmount = () => {};
  try {
    ({ unmount } = await openPanel());
    await send("Read the net and reply.");
    await waitFor(
      () => {
        expect(rowContaining("Checked latest net definition")?.status).toBe(
          "ok",
        );
        expect(waitingForReply).toBe(true);
      },
      { timeout: 20_000 },
    );
    // Stop at the server boundary without the panel's local abort masking its stream.
    await act(async () => {
      await fixture.client?.abort();
    });
    await screen.findByText("Response stopped");
    await waitFor(expectNotWaiting);
    expect(screen.queryByText("No reply received")).toBeNull();
    expect(screen.queryByText("AI assistant error")).toBeNull();
    expect(faux.state.callCount).toBe(2);
  } finally {
    releaseReply?.();
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    await server.stop();
  }
}, 60_000);

test.each(["empty", "text"] as const)(
  "a server-owned tool follow-up with %s output ends visibly and leaves the composer usable",
  async (replyKind) => {
    const reply = "The net is empty.";
    const { server, faux } = await startServer([
      fauxAssistantMessage(
        [fauxToolCall("getLatestNetDefinition", {}, { id: "empty-read" })],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(replyKind === "empty" ? [] : reply),
    ]);
    let unmount = () => {};
    try {
      ({ unmount } = await openPanel());
      await send("Read the net and finish.");
      await waitFor(
        () => {
          expect(rowContaining("Checked latest net definition")?.status).toBe(
            "ok",
          );
          expectNotWaiting();
          expect(faux.state.callCount).toBe(2);
          expect(
            screen.getByText(
              replyKind === "empty" ? "No reply received" : reply,
            ),
          ).toBeTruthy();
          expect(screen.queryAllByText("No reply received")).toHaveLength(
            replyKind === "empty" ? 1 : 0,
          );
        },
        { timeout: 20_000 },
      );
      expect(screen.queryByText("AI assistant error")).toBeNull();
      faux.setResponses([fauxAssistantMessage("A later message works.")]);
      await send("Please reply now.");
      await screen.findByText("A later message works.");
      await waitFor(expectNotWaiting);
      expect(screen.queryByText("No reply received")).toBeNull();
      expect(screen.queryByText("AI assistant error")).toBeNull();
      expect(faux.state.callCount).toBe(3);
    } finally {
      unmount();
      fixture.fetch = null;
      fixture.client = null;
      await server.stop();
    }
  },
  60_000,
);

test.each([
  ["empty text", fauxText("")],
  ["blank text", fauxText(" \n ")],
  ["empty reasoning", fauxThinking("")],
  ["blank reasoning", fauxThinking(" \n ")],
])(
  "a server-owned tool follow-up with only %s ends with no reply",
  async (_label, content) => {
    const { server, faux } = await startServer([
      fauxAssistantMessage(
        [fauxToolCall("getLatestNetDefinition", {}, { id: "blank-read" })],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage([content]),
    ]);
    let unmount = () => {};
    try {
      ({ unmount } = await openPanel());
      await send("Read the net and finish.");
      await waitFor(
        () => {
          expect(rowContaining("Checked latest net definition")?.status).toBe(
            "ok",
          );
          expectNotWaiting();
          expect(screen.getAllByText("No reply received")).toHaveLength(1);
        },
        { timeout: 20_000 },
      );
      expect(faux.state.callCount).toBe(2);
      expect(screen.queryByText("AI assistant error")).toBeNull();
    } finally {
      unmount();
      fixture.fetch = null;
      fixture.client = null;
      await server.stop();
    }
  },
  60_000,
);

// Flue ends a batch only when every call in it terminates: `ledger_commit`
// with `endTurn` once the turn has replied, `offer_answers` only once its message
// holds such a commit, and `ledger_compile` never. The record keeps no step markers, so
// the panel reads the ending from the message's tail. One tail it cannot
// read: [text, ledger_compile, ledger_commit] is both the last row here (the
// commit closing a later step) and the same calls in one batch followed by an
// empty step, which records identically; it reads as replied.
const reservoirReply = "Recorded the reservoir.";
const closingCommit = (id: string) =>
  fauxToolCall("ledger_commit", { entries: [], endTurn: true }, { id });
const openCommit = (id: string) =>
  fauxToolCall("ledger_commit", { entries: [] }, { id });
/** An offer of no questions, which the tool's input refuses. */
const invalidOffer = (id: string) =>
  fauxToolCall("offer_answers", { questions: [] }, { id });
const ledgerMap = (id: string) => fauxToolCall("ledger_compile", {}, { id });
const offeredAnswers = (id: string) =>
  fauxToolCall(
    "offer_answers",
    {
      questions: [
        {
          kind: "confirm",
          label: "Production demand",
          text: "Production demand?",
        },
      ],
    },
    { id },
  );
/** A recorded part's type, or its tool's name with how the call went wrong, if it did. */
const recordedAs = (part: FlueConversationPart) => {
  if (part.type !== "dynamic-tool") return part.type;
  if (part.state !== "output-available")
    return `${part.toolName} ${part.state}`;
  const output = part.output as { readonly status?: unknown } | null;
  return output?.status === "refused"
    ? `${part.toolName} refused`
    : part.toolName;
};
const batch = (content: Parameters<typeof fauxAssistantMessage>[0]) =>
  fauxAssistantMessage(content, { stopReason: "toolUse" });

test.each([
  {
    name: "a commit closing the turn beside its reply",
    steps: [batch([fauxText(reservoirReply), closingCommit("commit-a")])],
    calls: 1,
    tail: ["text", "ledger_commit"],
    noReply: 0,
  },
  {
    name: "a commit and the Ledger map in one batch, then an empty step",
    steps: [
      batch([
        fauxText(reservoirReply),
        closingCommit("commit-b"),
        ledgerMap("map-b"),
      ]),
    ],
    calls: 2,
    tail: ["text", "ledger_commit", "ledger_compile"],
    noReply: 1,
  },
  {
    name: "the Ledger map and a commit in one batch, then a blank step",
    steps: [
      batch([
        fauxText(reservoirReply),
        ledgerMap("map-c"),
        closingCommit("commit-c"),
      ]),
      fauxAssistantMessage([fauxText(" \n ")]),
    ],
    calls: 2,
    tail: ["text", "ledger_compile", "ledger_commit", "text"],
    noReply: 1,
  },
  {
    name: "the Ledger map beside the reply, then a commit closing the turn",
    steps: [
      batch([fauxText(reservoirReply), ledgerMap("map-d")]),
      batch([closingCommit("commit-d")]),
    ],
    calls: 2,
    tail: ["text", "ledger_compile", "ledger_commit"],
    noReply: 0,
  },
  {
    name: "offered answers beside a commit closing the turn",
    steps: [
      batch([
        fauxText(reservoirReply),
        closingCommit("commit-e"),
        offeredAnswers("offer-e"),
      ]),
    ],
    calls: 1,
    tail: ["text", "ledger_commit", "offer_answers"],
    noReply: 0,
  },
  {
    name: "offered answers and a commit with no reply, then an empty step",
    steps: [batch([closingCommit("commit-f"), offeredAnswers("offer-f")])],
    calls: 2,
    tail: ["ledger_commit", "offer_answers"],
    noReply: 1,
  },
  {
    name: "a commit before any reply, then the reply beside offered answers",
    steps: [
      batch([closingCommit("commit-g")]),
      batch([fauxText(reservoirReply), offeredAnswers("offer-g")]),
    ],
    calls: 2,
    tail: ["ledger_commit", "text", "offer_answers"],
    noReply: 0,
  },
  {
    name: "a second commit refused beside the closing one, then an empty step",
    steps: [
      batch([
        fauxText(reservoirReply),
        closingCommit("commit-h"),
        closingCommit("commit-h-2"),
      ]),
    ],
    calls: 2,
    tail: ["text", "ledger_commit", "ledger_commit refused"],
    noReply: 1,
  },
  {
    name: "a failed offer beside the closing commit, then an empty step",
    steps: [
      batch([
        fauxText(reservoirReply),
        closingCommit("commit-i"),
        invalidOffer("offer-i"),
      ]),
    ],
    calls: 2,
    tail: ["text", "ledger_commit", "offer_answers output-error"],
    noReply: 1,
  },
  {
    name: "a commit without endTurn after a batch left open, then an empty step",
    steps: [
      batch([
        fauxText(reservoirReply),
        closingCommit("commit-j"),
        invalidOffer("offer-j"),
      ]),
      batch([openCommit("commit-j-2")]),
    ],
    calls: 3,
    tail: [
      "text",
      "ledger_commit",
      "offer_answers output-error",
      "ledger_commit",
    ],
    noReply: 1,
  },
])(
  "a Ledger batch ending: $name",
  async ({ steps, calls, tail, noReply }) => {
    // Any step past the scripted ones writes nothing.
    const { server, faux } = await startServer([
      ...steps,
      fauxAssistantMessage([]),
    ]);
    let unmount = () => {};
    try {
      ({ unmount } = await openPanel());
      await send("The reservoir is slow.");
      await waitFor(
        async () => {
          const history = await fixture.client?.history();
          expect(history?.settlements.map(({ outcome }) => outcome)).toEqual([
            "completed",
          ]);
          expect(history?.messages.at(-1)?.parts.map(recordedAs)).toEqual(tail);
          expectNotWaiting();
          expect(screen.queryAllByText("No reply received")).toHaveLength(
            noReply,
          );
        },
        { timeout: 20_000 },
      );
      expect(faux.state.callCount).toBe(calls);
      expect(
        screen.queryAllByText(reservoirReply, {
          selector: '[data-role="assistant"] *',
        }),
      ).toHaveLength(tail.includes("text") ? 1 : 0);
      expect(screen.queryByText("Response failed")).toBeNull();
    } finally {
      unmount();
      fixture.fetch = null;
      fixture.client = null;
      await server.stop();
    }
  },
  60_000,
);

test("a no-reply notice stays with its turn when followed history arrives, and leaves when another tab's turn follows", async () => {
  const { server, faux } = await startServer([
    fauxAssistantMessage(
      [fauxToolCall("getLatestNetDefinition", {}, { id: "followed-read" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([]),
  ]);
  let unmount = () => {};
  try {
    ({ unmount } = await openPanel());
    await send("Read the net and finish.");
    // Canonical history names the user's message differently from the
    // panel's local copy, so following it remounts that message. History can
    // replace the transcript only once the turn settles.
    const localUserMessage = await screen.findByText(
      "Read the net and finish.",
      { selector: '[data-role="user"] *' },
    );
    await screen.findByText("No reply received", undefined, {
      timeout: 20_000,
    });
    await waitFor(expectNotWaiting);

    // Followed history for the same turn keeps the notice.
    await waitFor(() => expect(localUserMessage.isConnected).toBe(false), {
      timeout: 20_000,
    });
    expect(screen.getByText("Read the net and finish.")).not.toBeNull();
    expect(screen.getAllByText("No reply received")).toHaveLength(1);

    // Another tab's turn reaches this panel only as followed history.
    const reply = "Another tab's reply.";
    faux.setResponses([fauxAssistantMessage(reply)]);
    const client = fixture.client;
    if (client === null) throw new Error("The panel's Flue client is missing.");
    await client.wait(
      await client.send({
        message: { kind: "user", body: "From another tab." },
      }),
    );
    await screen.findByText(reply, undefined, { timeout: 20_000 });
    await waitFor(expectNotWaiting);
    expect(screen.queryByText("No reply received")).toBeNull();
    expect(faux.state.callCount).toBe(3);
  } finally {
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    await server.stop();
  }
}, 60_000);

test("a no-reply notice does not return under another tab's turn after an unadmitted message", async () => {
  const { server, faux } = await startServer([
    fauxAssistantMessage(
      [fauxToolCall("getLatestNetDefinition", {}, { id: "after-lost-read" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([]),
  ]);
  const serverFetch = fixture.fetch;
  if (serverFetch === null) throw new Error("The server fetch is missing.");
  // Flue refuses the first message outright, so it is never admitted.
  fixture.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (
      request.method === "POST" &&
      (await request.clone().text()).includes("Lost message.")
    ) {
      return Response.json(
        { error: { type: "invalid_request", message: "Refused by the test" } },
        { status: 400 },
      );
    }
    return serverFetch(request);
  };
  let unmount = () => {};
  try {
    ({ unmount } = await openPanel());
    await send("Lost message.");
    await waitFor(
      () => expect(composerText(composerField())).toBe("Lost message."),
      { timeout: 20_000 },
    );
    // A definite refusal drops the optimistic message from the transcript.
    expect(
      screen.queryByText("Lost message.", { selector: '[data-role="user"] *' }),
    ).toBeNull();
    expect(faux.state.callCount).toBe(0);

    await send("Read the net and finish.");
    // Canonical history names the user's message differently from the
    // panel's local copy, so following it remounts that message. History can
    // replace the transcript only once the turn settles, so the message shown
    // while the turn is still running is the local copy.
    const localUserMessage = await waitFor(
      () => {
        screen.getByRole("button", { name: "Stop AI response" });
        return screen.getByText("Read the net and finish.", {
          selector: '[data-role="user"] *',
        });
      },
      { timeout: 20_000 },
    );
    await waitFor(
      () => {
        expect(rowContaining("Checked latest net definition")?.status).toBe(
          "ok",
        );
        expectNotWaiting();
        expect(faux.state.callCount).toBe(2);
        expect(screen.getAllByText("No reply received")).toHaveLength(1);
      },
      { timeout: 20_000 },
    );

    // Followed history carries only the admitted turn, and keeps its notice.
    await waitFor(() => expect(localUserMessage.isConnected).toBe(false), {
      timeout: 20_000,
    });
    expect(screen.getByText("Read the net and finish.")).not.toBeNull();
    expect(
      screen.queryByText("Lost message.", { selector: '[data-role="user"] *' }),
    ).toBeNull();
    expect(screen.getAllByText("No reply received")).toHaveLength(1);

    const reply = "Another tab's reply.";
    faux.setResponses([fauxAssistantMessage(reply)]);
    const client = fixture.client;
    if (client === null) throw new Error("The panel's Flue client is missing.");
    await client.wait(
      await client.send({
        message: { kind: "user", body: "From another tab." },
      }),
    );
    await screen.findByText(reply, undefined, { timeout: 20_000 });
    await waitFor(expectNotWaiting);
    expect(screen.queryByText("No reply received")).toBeNull();
    expect(faux.state.callCount).toBe(3);
  } finally {
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    await server.stop();
  }
}, 60_000);

test("a Stop before any reply keeps one durable marker with its turn, across followed history, reopening and another tab's turn", async () => {
  let waitingForReply = false;
  const { server, faux } = await startServer([
    async (_context, options) => {
      await new Promise<void>((resolve) => {
        options?.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        });
        waitingForReply = true;
      });
      return fauxAssistantMessage([]);
    },
  ]);
  const stoppedNotes = () =>
    screen
      .queryAllByText("Response stopped")
      .map((note) => note.closest("[data-role]")?.getAttribute("data-role"));
  let unmount = () => {};
  try {
    ({ unmount } = await openPanel());
    await send("Start something long.");
    const localUserMessage = await screen.findByText("Start something long.", {
      selector: '[data-role="user"] *',
    });
    await waitFor(() => expect(waitingForReply).toBe(true), {
      timeout: 20_000,
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop AI response" }),
    );
    await screen.findByText("Response stopped", undefined, {
      timeout: 20_000,
    });
    await waitFor(expectNotWaiting);

    // Followed history for the same turn: the user's message remounts under
    // its canonical ID, and the stopped response keeps one marker.
    await waitFor(() => expect(localUserMessage.isConnected).toBe(false), {
      timeout: 20_000,
    });
    expect(stoppedNotes()).toEqual(["assistant"]);

    unmount();
    ({ unmount } = await openPanel());
    await screen.findByText("Start something long.", undefined, {
      timeout: 20_000,
    });
    await waitFor(() => expect(stoppedNotes()).toEqual(["assistant"]), {
      timeout: 20_000,
    });

    const reply = "Another tab's reply.";
    faux.setResponses([fauxAssistantMessage(reply)]);
    const client = fixture.client;
    if (client === null) throw new Error("The panel's Flue client is missing.");
    await client.wait(
      await client.send({
        message: { kind: "user", body: "From another tab." },
      }),
    );
    const later = await screen.findByText(reply, undefined, {
      timeout: 20_000,
    });
    await waitFor(expectNotWaiting);
    expect(stoppedNotes()).toEqual(["assistant"]);
    expect(later.closest('[data-role="assistant"]')?.textContent).not.toContain(
      "Response stopped",
    );
    expect(faux.state.callCount).toBe(2);
  } finally {
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    await server.stop();
  }
}, 60_000);

test("a local Stop stays with its turn when another tab's turn follows", async () => {
  let waitingForReply = false;
  const { server, faux } = await startServer([
    fauxAssistantMessage(
      [fauxToolCall("getLatestNetDefinition", {}, { id: "stopped-read" })],
      { stopReason: "toolUse" },
    ),
    async (_context, options) => {
      await new Promise<void>((resolve) => {
        options?.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        });
        waitingForReply = true;
      });
      return fauxAssistantMessage([]);
    },
  ]);
  let unmount = () => {};
  try {
    ({ unmount } = await openPanel());
    await send("Read the net, then something long.");
    await waitFor(() => expect(waitingForReply).toBe(true), {
      timeout: 20_000,
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop AI response" }),
    );
    await screen.findByText("Response stopped", undefined, {
      timeout: 20_000,
    });
    await waitFor(expectNotWaiting);
    await waitFor(async () => {
      const history = await fixture.client?.history();
      expect(history?.settlements.map(({ outcome }) => outcome)).toEqual([
        "aborted",
      ]);
    });

    const reply = "Another tab's reply.";
    faux.setResponses([fauxAssistantMessage(reply)]);
    const client = fixture.client;
    if (client === null) throw new Error("The panel's Flue client is missing.");
    await client.wait(
      await client.send({
        message: { kind: "user", body: "From another tab." },
      }),
    );
    const later = await screen.findByText(reply, undefined, {
      timeout: 20_000,
    });
    await waitFor(expectNotWaiting);
    // The stopped turn keeps its note; the later reply is not labelled stopped.
    const [stoppedNote, ...otherNotes] =
      screen.getAllByText("Response stopped");
    expect(otherNotes).toEqual([]);
    expect(
      stoppedNote?.closest('[data-role="assistant"]')?.textContent,
    ).toContain("Checked latest net definition");
    expect(later.closest('[data-role="assistant"]')?.textContent).not.toContain(
      "Response stopped",
    );
    expect(faux.state.callCount).toBe(3);
  } finally {
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    await server.stop();
  }
}, 60_000);

test("a call left unanswered by a failed response reads as no result, live and reopened, beside the results it did get", async () => {
  const scenario = {
    id: "baseline",
    name: "Baseline",
    scenarioParameters: [],
    parameterOverrides: {},
    initialState: { type: "per_place" as const, content: {} },
  };
  const { server } = await startServer([
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: "outline-call" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [fauxToolCall("addScenario", scenario, { id: "scenario-call" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [
        fauxToolCall(
          "removeScenario",
          { scenarioId: scenario.id },
          { id: "remove-scenario-call" },
        ),
      ],
      providerFailure,
    ),
  ]);
  let unmount = () => {};
  try {
    ({ unmount } = await openPanel());
    await send("Add then remove a baseline scenario.");

    const expectRemovalWithoutResult = async () => {
      // Without a result, the row names the requested removal, not an outcome.
      const removal = await findNoResultRow("Remove scenario ");
      expect(removal?.text).toContain(noResultLabel);
      expect(rowContaining("Removed scenario")).toBeUndefined();
      expect(removal?.busy).toBeNull();
      expect(rowContaining("Added scenario Baseline")?.status).toBe("ok");
      await waitFor(expectNotWaiting);
    };
    await expectRemovalWithoutResult();
    unmount();
    ({ unmount } = await openPanel());
    await expectRemovalWithoutResult();
    await expectFailedWithUnansweredCall("remove-scenario-call");
  } finally {
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    await server.stop();
  }
}, 60_000);

test("a draft card left unprepared by a failed response becomes a no-result row, live and reopened", async () => {
  const draftInput = {
    experiment: {
      name: "Staffing under peak demand",
      scenarioId: "scenario__peak_demand",
      scenarioParameterValues: { agents: { mode: "range", min: 2, max: 8 } },
      runCount: 20,
      seed: 7,
      dt: 1,
      maxTime: 120,
      metricIds: ["metric__average_waiting_time"],
      execution: {
        mode: "optimize",
        objectiveMetricId: "metric__average_waiting_time",
        direction: "minimize",
        steps: 3,
        runsPerStep: 5,
      },
    },
    declarations: [
      {
        subject: "maxTime",
        statement: "Minutes; the two-hour peak window is 120 minutes.",
      },
    ],
    unsupported: [],
  };
  const { server } = await startServer([
    fauxAssistantMessage(
      [fauxToolCall("getLatestNetDefinition", {}, { id: "read-call" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [
        fauxToolCall("draft_petrinaut_experiment", draftInput, {
          id: "draft-call",
        }),
      ],
      providerFailure,
    ),
  ]);
  let unmount = () => {};
  try {
    ({ unmount } = await openPanel());
    await send("Draft a staffing experiment.");

    const expectDraftWithoutResult = async () => {
      const draft = await findNoResultRow("draft_petrinaut_experiment");
      expect(draft?.text).toContain(noResultLabel);
      expect(draft?.busy).toBeNull();
      expect(rowContaining("Checked latest net definition")?.status).toBe("ok");
      expect(
        document.querySelector('[aria-label="Drafted experiment"]'),
      ).toBeNull();
      expect(screen.queryByText(/Preparing (draft|in another editor)/u)).toBe(
        null,
      );
      await waitFor(expectNotWaiting);
    };
    await expectDraftWithoutResult();
    unmount();
    ({ unmount } = await openPanel());
    await expectDraftWithoutResult();
    await expectFailedWithUnansweredCall("draft-call");
  } finally {
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    await server.stop();
  }
}, 60_000);
