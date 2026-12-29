/** @vitest-environment jsdom */
import { FlueApiError } from "@flue/sdk";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { isValidElement, type ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { brunchTools, ledgerCommentsMessage } from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
  toPetrinautId,
  type PetrinautDocHandle,
} from "@hashintel/petrinaut-core";
import { ErrorTrackerContext } from "@hashintel/petrinaut/react";

import { parsePetrinautUserMessageBody } from "../../../contracts/hosts/petrinaut/contextual-user-message";
import {
  browserConversationPointer,
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
} from "../../hosts/petrinaut/document-conversation";
import { documentRevisionOf } from "../../hosts/petrinaut/document-revision";
import { createTestEditorApi } from "../testing/create-test-editor-api";
import { createBrowserCallFetch } from "../testing/fake-flue-server";
import { useBrunchAssistant } from "./use-brunch-assistant";

import type { BrunchHostSave } from "../../hosts/hash/hash-petrinaut-save";
import type { SessionEditor } from "./editor-browser-calls";
import type { BrunchPanelConfig } from "./petrinaut";
import type { BrunchOpenDocument } from "./use-brunch-assistant";
import type { FlueConversationState } from "@flue/sdk";

const server = await vi.hoisted(async () =>
  (await import("../testing/fake-flue-server")).createFakeFlueServer(),
);
vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (options: { url: string; fetch?: typeof fetch }) =>
    server.createFlueClient(options),
}));

afterEach(() => {
  cleanup();
  server.reset();
  localStorage.clear();
});

const netOneId = toPetrinautId("net-1");
const netTwoId = toPetrinautId("net-2");

const emptyDefinition = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

const openDocument = (documentId = netOneId): BrunchOpenDocument => ({
  documentId,
  editor: {
    handle: createJsonDocHandle({
      id: documentId,
      initial: structuredClone(emptyDefinition),
    }),
    readTitle: () => documentId,
  },
});

/** An editor of `document`'s handle, as Brunch's plugin hands it to the host. */
const editorOf = (document: BrunchOpenDocument | null): SessionEditor | null =>
  document?.editor === undefined || document.editor === null
    ? null
    : {
        api: createTestEditorApi(
          createPetrinaut({ document: document.editor.handle }),
        ),
        editRefusal: () => null,
      };

/** The open document and an editor of it, as the provider passes them. */
const showing = (document: BrunchOpenDocument | null) => ({
  openDocument: document,
  pluginEditor: editorOf(document),
});

type IssuedCall = {
  readonly toolName: string;
  readonly input: unknown;
  readonly expectedRevision?: string;
};

const captureException = vi.fn<(error: unknown, context?: unknown) => void>();
const ErrorTracker = ({ children }: { children: ReactNode }) => (
  <ErrorTrackerContext value={{ captureException }}>
    {children}
  </ErrorTrackerContext>
);

/**
 * The real hook over the in-memory Flue server, shown in an editor of the
 * open document. Browser calls the test issues are claimable through the
 * host's `fetch`; the test publishes what the conversation's record shows.
 */
const renderAssistant = (
  overrides: Partial<Parameters<typeof useBrunchAssistant>[0]> = {},
) => {
  captureException.mockClear();
  const issued = new Map<string, IssuedCall>();
  const browser = createBrowserCallFetch((toolCallId, binding) => {
    const call = issued.get(toolCallId);
    return call === undefined || binding === null
      ? undefined
      : { capability: `capability-${toolCallId}`, binding, ...call };
  });
  const input: Parameters<typeof useBrunchAssistant>[0] = {
    actorKey: "test-owner",
    chatEndpoint: "/agents/petrinaut",
    fetch: browser.fetch,
    selected: true,
    ...showing(openDocument()),
    voice: { enabled: false, realtime: false },
    interviewBudget: { enabled: false, level: "off", setLevel: vi.fn() },
    words: { enabled: false },
    ...overrides,
  };
  const rendered = renderHook((props) => useBrunchAssistant(props), {
    initialProps: input,
    wrapper: ErrorTracker,
  });
  const assistant = (): BrunchPanelConfig => {
    const current = rendered.result.current.assistant;
    if (current === null) throw new Error("Brunch's assistant is not ready");
    return current;
  };
  const conversationUrl = async () => {
    await waitFor(() => expect(server.clients.length).toBeGreaterThan(0));
    return server.clients.at(-1)!.url;
  };
  const ledgerTab = () => {
    const content = assistant().additionalTab?.content;
    if (
      !isValidElement<{
        highlightChanges?: boolean;
        history: { messages: readonly unknown[] };
      }>(content)
    ) {
      throw new Error("Missing Ledger tab");
    }
    return content.props;
  };
  return {
    ...rendered,
    input,
    browser,
    issued,
    assistant,
    conversationUrl,
    /** Shows `state` as the latest client's conversation record. */
    publish: async (state: Omit<FlueConversationState, "conversationId">) => {
      const url = await conversationUrl();
      const conversationId = assistant().conversationId ?? "";
      await act(async () => {
        server.publish(url, { conversationId, ...state });
      });
    },
    ledgerTab,
    highlighted: () => ledgerTab().highlightChanges ?? true,
    /** Sends `text` as a host turn of the session, as the composer does. */
    send: (messageId: string, text: string) =>
      assistant().session.send({ messageId, text }),
    view: () => assistant().session.source.getView(),
    claimsOf: (toolCallId: string) =>
      browser.requests.filter(
        (request) =>
          request.startsWith("GET ") &&
          request.endsWith(`/browser-calls/${toolCallId}`),
      ),
    /** The results and failures posted for a call, apart from its lease renewals. */
    postedFor: (toolCallId: string) =>
      browser.bodies.filter(
        ({ path }) =>
          path.includes(`/browser-calls/${toolCallId}`) &&
          !path.endsWith("/lease"),
      ),
  };
};

type Rendered = ReturnType<typeof renderAssistant>;

/** Waits for the session to open and read its first history. */
const ready = async (rendered: Rendered) => {
  await waitFor(() => expect(rendered.result.current.assistant).not.toBeNull());
  await rendered.conversationUrl();
};

/** Lets the session's pending work run. */
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 100)));

type RecordMessage = FlueConversationState["messages"][number];

const userTurn = (
  id: string,
  submissionId: string | undefined,
  text: string,
): RecordMessage =>
  ({
    id,
    role: "user",
    purpose: "user",
    display: "visible",
    ...(submissionId === undefined ? {} : { submissionId }),
    parts: [{ type: "text", text, state: "done" }],
  }) as RecordMessage;

const replyWith = (
  id: string,
  submissionId: string,
  parts: readonly unknown[],
): RecordMessage =>
  ({
    id,
    role: "assistant",
    purpose: "assistant",
    display: "visible",
    submissionId,
    parts,
  }) as RecordMessage;

const pendingCall = (toolCallId: string, toolName: string, input: unknown) => ({
  type: "dynamic-tool",
  toolCallId,
  toolName,
  state: "input-available",
  input,
});

const placeInput = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  targetComponentId: null,
});

/** The session's own send of `text`, and the record's running reply to it waiting on `calls`. */
const sendIssuing = async (
  rendered: Rendered,
  text: string,
  calls: readonly ({ readonly toolCallId: string } & IssuedCall)[],
) => {
  const before = server.sends.length;
  const messageId = `message-${before}`;
  await act(async () => {
    expect(await rendered.send(messageId, text)).toBe("admitted");
  });
  const submissionId = `submission-${before + 1}`;
  for (const { toolCallId, ...call } of calls) {
    rendered.issued.set(toolCallId, call);
  }
  await rendered.publish({
    messages: [
      userTurn(messageId, submissionId, text),
      replyWith(
        "reply",
        submissionId,
        calls.map(({ toolCallId, toolName, input }) =>
          pendingCall(toolCallId, toolName, input),
        ),
      ),
    ],
    settlements: [],
  });
};

const awaitingConsent = (rendered: Rendered, toolCallId: string) =>
  waitFor(() =>
    expect(rendered.view().calls[toolCallId]?.status).toBe("awaiting-consent"),
  );

const allow = (rendered: Rendered, toolCallId: string) =>
  act(async () => {
    rendered.assistant().session.source.actions.respondToApproval({
      toolCallId,
      kind: "allow-once",
    });
  });

// --- The assistant's configuration ---------------------------------------

test("empty-net suggestions are absent unless the host supplies them", async () => {
  const rendered = renderAssistant();
  await ready(rendered);
  expect(rendered.assistant().starterChips).toBeUndefined();
});

test("passes host-owned starters to the panel configuration", async () => {
  const starterChips = [{ id: "demo", label: "Demo", prompt: "Build a demo" }];
  const rendered = renderAssistant({ starterChips });
  await ready(rendered);
  expect(rendered.assistant().starterChips).toBe(starterChips);
});

test("mounts document-bound Brunch: its conversation, Chat and Ledger, the approval cards with the auto layout's, the draft tool, Brunch's own tools, and no brunch_ask", async () => {
  const rendered = renderAssistant();
  await ready(rendered);
  const assistant = rendered.assistant();
  const conversationId = brunchEvaluationConversationIdFrom(
    ordinaryConstructionConversationIdFrom(netOneId),
  );

  expect(assistant.conversationId).toBe(conversationId);
  expect(assistant.primaryLabel).toBe("Chat");
  expect(assistant.additionalTab?.label).toBe("Ledger");
  expect(assistant.workingLabel).toBe("Working…");
  expect(assistant.canClearMessages).toBe(true);
  const interactive = assistant.interactiveTools?.map(
    ({ toolName }) => toolName,
  );
  expect(interactive).toEqual(
    expect.arrayContaining([
      "applyAutoLayout",
      "removePlace",
      brunchTools.draftPetrinautExperiment,
    ]),
  );
  expect(interactive).not.toContain("brunch_ask");
  // A host that can't save offers no save card.
  expect(interactive).not.toContain(brunchTools.appSaveNet);
  expect(assistant.automaticTools?.map(({ toolName }) => toolName)).toEqual([
    "getLatestNetDefinition",
    "readNetOutline",
    "readNetStructure",
    "getNetCompilationErrors",
    "addPlace",
    "addTransition",
    "addArc",
  ]);
  expect(
    assistant.resolveToolPresentation?.({
      toolName: "layout_petrinaut_net",
      state: "pending",
      input: {},
      output: undefined,
      error: undefined,
    }),
  ).toBeUndefined();

  // Each send carries the document's binding.
  await act(async () => {
    await rendered.send("message-1", "Hello");
  });
  expect(server.sends[0]?.initialData).toEqual({
    binding: {
      conversationId,
      documentId: netOneId,
      incarnationId: netOneId,
    },
  });
});

test("the Ledger's activity is empty for a conversation Flue does not have, unknown while its history is read, and the history's once read", async () => {
  const absent = renderAssistant();
  await ready(absent);
  await waitFor(() =>
    expect(absent.assistant().additionalTab?.activityIdentities).toEqual([]),
  );
  absent.unmount();
  server.reset();

  server.holdHistory();
  const reading = renderAssistant();
  await ready(reading);
  await settle();
  expect(reading.assistant().additionalTab?.activityIdentities).toBeUndefined();
  await reading.publish({ messages: highlightFirstTurn, settlements: [] });
  await waitFor(() =>
    expect(
      reading.assistant().additionalTab?.activityIdentities?.length,
    ).toBeGreaterThan(0),
  );
});

// The transcript keeps a finished message's drawing while the tool lists keep
// their identity.
test("a new history snapshot keeps the tool lists, so the transcript keeps its finished messages", async () => {
  const rendered = renderAssistant();
  await ready(rendered);
  await rendered.publish({ messages: [], settlements: [] });
  await settle();
  const before = rendered.assistant();

  await rendered.publish({
    messages: [],
    settlements: [{ submissionId: "submission-1", outcome: "completed" }],
  });
  await settle();

  expect(rendered.assistant().automaticTools).toEqual(before.automaticTools);
  for (const [index, tool] of (
    rendered.assistant().automaticTools ?? []
  ).entries()) {
    expect(tool).toBe(before.automaticTools?.[index]);
  }
  expect(rendered.assistant().interactiveTools).toEqual(
    before.interactiveTools,
  );
  for (const [index, tool] of (
    rendered.assistant().interactiveTools ?? []
  ).entries()) {
    expect(tool).toBe(before.interactiveTools?.[index]);
  }
});

// --- Calls the session runs ----------------------------------------------

test("a destructive edit waiting for approval ends with the conversation Clear replaces, runs nothing and posts nothing", async () => {
  const rendered = renderAssistant({
    ...showing({
      ...openDocument(),
      editor: {
        handle: createJsonDocHandle({
          id: netOneId,
          initial: {
            ...structuredClone(emptyDefinition),
            places: [placeInput("queue", "Queue")],
          },
        }),
        readTitle: () => "Net",
      },
    }),
  });
  await ready(rendered);
  await sendIssuing(rendered, "Remove the queue", [
    {
      toolCallId: "remove-1",
      toolName: "removePlace",
      input: { placeId: "queue" },
    },
  ]);
  await awaitingConsent(rendered, "remove-1");
  const handle = rendered.input.openDocument?.editor?.handle;

  act(() => rendered.assistant().onClearMessages?.());
  await waitFor(() => expect(server.clients).toHaveLength(2));
  await settle();

  expect(server.clients[0]?.observations.every(({ closed }) => closed)).toBe(
    true,
  );
  expect(rendered.claimsOf("remove-1")).toHaveLength(1);
  // Leaving stops the call where it stands: no result and no failure.
  expect(rendered.browser.bodies).toEqual([]);
  expect(handle?.doc()?.places).toHaveLength(1);
});

const handEdit = (handle: PetrinautDocHandle) =>
  act(async () => {
    handle.change((draft) => {
      draft.places.push({
        id: "hand-place",
        name: "Hand place",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      });
    });
  });

/** A bound assistant whose host can save, its issued save waiting on its card. */
const renderSaveAwaitingCard = async (save: BrunchHostSave["save"]) => {
  const document = openDocument();
  const handle = document.editor!.handle;
  const rendered = renderAssistant({
    ...showing(document),
    hostSave: {
      read: () => ({ title: "Net", lastSavedTime: null, refusal: null }),
      save,
    },
  });
  await ready(rendered);
  await sendIssuing(rendered, "Save it", [
    {
      toolCallId: "save-1",
      toolName: brunchTools.appSaveNet,
      input: { documentId: netOneId },
      expectedRevision: documentRevisionOf(handle.doc() ?? emptyDefinition),
    },
  ]);
  await awaitingConsent(rendered, "save-1");
  return { rendered, handle };
};

test("a host that can save offers the save card, and the agent's allowed save runs the host's save of the net it names", async () => {
  const outcome = {
    status: "saved",
    decisionTime: "2026-10-24T01:00:00.000Z",
    title: "Net",
    stillDirty: false,
  } as const;
  const save = vi.fn<BrunchHostSave["save"]>(async () => outcome);
  const { rendered } = await renderSaveAwaitingCard(save);
  expect(
    rendered.assistant().interactiveTools?.map(({ toolName }) => toolName),
  ).toContain(brunchTools.appSaveNet);

  await allow(rendered, "save-1");

  await waitFor(() => expect(rendered.postedFor("save-1")).toHaveLength(1));
  expect(save).toHaveBeenCalledExactlyOnceWith(
    netOneId,
    expect.any(AbortSignal),
  );
  const [posted] = rendered.postedFor("save-1");
  expect(posted?.path).toMatch(/\/browser-calls\/save-1$/u);
  expect(posted?.body).toMatchObject({ output: outcome });
  // Its lease was confirmed before the save ran.
  expect(
    rendered.browser.bodies.map(({ path }) => path.replace(/^.*\//u, "")),
  ).toEqual(["lease", "save-1"]);
});

test("a save allowed after a hand edit of the net is refused as stale and never runs", async () => {
  const save = vi.fn<BrunchHostSave["save"]>();
  const { rendered, handle } = await renderSaveAwaitingCard(save);

  await handEdit(handle);
  await allow(rendered, "save-1");

  await waitFor(() => expect(rendered.postedFor("save-1")).toHaveLength(1));
  expect(save).not.toHaveBeenCalled();
  const [posted] = rendered.postedFor("save-1");
  expect(posted?.path).toMatch(/\/browser-calls\/save-1\/fail$/u);
  expect(posted?.body).toMatchObject({ disposition: "stale" });
});

test("a hand edit while an allowed save is pending is not credited to the agent", async () => {
  const saved = {
    status: "saved",
    decisionTime: "2026-10-24T01:00:00.000Z",
    title: "Net",
    stillDirty: true,
  } as const;
  let editDuringSave = async () => {};
  const { rendered, handle } = await renderSaveAwaitingCard(async () => {
    await editDuringSave();
    return saved;
  });
  editDuringSave = () => handEdit(handle);

  await allow(rendered, "save-1");

  await waitFor(() => expect(rendered.postedFor("save-1")).toHaveLength(1));
  expect(handle.doc()?.places).toHaveLength(1);
  const [posted] = rendered.postedFor("save-1");
  expect(posted?.path).toMatch(/\/browser-calls\/save-1$/u);
  expect(posted?.body).toMatchObject({ output: saved });
  // No revision edge or read-back: the edit isn't presented as the save's.
  expect(posted?.body).not.toHaveProperty("metadata");
});

test("a message Flue already admitted under another payload is acknowledged as that submission", async () => {
  const first = renderAssistant();
  await ready(first);
  await act(async () => {
    expect(await first.send("comments", "It is a pump.")).toBe("admitted");
  });
  first.unmount();

  // A later page sends a message under the same id with other text.
  const later = renderAssistant();
  await ready(later);
  await act(async () => {
    expect(await later.send("comments", "It is a valve.")).toBe("admitted");
  });
  expect(server.sends).toHaveLength(2);
  expect(captureException).not.toHaveBeenCalled();
});

test("a host's own tools run beside Brunch's while a document is bound", async () => {
  const hashRead = {
    toolName: brunchTools.hashQueryEntities,
    inputParser: { parse: (value: unknown) => value },
    outputParser: { parse: (value: unknown) => value },
    execute: vi.fn(async () => ({ entities: [] })),
  };
  const rendered = renderAssistant({ hostTools: [hashRead] });
  await ready(rendered);

  expect(rendered.assistant().automaticTools?.at(-1)).toBe(hashRead);
  expect(
    rendered.assistant().automaticTools?.map(({ toolName }) => toolName),
  ).toEqual(
    expect.arrayContaining(["getLatestNetDefinition", "readNetOutline"]),
  );
  await sendIssuing(rendered, "Who supplies it?", [
    {
      toolCallId: "entities",
      toolName: brunchTools.hashQueryEntities,
      input: { entityTypes: ["Supplier"], traversalDepth: 1 },
    },
  ]);
  await waitFor(() => expect(rendered.postedFor("entities")).toHaveLength(1));
  expect(hashRead.execute).toHaveBeenCalledOnce();
  expect(rendered.postedFor("entities")[0]?.body).toMatchObject({
    output: { entities: [] },
  });

  rendered.rerender({ ...rendered.input, ...showing(null) });
  expect(rendered.result.current.assistant).toBeNull();
});

test("a canonical write issued live after an absent first history runs once, and a later record of it runs nothing more", async () => {
  const rendered = renderAssistant();
  await ready(rendered);
  // The first history is the absent one.
  await waitFor(() =>
    expect(rendered.assistant().additionalTab?.activityIdentities).toEqual([]),
  );
  const handle = rendered.input.openDocument!.editor!.handle;

  await sendIssuing(rendered, "Add a queue", [
    {
      toolCallId: "live-place",
      toolName: "addPlace",
      input: placeInput("queue", "Queue"),
    },
  ]);
  await waitFor(() => expect(rendered.postedFor("live-place")).toHaveLength(1));
  expect(handle.doc()?.places).toHaveLength(1);

  // The record shows the call still pending, again: nothing runs twice.
  const messages = server.recordAt(await rendered.conversationUrl())?.messages;
  await rendered.publish({ messages: [...(messages ?? [])], settlements: [] });
  await settle();
  expect(rendered.claimsOf("live-place")).toHaveLength(1);
  expect(rendered.postedFor("live-place")).toHaveLength(1);
  expect(handle.doc()?.places).toHaveLength(1);
});

test("no call runs while the history is still being read", async () => {
  server.holdHistory();
  const rendered = renderAssistant();
  await ready(rendered);
  rendered.issued.set("loading-place", {
    toolName: "addPlace",
    input: placeInput("blocked", "Blocked"),
  });
  await settle();

  expect(rendered.claimsOf("loading-place")).toEqual([]);
  expect(rendered.input.openDocument?.editor?.handle.doc()?.places).toEqual([]);
});

test("a pending write in the history first read, from a submission this page did not send, is not run again after reload", async () => {
  server.holdHistory();
  const rendered = renderAssistant();
  rendered.issued.set("pending-place", {
    toolName: "addPlace",
    input: placeInput("pending", "Pending"),
  });
  await ready(rendered);
  await rendered.publish({
    messages: [
      userTurn("earlier", "submission-earlier", "Add a place"),
      replyWith("earlier-reply", "submission-earlier", [
        pendingCall(
          "pending-place",
          "addPlace",
          placeInput("pending", "Pending"),
        ),
      ]),
    ],
    settlements: [],
  });
  act(() => server.releaseHistory());
  await settle();

  expect(rendered.view().calls["pending-place"]?.status).toBe("held-elsewhere");
  expect(rendered.claimsOf("pending-place")).toEqual([]);
  expect(rendered.browser.bodies).toEqual([]);
  expect(rendered.input.openDocument?.editor?.handle.doc()?.places).toEqual([]);
});

test("keeps one session across a host container for the same document, and opens another for another document", async () => {
  const rendered = renderAssistant();
  await ready(rendered);
  const handle = rendered.input.openDocument!.editor!.handle;
  act(() =>
    handle.change((draft) => {
      draft.places.push({
        id: "first-place",
        name: "First place",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      });
    }),
  );
  // A new host container for another revision of the same document is not a new binding.
  rendered.rerender({
    ...rendered.input,
    openDocument: {
      ...rendered.input.openDocument!,
      editor: { handle, readTitle: () => "Revised title" },
    },
  });
  await settle();
  expect(server.clients).toHaveLength(1);

  rendered.rerender({ ...rendered.input, ...showing(openDocument(netTwoId)) });
  await waitFor(() => expect(server.clients).toHaveLength(2));
  expect(server.clients[0]?.observations.every(({ closed }) => closed)).toBe(
    true,
  );
  await waitFor(() =>
    expect(rendered.assistant().conversationId).toBe(
      brunchEvaluationConversationIdFrom(
        ordinaryConstructionConversationIdFrom(netTwoId),
      ),
    ),
  );
});

test.each(["standard", "thorough"] as const)(
  "an interview length %s goes with each typed send and shows its control only while the budget is on",
  async (savedLevel) => {
    const rendered = renderAssistant({
      interviewBudget: { enabled: false, level: savedLevel, setLevel: vi.fn() },
    });
    await ready(rendered);
    const context = {
      conversationId: "labs-test",
      inputMode: "text" as const,
      messages: [],
      status: "ready" as const,
      stop: vi.fn(async () => {}),
      submitText: vi.fn(),
    };
    const sentContext = (index: number) => {
      const message = server.sends[index]?.message as
        | { body?: string }
        | undefined;
      const parsed = parsePetrinautUserMessageBody(message?.body ?? "");
      return parsed.kind === "contextual"
        ? parsed.submissionContext
        : undefined;
    };

    expect(rendered.assistant().renderComposerStatus?.(context)).toBeFalsy();
    await act(async () => {
      await rendered.send("off", "Hello");
    });
    expect(sentContext(0)?.interviewBudget).toBeUndefined();

    rendered.rerender({
      ...rendered.input,
      interviewBudget: { ...rendered.input.interviewBudget, enabled: true },
    });
    expect(rendered.assistant().renderComposerStatus?.(context)).toBeTruthy();
    await rendered.publish({
      messages: [userTurn("off", "submission-1", "Hello")],
      settlements: [{ submissionId: "submission-1", outcome: "completed" }],
    });
    await act(async () => {
      await rendered.send("on", "Again");
    });
    expect(sentContext(1)).toMatchObject({
      interviewBudget: { level: savedLevel },
    });
  },
);

// --- The Ledger's highlights ---------------------------------------------

// Canonical messages as Flue materializes them: ids of its own, distinct from
// the client message ids, and the submission that delivered each.
const highlightComments = ledgerCommentsMessage([
  { id: "n1", records: ["e1"], text: "It is a pump." },
]);
const highlightCommentTurn = (id: string, submissionId?: string) =>
  ({
    id,
    role: "system",
    purpose: "dispatch",
    display: "visible",
    ...(submissionId === undefined ? {} : { submissionId }),
    signal: { tagName: highlightComments.tagName },
    parts: [{ type: "text", text: highlightComments.body }],
  }) as unknown as RecordMessage;
const highlightFirstTurn: RecordMessage[] = [
  userTurn("user-1", "sub-1", "The reservoir holds a day of supply."),
  replyWith("assistant-1", "sub-1", [
    {
      type: "dynamic-tool",
      toolName: brunchTools.ledgerCommit,
      toolCallId: "ledger-1",
      state: "output-available",
      input: {
        entries: [
          [
            "entity/create",
            {
              name: "Reservoir",
              kind: "resource",
              origin: "stated",
              status: "confirmed",
            },
          ],
        ],
      },
      output: {
        status: "recorded",
        commitId: "ledger-1",
        revision: 1,
        ids: ["e1"],
      },
    },
  ]),
];

/**
 * The assistant over a conversation whose history the test publishes, with
 * Flue answering its next send as `failure` says: held until released,
 * refused once released, or admitted with its answer lost.
 */
const renderLedgerHighlights = async (
  history: "read" | "absent" | "unread",
) => {
  if (history === "unread" || history === "read") server.holdHistory();
  const rendered = renderAssistant();
  await ready(rendered);
  // Every turn shown has finished: a running one would refuse the next send.
  const show = (messages: readonly RecordMessage[]) =>
    rendered.publish({
      messages: [...messages],
      settlements: [
        ...new Set(messages.flatMap(({ submissionId }) => submissionId ?? [])),
      ].map((submissionId) => ({
        submissionId,
        outcome: "completed" as const,
      })),
    });
  if (history === "read") {
    await show(highlightFirstTurn);
    act(() => server.releaseHistory());
    await waitFor(() =>
      expect(rendered.ledgerTab().history.messages).toHaveLength(2),
    );
  }

  /** Sends a message and returns once Flue has been asked to admit it, with its answer held. */
  const submit = async (messageId: string, text: string) => {
    const before = server.sends.length;
    const released = Promise.withResolvers<void>();
    let answer: "admit" | "refuse" | "lose" = "admit";
    server.failNextSend({
      kind: "hold",
      released: released.promise.then(() => {
        if (answer === "refuse") throw new FlueApiError(403, "Refused");
        // Admitted, and its answer lost on the way back.
        return answer === "lose" ? "lose-response" : undefined;
      }),
    });
    let outcome: Promise<string> = Promise.resolve("");
    act(() => {
      outcome = rendered.send(messageId, text);
    });
    await waitFor(() => expect(server.sends).toHaveLength(before + 1));
    const release = (kind: typeof answer, expected: string) =>
      act(async () => {
        answer = kind;
        // The session sends a message whose answer was lost once more; that
        // answer is lost too, leaving the message unconfirmed.
        if (kind === "lose") server.failNextSend({ kind: "lose-response" });
        released.resolve();
        expect(await outcome).toBe(expected);
      });
    return {
      admit: () => release("admit", "admitted"),
      refuse: () => release("refuse", "not-admitted"),
      lose: () => release("lose", "unconfirmed"),
    };
  };
  return { ...rendered, show, submit };
};

test("a submission clears the Ledger's highlights before admission, until a new canonical turn opens", async () => {
  const page = await renderLedgerHighlights("read");
  /** The highlights clear while Flue holds the admission, and stay cleared once it refuses. */
  const submitRefused = async (id: string, text: string) => {
    const delivery = await page.submit(id, text);
    expect(page.highlighted()).toBe(false);
    await delivery.refuse();
    expect(page.highlighted()).toBe(false);
  };
  expect(page.highlighted()).toBe(true);

  await submitRefused("draft-2", "A pump fills it.");
  // A refresh to the same history still has no new turn.
  await page.show([...highlightFirstTurn]);
  expect(page.highlighted()).toBe(false);

  // A comment turn opens canonically, wherever it was sent from.
  const commented = [...highlightFirstTurn, highlightCommentTurn("comments-2")];
  await page.show(commented);
  expect(page.highlighted()).toBe(true);

  await submitRefused("draft-3", "And a valve.");
  await page.show([
    ...commented,
    userTurn("user-3", undefined, "And a valve."),
  ]);
  expect(page.highlighted()).toBe(true);

  // A replaced conversation does not inherit the dismissal.
  await submitRefused("draft-4", "Start over.");
  act(() => page.assistant().onClearMessages?.());
  await waitFor(() => expect(page.highlighted()).toBe(true));
});

test("delivering the same message again keeps the marks of the turn it opened, while a fresh message clears them", async () => {
  const page = await renderLedgerHighlights("read");
  const delivery = await page.submit("comments-2", highlightComments.body);
  expect(page.highlighted()).toBe(false);
  // Flue admits the comments and the turn they open is observed, but the
  // acknowledgement is lost; the canonical turn has an id of Flue's own and
  // names the submission Flue admitted (this server's first).
  const commented = [
    ...highlightFirstTurn,
    highlightCommentTurn("entry_direct_comments", "submission-1"),
  ];
  await page.show(commented);
  expect(page.highlighted()).toBe(true);
  await delivery.lose();
  expect(page.highlighted()).toBe(true);

  // Retry delivers the same message, which Flue answers with its receipt.
  const retried = await page.submit("comments-2", highlightComments.body);
  expect(page.highlighted()).toBe(true);
  await retried.admit();
  // The automatic repeat and the retry both went out as the first delivery.
  expect(server.sends).toHaveLength(3);
  expect(
    new Set(server.sends.map(({ idempotencyKey }) => idempotencyKey)).size,
  ).toBe(1);
  await page.show([...commented]);
  expect(page.highlighted()).toBe(true);

  // Retry answer sends a fresh message, which is the user's next turn.
  const answer = await page.submit("retry-answer", "It is a pump.");
  expect(page.highlighted()).toBe(false);
  // Answered, so the session's leave does not hold up the next test's.
  await answer.refuse();
});

test("a turn observed in the same render as a submission is newer than the turn it moves past", async () => {
  const page = await renderLedgerHighlights("read");
  const url = await page.conversationUrl();
  const conversationId = page.assistant().conversationId ?? "";
  const external = [
    ...highlightFirstTurn,
    userTurn("entry_direct_other", "sub-other", "And a valve."),
  ];
  const held = server.holdNextSend();
  await act(async () => {
    void page.send("draft-2", "A pump fills it.");
    await vi.waitFor(() => expect(server.sends).toHaveLength(1));
    // Another tab's turn arrives before React renders the submission.
    server.publish(url, {
      conversationId,
      messages: external,
      settlements: [],
    } as unknown as FlueConversationState);
  });
  expect(page.ledgerTab().history.messages).toHaveLength(3);
  expect(page.highlighted()).toBe(true);
  held.release();
  await settle();
});

test("a message refused before the history is read leaves the turn the history shows unmarked, but not a later one", async () => {
  const page = await renderLedgerHighlights("unread");
  const delivery = await page.submit("draft-2", "A pump fills it.");
  await delivery.refuse();

  await page.show(highlightFirstTurn);
  expect(page.ledgerTab().history.messages).toHaveLength(2);
  expect(page.highlighted()).toBe(false);
  await page.show([...highlightFirstTurn]);
  expect(page.highlighted()).toBe(false);

  // A turn opened afterwards, from any tab, marks its changes.
  await page.show([
    ...highlightFirstTurn,
    userTurn("entry_direct_other", "sub-other", "And a valve."),
  ]);
  expect(page.highlighted()).toBe(true);

  // Accepted limit: nothing orders a refused message against the history, so
  // another tab's turn admitted while the history was still being read is
  // taken for the turn moved past, and stays unmarked until the next turn.
  cleanup();
  server.reset();
  const concurrent = await renderLedgerHighlights("unread");
  const refused = await concurrent.submit("draft-2", "A pump fills it.");
  await refused.refuse();
  const other = [
    ...highlightFirstTurn,
    userTurn("entry_direct_other", "sub-other", "And a valve."),
  ];
  await concurrent.show(other);
  expect(concurrent.highlighted()).toBe(false);
  await concurrent.show([
    ...other,
    userTurn("entry_direct_next", "sub-next", "And a tap."),
  ]);
  expect(concurrent.highlighted()).toBe(true);
});

test("a message admitted before the history is read, whose acknowledgement is lost, marks its turn once a retry returns Flue's receipt", async () => {
  const page = await renderLedgerHighlights("unread");
  const delivery = await page.submit("comments-2", highlightComments.body);
  await delivery.lose();
  // Accepted limit: without a receipt the turn reads as the one moved past.
  await page.show([
    ...highlightFirstTurn,
    highlightCommentTurn("entry_direct_comments", "submission-1"),
  ]);
  expect(page.highlighted()).toBe(false);

  const retried = await page.submit("comments-2", highlightComments.body);
  expect(page.highlighted()).toBe(false);
  await retried.admit();
  expect(page.highlighted()).toBe(true);
});

test.each(["before", "after"] as const)(
  "a fresh message sent while the history is read moves past the turn an earlier one opened, with that one's receipt %s it",
  async (receipt) => {
    const page = await renderLedgerHighlights("unread");
    const first = await page.submit("draft-a", "A pump fills it.");
    if (receipt === "before") await first.admit();
    // The earlier message is still on its way or not yet shown running, so
    // the session refuses the fresh one without sending it.
    await act(async () => {
      expect(await page.send("draft-b", "And a valve.")).toBe("not-admitted");
    });
    expect(server.sends).toHaveLength(1);
    if (receipt === "after") await first.admit();
    await page.show([
      ...highlightFirstTurn,
      userTurn("entry_direct_a", "submission-1", "A pump fills it."),
    ]);
    expect(page.highlighted()).toBe(false);
  },
);

test("a receipt restores the marks only of the turn it opened, not of a turn its settlement follows", async () => {
  const page = await renderLedgerHighlights("unread");
  const delivery = await page.submit("draft-2", "A pump fills it.");
  await delivery.admit();
  await page.show([
    ...highlightFirstTurn,
    {
      id: "entry_submission_interrupted_submission-1",
      role: "system",
      purpose: "advisory",
      submissionId: "submission-1",
      settlement: { outcome: "failed" },
      parts: [{ type: "text", text: "The submission failed." }],
    } as unknown as RecordMessage,
  ]);
  expect(page.highlighted()).toBe(false);
});

describe("a message Flue admits before the history is read marks the turn it opens", () => {
  const ownTurn = [
    ...highlightFirstTurn,
    userTurn("entry_direct_two", "submission-1", "A pump fills it."),
  ];

  test("the history read before the admission, the turn following live", async () => {
    const page = await renderLedgerHighlights("unread");
    const delivery = await page.submit("draft-2", "A pump fills it.");
    await page.show(highlightFirstTurn);
    expect(page.highlighted()).toBe(false);
    await delivery.admit();
    await page.show(ownTurn);
    expect(page.highlighted()).toBe(true);
  });

  test("the history already showing the turn when it is first read", async () => {
    const page = await renderLedgerHighlights("unread");
    const delivery = await page.submit("draft-2", "A pump fills it.");
    await delivery.admit();
    await page.show(ownTurn);
    expect(page.ledgerTab().history.messages).toHaveLength(3);
    expect(page.highlighted()).toBe(true);
  });

  test("the history showing the turn before Flue's acknowledgement arrives", async () => {
    const page = await renderLedgerHighlights("unread");
    const delivery = await page.submit("draft-2", "A pump fills it.");
    await page.show(ownTurn);
    await delivery.admit();
    expect(page.highlighted()).toBe(true);
  });
});

test("a conversation Flue does not have yet is a known, empty history", async () => {
  const page = await renderLedgerHighlights("absent");
  const url = await page.conversationUrl();
  const delivery = await page.submit("draft-1", "The reservoir holds a day.");
  await delivery.refuse();
  // The first turn, from another tab, is new to this one.
  await page.show(highlightFirstTurn);
  act(() => server.refresh(url));
  await waitFor(() => expect(page.highlighted()).toBe(true));
});

// --- The conversation pointer -------------------------------------------

const pointerFor = (conversationId: string | null | undefined) => ({
  conversationId,
  start: vi.fn<(conversationId: string) => void>(),
  replace: vi.fn<(conversationId: string) => void>(),
});

test("a host that stores the conversation decides which one binds, hears of each message sent in it, and Clear hands it the new one", async () => {
  const pointer = pointerFor(undefined);
  const firstId = ordinaryConstructionConversationIdFrom(netOneId);
  const rendered = renderAssistant({ conversationPointer: pointer });
  const pointAt = (conversationId: string | null) =>
    rendered.rerender({
      ...rendered.input,
      conversationPointer: { ...pointer, conversationId },
    });

  // Nothing binds while the host still reads which conversation applies.
  await settle();
  expect(rendered.result.current.assistant).toBeNull();
  expect(server.clients).toHaveLength(0);

  // None stored: the document's first conversation.
  pointAt(null);
  await waitFor(() =>
    expect(rendered.assistant().conversationId).toBe(
      brunchEvaluationConversationIdFrom(firstId),
    ),
  );

  pointAt("stored-conversation");
  await waitFor(() =>
    expect(rendered.assistant().conversationId).toBe(
      brunchEvaluationConversationIdFrom("stored-conversation"),
    ),
  );

  // A message sent tells the host which conversation it started or continued.
  await act(async () => {
    expect(await rendered.send("message", "Hello Brunch")).toBe("admitted");
  });
  expect(pointer.start.mock.calls).toEqual([["stored-conversation"]]);

  act(() => rendered.assistant().onClearMessages?.());
  expect(pointer.replace).toHaveBeenCalledTimes(1);
  const clearedId = pointer.replace.mock.calls[0]?.[0] ?? "";
  expect(clearedId.startsWith(`${firstId}:`)).toBe(true);
  // The new conversation binds at once, before the host has stored it.
  await waitFor(() =>
    expect(rendered.assistant().conversationId).toBe(
      brunchEvaluationConversationIdFrom(clearedId),
    ),
  );
  // The host's store is the only one written.
  expect(window.localStorage.length).toBe(0);
});

test("a host that passes no pointer binds the conversation in this browser's storage, and Clear stores the new one there", async () => {
  const firstId = ordinaryConstructionConversationIdFrom(netOneId);
  const first = renderAssistant();
  await waitFor(() =>
    expect(first.assistant().conversationId).toBe(
      brunchEvaluationConversationIdFrom(firstId),
    ),
  );

  act(() => first.assistant().onClearMessages?.());
  const clearedId = browserConversationPointer(netOneId).conversationId ?? "";
  expect(clearedId.startsWith(`${firstId}:`)).toBe(true);
  await waitFor(() =>
    expect(first.assistant().conversationId).toBe(
      brunchEvaluationConversationIdFrom(clearedId),
    ),
  );
  first.unmount();

  // A later page load binds the conversation Clear stored.
  const reloaded = renderAssistant();
  await waitFor(() =>
    expect(reloaded.assistant().conversationId).toBe(
      brunchEvaluationConversationIdFrom(clearedId),
    ),
  );
});

// A send still on its way when the binding moves on: another open document
// is covered by brunch-provider.test.tsx "a send admitted after its document
// was left starts no pointer of the next document", and the pointer catching
// up with the same conversation by its describe "a pointer that catches up
// with the session's conversation".
test("a send on its way when Clear replaces the conversation tells the pointer of the conversation it went to, once", async () => {
  const pointer = pointerFor("net-1-conversation");
  const rendered = renderAssistant({ conversationPointer: pointer });
  await ready(rendered);

  const held = server.holdNextSend();
  let outcome: Promise<string> = Promise.resolve("");
  act(() => {
    outcome = rendered.send("message", "Hello Brunch");
  });
  await waitFor(() => expect(server.sends).toHaveLength(1));

  act(() => rendered.assistant().onClearMessages?.());
  const [[clearedId] = []] = pointer.replace.mock.calls;
  await waitFor(() =>
    expect(rendered.assistant().conversationId).toBe(
      brunchEvaluationConversationIdFrom(clearedId ?? ""),
    ),
  );
  await act(async () => {
    held.release();
    await outcome;
  });
  await settle();

  expect(pointer.start.mock.calls).toEqual([["net-1-conversation"]]);
  expect(pointer.replace).toHaveBeenCalledOnce();
});

// --- History the observation can no longer keep current -----------------

test.each([
  ["connecting", "reconnecting"],
  ["error", "failed"],
] as const)(
  "history kept while the observation is %s is shown out of date (%s), and current again once it is live",
  async (phase, outOfDate) => {
    server.holdHistory();
    const rendered = renderAssistant();
    await ready(rendered);
    const url = await rendered.conversationUrl();
    expect(rendered.view().outOfDate).toBe(false);
    await rendered.publish({
      messages: [userTurn("user-1", "sub-1", "Hello")],
      settlements: [{ submissionId: "sub-1", outcome: "completed" }],
    } as unknown as Omit<FlueConversationState, "conversationId">);
    act(() => server.releaseHistory());
    await waitFor(() => expect(rendered.view().messages).toHaveLength(1));
    expect(rendered.view().outOfDate).toBe(false);

    act(() => server.trouble(url, { phase, error: new Error("Cut off") }));
    await waitFor(() => expect(rendered.view().outOfDate).toBe(outOfDate));
    expect(rendered.view().messages).toHaveLength(1);

    act(() => server.trouble(url, undefined));
    if (phase === "error") {
      await settle();
      expect(rendered.view().outOfDate).toBe("failed");
      act(() => rendered.assistant().session.source.actions.reconnect());
    }
    await waitFor(() => expect(rendered.view().outOfDate).toBe(false));
    expect(server.clients.at(-1)?.refreshes).toBe(phase === "error" ? 1 : 0);
  },
);
