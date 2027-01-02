/** @vitest-environment jsdom */
import { FlueApiError } from "@flue/sdk";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { createJsonDocHandle } from "@hashintel/petrinaut-core";
import {
  ErrorTrackerContext,
  useReadOnlyReason,
} from "@hashintel/petrinaut/react";
import { Petrinaut } from "@hashintel/petrinaut/ui";
import {
  definePetrinautPlugin,
  type PluginHook,
} from "@hashintel/petrinaut/ui/plugin";

import {
  composerText,
  findComposerField,
  replaceComposerText,
} from "../../../testing/composer-field";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../../../testing/petrinaut-jsdom";
import {
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
} from "../../hosts/petrinaut/document-conversation";
import { editorDraftsFor } from "../cards/draft-experiment/drafts";
import { pendingCommentsFor } from "../ledger/comments";
import { createBrowserCallFetch } from "../testing/fake-flue-server";
import { BrunchProvider, type BrunchProviderSession } from "./brunch-provider";
import { brunchPlugin } from "./editor-api-plugin";
import { hostTurnOwnerOf } from "./use-brunch-assistant";

import type { BrunchEditorApi } from "../../hosts/petrinaut/editor-api";
import type { FlueConversationState } from "@flue/sdk";
import type { DraftPetrinautExperimentInput } from "@hashintel/brunch-agent";
import type { PetrinautDocHandle } from "@hashintel/petrinaut-core";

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

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  await preloadLanguageServer();
}, 30_000);
afterEach(() => {
  cleanup();
  server.reset();
  localStorage.clear();
});

const scope = { actorKey: "test-owner", chatEndpoint: "/agents/petrinaut" };
const documentId = "net-1";
const conversationId = brunchEvaluationConversationIdFrom(
  ordinaryConstructionConversationIdFrom(documentId),
);
/** Whose host turns these are: what the composer controls key them on. */
const owner = hostTurnOwnerOf(scope, conversationId);

/**
 * Captures the editor's plugin `api`, as Brunch's own plugin receives it,
 * and lets the test move the editor between modes.
 */
const ApiProbePlugin = definePetrinautPlugin({
  id: "test.api-probe",
  name: "API probe",
  description: "Hands the test the editor's plugin api.",
  author: "HASH",
  access: { document: "read", editor: "write" },
});

/**
 * The real provider, plugin and editor, on an in-memory Flue server: the
 * page's sends, aborts and browser requests are recorded, and the test
 * publishes what the conversation's record shows.
 */
const renderPage = ({
  versionLoad,
}: { versionLoad?: BrunchProviderSession["versionLoad"] } = {}) => {
  const browser = createBrowserCallFetch(() => undefined);
  const apis: BrunchEditorApi[] = [];
  const navigators: ((target: { mode: "simulate" }) => void)[] = [];
  const readOnlyReasons: ReturnType<typeof useReadOnlyReason>[] = [];
  const useApiProbe: PluginHook<typeof ApiProbePlugin> = (api) => {
    apis.push(api as unknown as BrunchEditorApi);
    navigators.push((target) => api.editor.navigate(target));
    readOnlyReasons.push(useReadOnlyReason());
    return {};
  };
  const apiProbe = ApiProbePlugin(useApiProbe);
  const pointer = {
    conversationId: null,
    start: vi.fn<(id: string) => void>(),
    replace: vi.fn<(id: string) => void>(),
  };
  const sessionFor = (
    handle: PetrinautDocHandle,
    load: BrunchProviderSession["versionLoad"],
  ): BrunchProviderSession => ({
    ...scope,
    fetch: browser.fetch,
    openDocument: { documentId, editor: { handle, readTitle: () => "Net" } },
    conversationPointer: pointer,
    voice: { enabled: false, realtime: false },
    interviewBudget: { enabled: false, level: "off", setLevel: () => {} },
    words: { enabled: false },
    ...(load === undefined ? {} : { versionLoad: load }),
  });
  const page = (
    handle: PetrinautDocHandle,
    load: BrunchProviderSession["versionLoad"],
    readonly = false,
  ) => (
    <ErrorTrackerContext value={{ captureException: () => {} }}>
      <BrunchProvider session={sessionFor(handle, load)}>
        <Petrinaut
          handle={handle}
          plugins={[brunchPlugin, apiProbe]}
          readonly={readonly}
        />
      </BrunchProvider>
    </ErrorTrackerContext>
  );
  const handle = createJsonDocHandle({
    initial: { places: [], transitions: [] },
  });
  const view = render(page(handle, versionLoad));
  return {
    browser,
    pointer,
    handle,
    /** The editor's plugin api as it is now. */
    api: () => {
      const editorApi = apis.at(-1);
      if (editorApi === undefined)
        throw new Error("The editor gave no api yet.");
      return editorApi;
    },
    /** The editor's read-only reason as it last rendered. */
    readOnlyReason: () => readOnlyReasons.at(-1),
    /** Moves the editor to Simulate in place, as its own controls do. */
    enterSimulateMode: () =>
      act(async () => {
        navigators.at(-1)?.({ mode: "simulate" });
      }),
    rerender: (
      next: {
        handle?: PetrinautDocHandle;
        versionLoad?: BrunchProviderSession["versionLoad"];
        readonly?: boolean;
      } = {},
    ) =>
      view.rerender(
        page(next.handle ?? handle, next.versionLoad, next.readonly),
      ),
  };
};

const openBrunch = async () => {
  fireEvent.click(
    await screen.findByRole("button", { name: "Show AI assistant" }),
  );
  return findComposerField();
};

/** Lets the panel's 80ms message throttle and any follow-on effects run. */
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 200)));

/** The one conversation instance the page's client reaches. */
const conversationUrl = async () => {
  await vi.waitFor(() => expect(server.clients).toHaveLength(1));
  return server.clients[0]!.url;
};

const refused = () => new FlueApiError(403, "Refused");
const submissionConflict = () =>
  new FlueApiError(409, {
    error: {
      details: "",
      message: "The delivery key already names another payload.",
      meta: { submissionId: "submission-1" },
      type: "submission_conflict",
    },
  });

/**
 * Loses the answers to the next send and to the session's automatic repeat
 * of it, both admitted, so the send ends unconfirmed until it is retried.
 */
const loseBothAnswers = () => {
  server.failNextSend({ kind: "lose-response" });
  server.failNextSend({ kind: "lose-response" });
};

/** The session's own repeat after a lost answer goes under the same key and payload. */
const expectRepeatedUnchanged = () => {
  const [first, repeat] = server.sends;
  expect(server.sends).toHaveLength(2);
  expect(repeat?.idempotencyKey).toBe(first?.idempotencyKey);
  expect(repeat?.message).toEqual(first?.message);
};

const loadedVersion = {
  id: "version-2",
  decisionTime: "2026-11-16T00:00:00.000Z",
};

const userMessages = () => document.querySelectorAll('[data-role="user"]');

/** The record after `submissionId`'s turn was taken in and its reply failed. */
const replyFailed = (
  submissionId: string,
  userMessageId: string,
  text: string,
): FlueConversationState => ({
  conversationId,
  messages: [
    {
      id: userMessageId,
      role: "user",
      purpose: "user",
      display: "visible",
      submissionId,
      parts: [{ type: "text", text, state: "done" }],
    },
  ],
  settlements: [
    {
      submissionId,
      outcome: "failed",
      error: { message: "Response failed after admission" },
    },
  ],
});

// --- The Ledger comments bar --------------------------------------------

const commentsOf = (page: ReturnType<typeof renderPage>) =>
  pendingCommentsFor(page.api().document.net, owner);

const queueComment = (page: ReturnType<typeof renderPage>, text: string) =>
  act(async () => {
    commentsOf(page).add({ text, records: ["c1"] });
  });

const commentsBar = () =>
  screen.queryByRole("group", { name: "Ledger comments" });

test("comments: a refused batch keeps its comments and the composer's draft; its Retry clears only that batch at admission, and a failed reply sends nothing more", async () => {
  const page = renderPage();
  const composer = await openBrunch();
  const url = await conversationUrl();
  await replaceComposerText(composer, "Unsent ordinary draft");
  await queueComment(page, "Use nine agents");

  server.failNextSend({ kind: "refuse", error: refused() });
  fireEvent.click(await screen.findByRole("button", { name: "Send" }));
  await screen.findByRole("button", { name: "Retry" });
  expect(server.sends).toHaveLength(1);
  expect(commentsBar()?.textContent).toContain("1 comment");
  expect(commentsBar()?.textContent).toContain("could not be sent");
  expect(composerText(composer)).toBe("Unsent ordinary draft");

  // The retry is held at the server while another comment is written.
  const held = server.holdNextSend();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await vi.waitFor(() => expect(server.sends).toHaveLength(2));
  await queueComment(page, "Then add a queue");
  expect(commentsOf(page).get().comments).toHaveLength(2);
  expect(commentsOf(page).get().sending).toBe("pending");
  await act(async () => held.release());

  // Admitted: the submitted batch goes, the later comment stays, before any
  // reply exists in the record.
  await vi.waitFor(() =>
    expect(commentsOf(page).get()).toMatchObject({
      sending: "idle",
      comments: [{ text: "Then add a queue" }],
    }),
  );
  expect(server.recordAt(url)).toBeUndefined();
  expect(commentsBar()?.textContent).toContain("1 comment on the Ledger");
  expect(composerText(composer)).toBe("Unsent ordinary draft");
  const [first, retried] = server.sends;
  expect(retried?.message).toMatchObject({
    kind: "signal",
    tagName: "brunch.ledger-comments",
  });
  // A refused batch is never on the server: its retry goes under a new key.
  expect(retried?.idempotencyKey).not.toBe(first?.idempotencyKey);

  // The admitted turn's reply fails: that is the reply's failure, not the
  // batch's, so nothing is resent and the bar offers no Retry.
  await act(async () => {
    server.publish(
      url,
      replyFailed("submission-1", "comments-turn", "Use nine agents"),
    );
  });
  await settle();
  expect(server.sends).toHaveLength(2);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(commentsOf(page).get().sending).toBe("idle");
});

test("comments: a batch goes as the comment signal carrying the loaded version", async () => {
  const page = renderPage({ versionLoad: loadedVersion });
  await openBrunch();
  await conversationUrl();
  await queueComment(page, "Use nine agents");
  fireEvent.click(await screen.findByRole("button", { name: "Send" }));
  await vi.waitFor(() => expect(commentsBar()).toBeNull());
  expect(server.sends).toHaveLength(1);
  expect(server.sends[0]?.message).toMatchObject({
    kind: "signal",
    tagName: "brunch.ledger-comments",
    attributes: {
      "version-load-id": loadedVersion.id,
      "version-load-decision-time": loadedVersion.decisionTime,
    },
  });
});

test("comments: a batch whose admission went unconfirmed is retried with its first key and payload after a context-only version load, and the server's deduplicated admission clears it", async () => {
  const page = renderPage();
  await openBrunch();
  await conversationUrl();
  await queueComment(page, "Use nine agents");
  loseBothAnswers();
  fireEvent.click(await screen.findByRole("button", { name: "Send" }));
  const retry = await screen.findByRole("button", { name: "Retry" });
  expect(commentsBar()?.textContent).toContain("Delivery unconfirmed");
  expect(commentsOf(page).get().sending).toBe("uncertain");
  expectRepeatedUnchanged();

  // A version load on the same handle changes only the send context: the
  // session, its client and its observation stay.
  page.rerender({ versionLoad: loadedVersion });
  await settle();
  expect(server.clients).toHaveLength(1);
  expect(server.clients[0]?.observations.every(({ closed }) => !closed)).toBe(
    true,
  );

  fireEvent.click(retry);
  await vi.waitFor(() => expect(commentsBar()).toBeNull());
  expect(server.sends).toHaveLength(3);
  const [first, , retried] = server.sends;
  expect(retried?.idempotencyKey).toBe(first?.idempotencyKey);
  expect(retried?.message).toEqual(first?.message);
  // The first send's context, without the version loaded after it.
  expect(JSON.stringify(retried?.message)).not.toContain(loadedVersion.id);
});

test("comments: an unconfirmed batch whose retry meets a submission conflict ends cleared, freeing the bar", async () => {
  const page = renderPage();
  await openBrunch();
  const url = await conversationUrl();
  await queueComment(page, "Use nine agents");
  loseBothAnswers();
  fireEvent.click(await screen.findByRole("button", { name: "Send" }));
  const retry = await screen.findByRole("button", { name: "Retry" });
  expectRepeatedUnchanged();
  server.failNextSend({ kind: "refuse", error: submissionConflict() });
  fireEvent.click(retry);
  await vi.waitFor(() => expect(commentsBar()).toBeNull());
  expect(server.sends).toHaveLength(3);
  expect(commentsOf(page).get().sending).toBe("idle");
  // The batch's reply holds the bar while it runs; once the record settles
  // the batch's submission, the next comment can go.
  await queueComment(page, "Another comment");
  const send = await screen.findByRole("button", { name: "Send" });
  expect(send.hasAttribute("disabled")).toBe(true);
  await act(async () => {
    server.publish(url, {
      ...replyFailed("submission-1", "comments-turn", "Use nine agents"),
      settlements: [{ submissionId: "submission-1", outcome: "completed" }],
    });
  });
  await vi.waitFor(() => expect(send.hasAttribute("disabled")).toBe(false));
});

// --- The experiment follow-up -------------------------------------------

const draftInput: DraftPetrinautExperimentInput = {
  experiment: {
    name: "Run",
    scenarioId: "scenario",
    scenarioParameterValues: {},
    runCount: 1,
    seed: 1,
    dt: 1,
    maxTime: 1,
    metricIds: [],
    execution: { mode: "simulate" },
  },
  declarations: [],
  unsupported: [],
};

/** The record holding the draft call whose run the follow-up reports. */
const recordWithDraft: FlueConversationState = {
  conversationId,
  settlements: [{ submissionId: "earlier-submission", outcome: "completed" }],
  messages: [
    {
      id: "assistant-draft",
      role: "assistant",
      purpose: "assistant",
      display: "visible",
      submissionId: "earlier-submission",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "draft_petrinaut_experiment",
          toolCallId: "result-tool",
          state: "output-available",
          input: draftInput,
          output: { brunchBrowserResult: true, output: { status: "drafted" } },
        },
      ],
    },
  ] as FlueConversationState["messages"],
};

/** The finished run of `result-tool`, as its card registers it. */
const finishedExperimentDraft = {
  toolCallId: "result-tool",
  dismissed: false,
  prepared: null,
  invalid: null,
  definition: {
    places: [],
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
  },
  input: draftInput,
  run: {
    phase: "finished" as const,
    result: {
      status: "complete" as const,
      experimentId: "experiment",
      name: "Run",
      runsCompleted: 1,
      metrics: [],
    },
  },
};

const followUpOf = (page: ReturnType<typeof renderPage>) =>
  editorDraftsFor(page.api().document.net, owner)
    .get()
    .drafts.get("result-tool")?.followUp;

/** Opens Brunch on the draft's record, keeps a composer draft, finishes the run. */
const finishExperiment = async (page: ReturnType<typeof renderPage>) => {
  server.holdHistory();
  const composer = await openBrunch();
  const url = await conversationUrl();
  await act(async () => {
    server.publish(url, recordWithDraft);
    server.releaseHistory();
  });
  await vi.waitFor(() =>
    expect(
      document.querySelector('[data-message-id="assistant-draft"]'),
    ).not.toBeNull(),
  );
  await replaceComposerText(composer, "Keep this draft");
  await act(async () => {
    editorDraftsFor(page.api().document.net, owner).register(
      finishedExperimentDraft,
    );
  });
  return { composer, url };
};

const retrySummary = () =>
  screen.queryByRole("button", { name: "Retry result summary" });

test("follow-up: finished results go once as an ordinary user turn, not the comment signal, keeping the composer's draft", async () => {
  const page = renderPage();
  const { composer } = await finishExperiment(page);
  await vi.waitFor(() => expect(followUpOf(page)).toBe("sent"));
  await settle();
  expect(server.sends).toHaveLength(1);
  const [sent] = server.sends;
  expect(sent?.idempotencyKey).toMatch(/^ai-sdk:user:/u);
  expect(sent?.message).not.toMatchObject({ kind: "signal" });
  expect(JSON.stringify(sent?.message)).toContain(
    "The experiment I chose to run has finished",
  );
  expect(retrySummary()).toBeNull();
  expect(composerText(composer)).toBe("Keep this draft");
});

test("follow-up: a definite refusal is failed, not unconfirmed, and its Retry delivers", async () => {
  const page = renderPage();
  server.failNextSend({ kind: "refuse", error: refused() });
  const { composer } = await finishExperiment(page);
  await vi.waitFor(() => expect(followUpOf(page)).toBe("failed"));
  const retry = await screen.findByRole("button", {
    name: "Retry result summary",
  });
  expect(server.sends).toHaveLength(1);
  fireEvent.click(retry);
  await vi.waitFor(() => expect(followUpOf(page)).toBe("sent"));
  await settle();
  expect(server.sends).toHaveLength(2);
  expect(retrySummary()).toBeNull();
  expect(composerText(composer)).toBe("Keep this draft");
});

test("follow-up: an unconfirmed admission is retried with its first key and payload after a context-only version load", async () => {
  const page = renderPage();
  loseBothAnswers();
  const { composer } = await finishExperiment(page);
  await vi.waitFor(() => expect(followUpOf(page)).toBe("unconfirmed"));
  const retry = await screen.findByRole("button", {
    name: "Retry result summary",
  });
  expectRepeatedUnchanged();

  page.rerender({ versionLoad: loadedVersion });
  await settle();
  expect(server.clients).toHaveLength(1);

  fireEvent.click(retry);
  await vi.waitFor(() => expect(followUpOf(page)).toBe("sent"));
  expect(server.sends).toHaveLength(3);
  const [first, , retried] = server.sends;
  expect(retried?.idempotencyKey).toBe(first?.idempotencyKey);
  expect(retried?.message).toEqual(first?.message);
  expect(retrySummary()).toBeNull();
  expect(composerText(composer)).toBe("Keep this draft");
});

test("follow-up: an unconfirmed admission whose retry meets a submission conflict ends sent", async () => {
  const page = renderPage();
  loseBothAnswers();
  await finishExperiment(page);
  const retry = await screen.findByRole("button", {
    name: "Retry result summary",
  });
  expect(followUpOf(page)).toBe("unconfirmed");
  server.failNextSend({ kind: "refuse", error: submissionConflict() });
  fireEvent.click(retry);
  await vi.waitFor(() => expect(followUpOf(page)).toBe("sent"));
  await settle();
  expect(server.sends).toHaveLength(3);
  expect(retrySummary()).toBeNull();
});

test("follow-up: an admitted summary whose reply fails is not offered again", async () => {
  const page = renderPage();
  const { url } = await finishExperiment(page);
  await vi.waitFor(() => expect(followUpOf(page)).toBe("sent"));
  await act(async () => {
    server.publish(url, {
      ...recordWithDraft,
      messages: [
        ...recordWithDraft.messages,
        ...replyFailed("submission-1", "follow-up", "The experiment").messages,
      ],
      settlements: [
        ...recordWithDraft.settlements,
        ...replyFailed("submission-1", "follow-up", "").settlements,
      ],
    });
  });
  await settle();
  expect(server.sends).toHaveLength(1);
  expect(retrySummary()).toBeNull();
  expect(followUpOf(page)).toBe("sent");
});

// --- The ordinary composer ----------------------------------------------

test.each([
  {
    failure: "a definite refusal gives the text back and drops",
    error: refused(),
    restored: true,
    kept: 0,
    sends: 1,
  },
  {
    failure: "an ambiguous failure keeps",
    error: new TypeError("Connection lost after request write"),
    restored: false,
    kept: 1,
    // It may have arrived: the session repeats it once, unchanged.
    sends: 2,
  },
  {
    failure: "an abort after the request was made keeps",
    error: new DOMException("cancelled", "AbortError"),
    restored: false,
    kept: 1,
    sends: 2,
  },
  {
    // The key already names an admission: the message arrived.
    failure: "a submission conflict delivers, and keeps",
    error: submissionConflict(),
    restored: false,
    kept: 1,
    sends: 1,
  },
])(
  "composer: $failure the optimistic message",
  async ({ error, restored, kept, sends }) => {
    renderPage();
    const composer = await openBrunch();
    await conversationUrl();
    await replaceComposerText(composer, "Hello Brunch");
    server.failNextSend({ kind: "refuse", error });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await vi.waitFor(() =>
      expect(composerText(composer)).toBe(restored ? "Hello Brunch" : ""),
    );
    await settle();
    expect(server.sends).toHaveLength(sends);
    if (sends === 2) expectRepeatedUnchanged();
    expect(userMessages()).toHaveLength(kept);
    if (!restored) {
      expect(screen.queryByText("AI assistant error")).toBeNull();
    }
  },
);

test("composer: a definite refusal that lands after more was typed keeps the later text", async () => {
  renderPage();
  const composer = await openBrunch();
  await conversationUrl();
  await replaceComposerText(composer, "Model the arrivals");
  const refusal = Promise.withResolvers<void>();
  server.failNextSend({
    kind: "refuse",
    error: refused(),
    released: refusal.promise,
  });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await vi.waitFor(() => expect(server.sends).toHaveLength(1));
  expect(composerText(composer)).toBe("");

  await replaceComposerText(composer, "Something else");
  await act(async () => refusal.resolve());
  await settle();
  expect(userMessages()).toHaveLength(0);
  expect(composerText(composer)).toBe("Something else");
});

test("composer: New conversation starts the next conversation with an empty composer", async () => {
  const page = renderPage();
  const composer = await openBrunch();
  await conversationUrl();
  await replaceComposerText(composer, "Hello Brunch");
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await vi.waitFor(() => expect(userMessages()).toHaveLength(1));
  await replaceComposerText(composer, "Unsent draft");

  fireEvent.click(screen.getByRole("button", { name: "New conversation" }));

  await vi.waitFor(() => expect(page.pointer.replace).toHaveBeenCalledOnce());
  await settle();
  expect(composerText(await findComposerField())).toBe("");
});

// --- Which editor the controls belong to --------------------------------

const newHandle = () =>
  createJsonDocHandle({ initial: { places: [], transitions: [] } });

test("editor: a saved version's handle on the same document carries no pending comment Retry or follow-up Retry to the new editor, and sends nothing", async () => {
  server.holdHistory();
  const page = renderPage();
  await openBrunch();
  await conversationUrl();
  await act(async () => {
    server.publish(server.clients[0]!.url, recordWithDraft);
    server.releaseHistory();
  });
  await queueComment(page, "Use nine agents");
  server.failNextSend({ kind: "refuse", error: refused() });
  fireEvent.click(await screen.findByRole("button", { name: "Send" }));
  await screen.findByRole("button", { name: "Retry" });
  server.failNextSend({ kind: "refuse", error: refused() });
  await act(async () => {
    editorDraftsFor(page.api().document.net, owner).register(
      finishedExperimentDraft,
    );
  });
  await screen.findByRole("button", { name: "Retry result summary" });
  expect(server.sends).toHaveLength(2);
  const oldNet = page.api().document.net;

  page.rerender({ handle: newHandle() });
  // The new editor's session: a client of its own, the old one's
  // observation closed.
  await vi.waitFor(() => expect(server.clients).toHaveLength(2));
  await vi.waitFor(() =>
    expect(server.clients[0]?.observations.every(({ closed }) => closed)).toBe(
      true,
    ),
  );
  expect(server.clients[1]?.url).toBe(server.clients[0]?.url);
  await settle();
  expect(page.api().document.net).not.toBe(oldNet);
  expect(commentsBar()).toBeNull();
  expect(retrySummary()).toBeNull();
  expect(server.sends).toHaveLength(2);
  // The old editor's pending work stays with it, not dropped.
  expect(pendingCommentsFor(oldNet, owner).get()).toMatchObject({
    sending: "failed",
    comments: [{ text: "Use nine agents" }],
  });
});

test("editor: turning the editor read-only alone builds a new Petrinaut instance on the same handle, so the session on that editor ends and the same conversation reopens on the new one", async () => {
  const page = renderPage();
  await openBrunch();
  const url = await conversationUrl();
  const net = page.api().document.net;
  await queueComment(page, "Use nine agents");

  page.rerender({ readonly: true });
  // `<Petrinaut>` makes one instance per handle *and* `readonly`: the
  // plugin's editor (its document api and net) is new, the handle is not.
  await vi.waitFor(() => expect(server.clients).toHaveLength(2));
  expect(page.api().document.net).not.toBe(net);
  expect(page.api().document.id).toBe(page.handle.id);
  expect(server.clients[1]?.url).toBe(url);
  expect(server.clients[0]?.observations.every(({ closed }) => closed)).toBe(
    true,
  );
  expect(server.clients[1]?.observations.map(({ closed }) => closed)).toEqual([
    false,
  ]);
  await settle();
  // Still shown, on the same conversation; the old editor's pending
  // comment stays with that editor, and nothing was sent.
  expect(await findComposerField()).toBeTruthy();
  expect(commentsBar()).toBeNull();
  expect(pendingCommentsFor(net, owner).get().comments).toHaveLength(1);
  expect(server.sends).toHaveLength(0);
});

test("editor: a read-only reason on the unchanged editor (Simulate mode) keeps the session; edits are refused when they run, not by reopening", async () => {
  const page = renderPage();
  await openBrunch();
  await conversationUrl();
  const net = page.api().document.net;
  expect(page.readOnlyReason()).toBeNull();
  await page.enterSimulateMode();
  await vi.waitFor(() =>
    expect(page.readOnlyReason()).toEqual({ kind: "simulate-mode" }),
  );
  await settle();
  // The same editor instance: nothing reopens or closes.
  expect(page.api().document.net).toBe(net);
  expect(server.clients).toHaveLength(1);
  expect(server.clients[0]?.observations.map(({ closed }) => closed)).toEqual([
    false,
  ]);
  // That the session's editor reads the refusal current when a call runs
  // or asks consent is `editor-browser-calls.ts`'s `editRefusal` check,
  // witnessed on the same reader across a mode change by
  // `temporary-editor-compat.in-editor.test.tsx` ("answers a later call,
  // from a reader captured earlier, with the editor's state at that moment").
});

// --- A turn that ends on a Ledger commit -----------------------------------

/** Sends one composer turn whose record ends on a recorded Ledger commit. */
const sendTurnEndingOnCommit = async (replyText: string | undefined) => {
  renderPage();
  const composer = await openBrunch();
  const url = await conversationUrl();
  await replaceComposerText(composer, "The reservoir is slow.");
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await vi.waitFor(() => expect(server.sends).toHaveLength(1));
  await act(async () => {
    server.publish(url, {
      conversationId,
      messages: [
        {
          id: "user-commit",
          role: "user",
          purpose: "user",
          display: "visible",
          submissionId: "submission-1",
          parts: [{ type: "text", text: "The reservoir is slow." }],
        },
        {
          id: "entry-commit",
          role: "assistant",
          purpose: "assistant",
          display: "visible",
          submissionId: "submission-1",
          parts: [
            ...(replyText === undefined
              ? []
              : [{ type: "text" as const, text: replyText }]),
            {
              type: "dynamic-tool",
              toolCallId: "commit-1",
              toolName: "ledger_commit",
              state: "output-available",
              input: { entries: [], endTurn: true },
              output: { status: "recorded", commitId: "commit-1", revision: 1 },
            },
          ],
        },
      ] as FlueConversationState["messages"],
      settlements: [
        {
          submissionId: "submission-1",
          outcome: "completed",
          answeredBySubmissionId: "submission-1",
        },
      ],
    });
  });
  await vi.waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Stop AI response" }),
    ).toBeNull(),
  );
  await settle();
  expect(server.sends).toHaveLength(1);
};

test("composer: a sent turn with reply text before its Ledger commit shows the text and no no-reply note", async () => {
  await sendTurnEndingOnCommit("Recorded the reservoir.");
  screen.getByText("Recorded the reservoir.");
  expect(screen.queryAllByText("No reply received")).toHaveLength(0);
});

// The server ends a turn on its commit only once the turn has replied; a
// commit with no reply text beside it left the turn open, and the step that
// followed wrote nothing.
test("composer: a sent turn ending on a Ledger commit with no reply text shows one no-reply note", async () => {
  await sendTurnEndingOnCommit(undefined);
  expect(screen.queryAllByText("No reply received")).toHaveLength(1);
});

test("composer: a sent turn that failed before any assistant message shows its failure under the person's message", async () => {
  renderPage();
  const composer = await openBrunch();
  const url = await conversationUrl();
  await replaceComposerText(composer, "The reservoir is slow.");
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await vi.waitFor(() => expect(server.sends).toHaveLength(1));
  await act(async () => {
    server.publish(url, {
      conversationId,
      messages: [
        {
          id: "user-failed",
          role: "user",
          purpose: "user",
          display: "visible",
          submissionId: "submission-1",
          parts: [{ type: "text", text: "The reservoir is slow." }],
        },
      ] as FlueConversationState["messages"],
      settlements: [
        {
          submissionId: "submission-1",
          outcome: "failed",
          answeredBySubmissionId: "submission-1",
        },
      ],
    });
  });
  await vi.waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Stop AI response" }),
    ).toBeNull(),
  );
  await settle();
  const [failure, ...others] = screen.getAllByText("Response failed");
  expect(others).toEqual([]);
  const ending = failure?.closest("[data-role]");
  if (ending === null || ending === undefined) {
    throw new Error("The failure shows in no message.");
  }
  expect(ending.getAttribute("data-role")).toBe("assistant");
  const person = screen.getByText("The reservoir is slow.", {
    selector: '[data-role="user"] *',
  });
  expect(person.compareDocumentPosition(ending)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  expect(screen.queryAllByText("No reply received")).toHaveLength(0);
  // Nothing was sent again for it.
  expect(server.sends).toHaveLength(1);
});
