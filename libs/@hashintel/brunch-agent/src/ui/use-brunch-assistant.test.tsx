/** @vitest-environment jsdom */
import { FlueApiError } from "@flue/sdk";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createUIMessageStreamResponse } from "ai";
import { Children, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  brunchTools,
  hashPetrinautTools,
  ledgerCommentsMessage,
} from "@hashintel/brunch-agent";
import {
  createExperimentToolName,
  createJsonDocHandle,
  createPetrinaut,
  toPetrinautId,
  type PetrinautDocHandle,
} from "@hashintel/petrinaut-core";
import { ErrorTrackerContext } from "@hashintel/petrinaut/react";

import {
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
} from "../client/conversation/brunch-conversation-id";
import {
  brunchPetrinautClientToolNames,
  canonicalPetrinautClientToolNames,
} from "../client/tools/brunch-client-tools";
import { OpenAIRealtimeSession } from "../client/voice/realtime/openai-realtime-session";
import { createTestEditorApi } from "./chat/testing/create-test-editor-api";
import { browserConversationPointer } from "./conversation/browser-conversation-pointer";
import { InterviewBudgetControl } from "./interview-budget/interview-budget-control";
import { documentRevisionOf } from "./tools/shared/document-revision";
import { useBrunchAssistant } from "./use-brunch-assistant";

import type { createBrunchFlueAdapter } from "../client/brunch-flue-adapter";
import type {
  BrunchPanelConversationTracker,
  createBrunchPanelTransport,
} from "../client/brunch-panel-transport";
import type { PetrinautAiAssistant } from "./chat/petrinaut";
import type {
  BrunchHostSave,
  BrunchMutationApprovalCoordinator,
} from "./tools/brunch-mutation-approval";
import type { BrunchOpenDocument } from "./use-brunch-assistant";
import type {
  AgentConversationObservationSnapshot,
  AgentSendResult,
} from "@flue/sdk";

const netOneId = toPetrinautId("net-1");
const netTwoId = toPetrinautId("net-2");
const flueClientMock = vi.hoisted(() => ({
  current: null as unknown,
  created: 0,
}));
const brunchFlueAdapterTools = vi.hoisted(() => ({
  current: undefined as
    | Parameters<typeof createBrunchFlueAdapter>[0]
    | undefined,
}));
const brunchPanelTransportOptions = vi.hoisted(() => ({
  current: undefined as Parameters<typeof createBrunchPanelTransport>[2],
}));
const brunchPanelTransportSessions = vi.hoisted(
  () =>
    [] as {
      readonly client: unknown;
      readonly tracker: BrunchPanelConversationTracker;
    }[],
);
const mutationApprovalCoordinators = vi.hoisted(
  () => [] as { close: () => void }[],
);

vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: () => {
    flueClientMock.created += 1;
    return flueClientMock.current;
  },
}));
vi.mock("./tools/brunch-mutation-approval", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./tools/brunch-mutation-approval")>();
  return {
    ...actual,
    createBrunchMutationApprovalCoordinator: () => {
      const coordinator = actual.createBrunchMutationApprovalCoordinator();
      vi.spyOn(coordinator, "close");
      mutationApprovalCoordinators.push(coordinator);
      return coordinator;
    },
  };
});
vi.mock("../client/brunch-flue-adapter", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../client/brunch-flue-adapter")>();
  return {
    ...actual,
    createBrunchFlueAdapter: (
      ...args: Parameters<typeof actual.createBrunchFlueAdapter>
    ) => {
      brunchFlueAdapterTools.current = args[0];
      return actual.createBrunchFlueAdapter(...args);
    },
  };
});
vi.mock("../client/brunch-panel-transport", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../client/brunch-panel-transport")>();
  return {
    ...actual,
    createBrunchPanelTransport: (
      ...args: Parameters<typeof actual.createBrunchPanelTransport>
    ) => {
      brunchPanelTransportOptions.current = args[2];
      brunchPanelTransportSessions.push({ client: args[0], tracker: args[1] });
      return actual.createBrunchPanelTransport(...args);
    },
  };
});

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
const captureException = vi.fn();
const ErrorTracker = ({ children }: { children: ReactNode }) => (
  <ErrorTrackerContext value={{ captureException }}>
    {children}
  </ErrorTrackerContext>
);
const renderAssistant = (
  overrides: Partial<Parameters<typeof useBrunchAssistant>[0]> = {},
) => {
  const input: Parameters<typeof useBrunchAssistant>[0] = {
    actorKey: "test-owner",
    chatEndpoint: "/agents/petrinaut",
    selected: true,
    openDocument: openDocument(),
    voice: { enabled: false, realtime: false },
    interviewBudget: { enabled: false, level: "off", setLevel: vi.fn() },
    words: { enabled: false },
    ...overrides,
  };
  const rendered = renderHook((props) => useBrunchAssistant(props), {
    initialProps: input,
    wrapper: ErrorTracker,
  });
  return {
    ...rendered,
    input,
    assistant: () => {
      const assistant = rendered.result.current.assistant;
      if (assistant === null)
        throw new Error("Brunch's assistant is not ready");
      return assistant;
    },
  };
};

test("empty-net suggestions are absent unless the host supplies them", () => {
  const { assistant } = renderAssistant();
  expect(assistant().starterChips).toBeUndefined();
});

test("passes host-owned starters to the panel configuration", () => {
  const starterChips = [{ id: "demo", label: "Demo", prompt: "Build a demo" }];
  const { assistant } = renderAssistant({ starterChips });
  expect(assistant().starterChips).toBe(starterChips);
});

const executeAutomaticTool = (
  assistant: PetrinautAiAssistant,
  toolName: string,
  toolCallId: string,
  input: unknown,
) => {
  const handle = assistant.documentHandle;
  const tool = assistant.automaticTools?.find(
    (candidate) => candidate.toolName === toolName,
  );
  if (handle === undefined || tool === undefined)
    throw new Error("Missing bound automatic tool");
  const api = createTestEditorApi(createPetrinaut({ document: handle }));
  const { edit } = api.document;
  // Preserve the original tests' accepted no-op edits: the runner must report no document change.
  const acceptedNoOp = () => ({ applied: true as const, value: undefined });
  return tool.execute({
    handle,
    input,
    toolCallId,
    edit: {
      ...edit,
      addPlace: acceptedNoOp,
      addTransition: acceptedNoOp,
      addArc: acceptedNoOp,
    },
    document: api.document,
    experiments: api.experiments,
    readDiagnosticsContext: async () => "",
    signal: new AbortController().signal,
  });
};
const placeInput = {
  id: "queue",
  name: "Queue",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  targetComponentId: null,
};

beforeEach(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => entries.delete(key),
    setItem: (key: string, value: string) => entries.set(key, value),
  } satisfies Storage);
  flueClientMock.current = {
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => ({ phase: "absent" }),
      refresh: vi.fn(),
      subscribe: () => () => {},
    }),
  };
  flueClientMock.created = 0;
  brunchPanelTransportSessions.length = 0;
  mutationApprovalCoordinators.length = 0;
  brunchPanelTransportOptions.current = undefined;
  brunchFlueAdapterTools.current = undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => Response.json({ available: false })),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("registers no brunch_ask tool in the document-bound Brunch assistant", async () => {
  flueClientMock.current = {
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => ({ phase: "absent" }),
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ available: false }),
    ),
  );

  const rendered = renderAssistant();
  const currentAssistant = rendered.assistant;
  await waitFor(() => expect(currentAssistant()).not.toBeNull());
  const aiAssistant = currentAssistant() as PetrinautAiAssistant;

  expect(aiAssistant.requestStop).toBeTypeOf("function");
  expect(aiAssistant.executeMutation).toBeUndefined();
  expect(aiAssistant.interactiveTools?.map(({ toolName }) => toolName)).toEqual(
    expect.arrayContaining([
      brunchTools.draftPetrinautExperiment,
      "removePlace",
    ]),
  );
  expect(aiAssistant.resolveToolPresentation).toBeTypeOf("function");
  expect(aiAssistant.workingLabel).toBe("Working…");
  expect(
    aiAssistant.resolveToolPresentation?.({
      toolName: "layout_petrinaut_net",
      state: "success",
      input: {},
      output: {},
      error: undefined,
    }),
  ).toBeUndefined();
  expect(
    aiAssistant.interactiveTools?.some(
      ({ toolName }) => toolName === "brunch_ask",
    ),
  ).toBe(false);
  expect(aiAssistant.automaticTools?.map(({ toolName }) => toolName)).toEqual([
    "getLatestNetDefinition",
    "readNetOutline",
    "readNetStructure",
    "getNetCompilationErrors",
    "addPlace",
    "addTransition",
    "addArc",
  ]);

  const mutationApprovalCoordinator = mutationApprovalCoordinators.at(-1);
  expect(mutationApprovalCoordinator).toBeDefined();
  rendered.unmount();
  expect(mutationApprovalCoordinator?.close).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
});

test("waits for a durable offset before baselining present Ledger history", async () => {
  flueClientMock.current = {
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => ({
        conversation: {
          conversationId: "present-without-offset",
          settlements: [],
          messages: [],
        },
        offset: undefined,
        phase: "live",
        error: undefined,
      }),
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ available: false }),
    ),
  );

  const rendered = renderAssistant();
  const currentAssistant = rendered.assistant;
  await waitFor(() => expect(currentAssistant()).not.toBeNull());

  expect(
    (currentAssistant() as PetrinautAiAssistant).additionalTab
      ?.activityIdentities,
  ).toBeUndefined();

  rendered.unmount();
  vi.unstubAllGlobals();
});

test("keeps durable Flue Stop distinct from local playback cancellation", async () => {
  let snapshot: AgentConversationObservationSnapshot = {
    conversation: {
      conversationId: "conversation-stop",
      settlements: [],
      messages: [],
    },
    offset: "offset-before-stop",
    phase: "live" as const,
    error: undefined,
  };
  const listeners = new Set<() => void>();
  const localPlaybackCancellation = vi.spyOn(
    OpenAIRealtimeSession.prototype,
    "cancelOutput",
  );
  const abort = vi.fn(async () => {
    snapshot = {
      conversation: {
        conversationId: "conversation-stop",
        settlements: [
          { submissionId: "submission-stop", outcome: "aborted" as const },
        ],
        messages: [],
      },
      offset: "offset-after-stop",
      phase: "live" as const,
      error: undefined,
    };
    for (const listener of listeners) listener();
    return { aborted: true };
  });
  flueClientMock.current = {
    abort,
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => snapshot,
      refresh: vi.fn(),
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ available: false }),
    ),
  );

  const rendered = renderAssistant();
  const currentAssistant = rendered.assistant;
  await waitFor(() =>
    expect((currentAssistant() as PetrinautAiAssistant).requestStop).toBeTypeOf(
      "function",
    ),
  );
  const aiAssistant = currentAssistant() as PetrinautAiAssistant;

  await expect(aiAssistant.requestStop?.()).resolves.toBe("stop-requested");
  expect(abort).toHaveBeenCalledOnce();
  expect(localPlaybackCancellation).not.toHaveBeenCalled();
  expect(
    (currentAssistant() as PetrinautAiAssistant).renderComposerControl,
  ).toBeTypeOf("function");

  rendered.unmount();
  localPlaybackCancellation.mockRestore();
  vi.unstubAllGlobals();
});

test("a destructive edit waiting for approval settles when the conversation is replaced", async () => {
  flueClientMock.current = {
    url: "http://brunch.local/agents/petrinaut/instance",
    history: async () => ({
      conversation: { settlements: [], messages: [] },
      offset: "0",
    }),
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => ({ phase: "absent" }),
      refresh: vi.fn(),
      subscribe: () => () => {},
    }),
  };
  const posted: unknown[] = [];
  const claimed = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      const target = new URL(url instanceof Request ? url.url : url);
      if (!target.pathname.includes("/browser-calls/remove-1"))
        return new Response(null, { status: 404 });
      if (init?.method === "POST") {
        posted.push(
          typeof init.body === "string" ? JSON.parse(init.body) : init.body,
        );
        return new Response(null, { status: 200 });
      }
      claimed();
      return Response.json({
        capability: "capability",
        binding: target.searchParams.get("binding"),
        toolName: "removePlace",
        input: { placeId: toPetrinautId("queue") },
      });
    }),
  );
  try {
    const rendered = renderAssistant();
    const currentAssistant = rendered.assistant;
    await waitFor(() =>
      expect(currentAssistant().inBandBrowserTools).toBeDefined(),
    );
    const assistant = currentAssistant() as PetrinautAiAssistant;
    const initialTools = assistant.interactiveTools;
    const execute = vi.fn(async () => ({ applied: true }));
    const run = assistant.inBandBrowserTools?.run(
      {
        toolCallId: "remove-1",
        toolName: "removePlace",
        input: { placeId: toPetrinautId("queue") },
        signal: new AbortController().signal,
      },
      execute,
    );
    const interactiveTools = () => currentAssistant().interactiveTools;
    await waitFor(() => expect(claimed).toHaveBeenCalled());
    await waitFor(() => expect(interactiveTools()).not.toBe(initialTools));
    const waitingTools = interactiveTools();
    act(() => assistant.onClearMessages?.());

    await run;
    expect(interactiveTools()).not.toBe(waitingTools);
    expect(execute).not.toHaveBeenCalled();
    expect(posted).toEqual([
      expect.objectContaining({
        output: {
          applied: false,
          reason: "The destructive edit was stopped before approval.",
        },
      }),
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

/** The bound browser's side of one agent save: its claim, and what it posts back. */
const stubSaveCall = (expectedRevision: string) => {
  const posted: { readonly path: string; readonly body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      const target = new URL(url instanceof Request ? url.url : url);
      if (!target.pathname.includes("/browser-calls/save-1"))
        return new Response(null, { status: 404 });
      if (init?.method === "POST") {
        posted.push({
          path: target.pathname,
          body:
            typeof init.body === "string" ? JSON.parse(init.body) : init.body,
        });
        return new Response(null, { status: 200 });
      }
      return Response.json({
        capability: "capability",
        binding: target.searchParams.get("binding"),
        toolName: brunchTools.appSaveNet,
        input: { documentId: netOneId },
        expectedRevision,
      });
    }),
  );
  return posted;
};

const handEdit = (handle: PetrinautDocHandle) =>
  act(() =>
    handle.change((draft) => {
      draft.places.push({
        id: "hand-place",
        name: "Hand place",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      });
    }),
  );

/** A bound assistant whose host can save, waiting on an issued save's card. */
const renderSaveAwaitingCard = async (
  expectedRevisionOf: (handle: PetrinautDocHandle) => string,
  execute: (issuedInput: unknown) => Promise<unknown>,
) => {
  flueClientMock.current = {
    url: "http://brunch.local/agents/hash/instance",
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => ({
        conversation: {
          conversationId: "save-conversation",
          settlements: [],
          messages: [],
        },
        offset: "save-offset",
        phase: "live",
        error: undefined,
      }),
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  };
  const document = openDocument();
  const handle = document.editor?.handle;
  if (handle === undefined) throw new Error("Missing document handle");
  const posted = stubSaveCall(expectedRevisionOf(handle));
  const rendered = renderAssistant({
    openDocument: document,
    hostSave: {
      read: () => ({
        title: "Net",
        lastSavedTime: null,
        refusal: null,
      }),
      save: vi.fn<BrunchHostSave["save"]>(),
    },
  });
  await waitFor(() =>
    expect(rendered.assistant().inBandBrowserTools).toBeDefined(),
  );
  // The history baseline is in, so an allowed call may start.
  await waitFor(() =>
    expect(() =>
      executeAutomaticTool(
        rendered.assistant(),
        "getLatestNetDefinition",
        "history-probe",
        {},
      ),
    ).not.toThrow(),
  );
  const run = rendered.assistant().inBandBrowserTools?.run(
    {
      toolCallId: "save-1",
      toolName: brunchTools.appSaveNet,
      input: { documentId: netOneId },
      signal: new AbortController().signal,
    },
    execute,
  );
  const coordinator = () =>
    mutationApprovalCoordinators.at(-1) as BrunchMutationApprovalCoordinator;
  await waitFor(() => expect(coordinator().hasPending("save-1")).toBe(true));
  return { handle, posted, run, coordinator };
};

test("a save allowed after a hand edit of the net is refused as stale and never runs", async () => {
  try {
    const execute = vi.fn(async () => ({ saved: true }));
    const { handle, posted, run, coordinator } = await renderSaveAwaitingCard(
      (current) => documentRevisionOf(current.doc() ?? emptyDefinition),
      execute,
    );
    handEdit(handle);
    coordinator().resolve("save-1", "allow");

    await expect(run).rejects.toThrow(
      "The document changed by other means after the agent's last view of the net; the call was not started.",
    );
    expect(execute).not.toHaveBeenCalled();
    expect(posted.map(({ path }) => path)).toEqual([
      expect.stringMatching(/\/browser-calls\/save-1\/fail$/u),
    ]);
    expect(posted[0]?.body).toMatchObject({ disposition: "stale" });
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a hand edit while an allowed save is pending is not credited to the agent", async () => {
  try {
    const saved = {
      saved: true,
      decisionTime: "2026-10-24T01:00:00.000Z",
      title: "Net",
      stillDirty: true,
    };
    let editDuringSave = () => {};
    const { handle, posted, run, coordinator } = await renderSaveAwaitingCard(
      (current) => documentRevisionOf(current.doc() ?? emptyDefinition),
      async () => {
        editDuringSave();
        return saved;
      },
    );
    editDuringSave = () => handEdit(handle);
    coordinator().resolve("save-1", "allow");

    await run;
    expect(handle.doc()?.places).toHaveLength(1);
    expect(posted.map(({ path }) => path)).toEqual([
      expect.stringMatching(/\/browser-calls\/save-1$/u),
    ]);
    expect(posted[0]?.body).toMatchObject({ output: saved });
    // No revision edge or read-back: the edit isn't presented as the save's.
    expect(posted[0]?.body).not.toHaveProperty("metadata");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("mounts document-bound Brunch with canonical overrides and the complete static catalogue", async () => {
  flueClientMock.current = {
    history: async () => ({
      conversation: {
        conversationId: ordinaryConstructionConversationIdFrom(netOneId),
        settlements: [],
        messages: [],
      },
      offset: "offset-0",
    }),
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => ({ phase: "absent" }),
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  };

  const rendered = renderAssistant();
  const currentAssistant = rendered.assistant;
  await waitFor(() => expect(currentAssistant()).toBeDefined());
  const aiAssistant = currentAssistant() as PetrinautAiAssistant;
  const transportOptions = brunchPanelTransportOptions.current as {
    readonly initialData?: { readonly binding?: unknown };
  };
  const adapterTools = brunchFlueAdapterTools.current as {
    readonly clientToolNames?: ReadonlySet<string>;
    readonly dynamicClientToolNames?: ReadonlySet<string>;
  };

  const conversationId = brunchEvaluationConversationIdFrom(
    ordinaryConstructionConversationIdFrom(netOneId),
  );
  expect(aiAssistant.conversationId).toBe(conversationId);
  expect(aiAssistant.executeMutation).toBeUndefined();
  expect(aiAssistant.documentHandle).toBe(
    rendered.input.openDocument?.editor?.handle,
  );
  expect(aiAssistant.automaticTools?.map(({ toolName }) => toolName)).toEqual([
    "getLatestNetDefinition",
    "readNetOutline",
    "readNetStructure",
    "getNetCompilationErrors",
    "addPlace",
    "addTransition",
    "addArc",
  ]);
  expect(aiAssistant.primaryLabel).toBe("Chat");
  expect(aiAssistant.additionalTab?.label).toBe("Ledger");
  expect(
    aiAssistant.resolveToolPresentation?.({
      toolName: "layout_petrinaut_net",
      state: "pending",
      input: {},
      output: undefined,
      error: undefined,
    }),
  ).toBeUndefined();
  expect(transportOptions.initialData?.binding).toEqual({
    conversationId,
    documentId: netOneId,
    incarnationId: netOneId,
  });
  expect([...(adapterTools.clientToolNames ?? [])].toSorted()).toEqual(
    [...brunchPetrinautClientToolNames].toSorted(),
  );
  expect(aiAssistant.interactiveTools?.map(({ toolName }) => toolName)).toEqual(
    expect.arrayContaining([
      brunchTools.draftPetrinautExperiment,
      "removePlace",
    ]),
  );
  // Every configured Brunch browser tool, the draft included, settles in band.
  expect(aiAssistant.inBandBrowserTools?.has(createExperimentToolName)).toBe(
    true,
  );
  expect(
    aiAssistant.inBandBrowserTools?.has(brunchTools.draftPetrinautExperiment),
  ).toBe(false);
  // I captures the experiment source at the browser lane barrier, not while projecting transport input.
  expect([...(adapterTools.dynamicClientToolNames ?? [])].toSorted()).toEqual(
    [
      ...canonicalPetrinautClientToolNames,
      "readNetOutline",
      "readNetStructure",
      brunchTools.draftPetrinautExperiment,
      brunchTools.hashQueryEntities,
      brunchTools.hashQueryEntityTypes,
      brunchTools.hashQueryWebs,
      brunchTools.appSaveNet,
      ...Object.keys(hashPetrinautTools),
    ].toSorted(),
  );
  expect(aiAssistant.inBandBrowserTools?.has("readNetOutline")).toBe(true);
  // A host that can't save offers no save card.
  expect(
    aiAssistant.interactiveTools?.map(({ toolName }) => toolName),
  ).not.toContain(brunchTools.appSaveNet);
});

test("reports a send that met a submission conflict to the host's error tracker", async () => {
  captureException.mockClear();
  const rendered = renderAssistant();
  await waitFor(() => expect(rendered.assistant()).toBeDefined());
  const transportOptions = brunchPanelTransportOptions.current as {
    readonly onSubmissionConflict?: (conflict: {
      readonly messageId: string;
      readonly submissionId: string;
    }) => void;
  };

  transportOptions.onSubmissionConflict?.({
    messageId: "comments",
    submissionId: "admitted-first",
  });

  expect(captureException).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
    source: "brunch.submission-conflict",
    tags: { messageId: "comments", submissionId: "admitted-first" },
  });
});

test("a host's own tools run beside Brunch's while a document is bound", async () => {
  flueClientMock.current = {
    history: async () => ({
      conversation: {
        conversationId: ordinaryConstructionConversationIdFrom(netOneId),
        settlements: [],
        messages: [],
      },
      offset: "offset-0",
    }),
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => ({ phase: "absent" }),
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  };
  const hashRead = {
    toolName: brunchTools.hashQueryEntities,
    inputParser: { parse: (value: unknown) => value },
    outputParser: { parse: (value: unknown) => value },
    execute: async () => ({ entities: [] }),
  };

  const rendered = renderAssistant({ hostTools: [hashRead] });
  await waitFor(() => expect(rendered.assistant()).toBeDefined());
  const aiAssistant = rendered.assistant();

  expect(aiAssistant.automaticTools?.at(-1)).toBe(hashRead);
  expect(aiAssistant.automaticTools?.map(({ toolName }) => toolName)).toEqual(
    expect.arrayContaining(["getLatestNetDefinition", "readNetOutline"]),
  );
  expect(
    aiAssistant.inBandBrowserTools?.has(brunchTools.hashQueryEntities),
  ).toBe(true);

  rendered.rerender({ ...rendered.input, openDocument: null });
  expect(rendered.result.current.assistant?.automaticTools ?? []).not.toContain(
    hashRead,
  );
});

test("a host that can save gives the agent's save, which runs the host's save of the net it names", async () => {
  flueClientMock.current = {
    history: async () => ({
      conversation: {
        conversationId: ordinaryConstructionConversationIdFrom(netOneId),
        settlements: [],
        messages: [],
      },
      offset: "offset-0",
    }),
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => ({ phase: "absent" }),
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  };
  const outcome = {
    status: "saved",
    decisionTime: "2026-10-24T01:00:00.000Z",
    title: "Net",
    stillDirty: false,
  } as const;
  const save = vi.fn<BrunchHostSave["save"]>(async () => outcome);
  const rendered = renderAssistant({
    hostSave: {
      read: () => ({ title: "Net", lastSavedTime: null, refusal: null }),
      save,
    },
  });
  await waitFor(() => expect(rendered.assistant()).toBeDefined());

  await expect(
    executeAutomaticTool(rendered.assistant(), brunchTools.appSaveNet, "s1", {
      documentId: netOneId,
    }),
  ).resolves.toEqual(outcome);
  expect(save).toHaveBeenCalledExactlyOnceWith(
    netOneId,
    expect.any(AbortSignal),
  );
  await expect(
    Promise.resolve().then(() =>
      executeAutomaticTool(rendered.assistant(), brunchTools.appSaveNet, "s2", {
        documentId: netOneId,
        title: "Net",
      }),
    ),
  ).rejects.toThrow(/Invalid key/u);
  expect(save).toHaveBeenCalledOnce();
});

test("an absent replay baseline stays immutable when admission refresh publishes its live calls", async () => {
  let snapshot: AgentConversationObservationSnapshot = {
    conversation: undefined,
    offset: undefined,
    phase: "absent",
    error: undefined,
  };
  const subscribers = new Set<() => void>();
  const refresh = vi.fn(() => {
    for (const subscriber of subscribers) subscriber();
  });
  flueClientMock.current = {
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => snapshot,
      refresh,
      subscribe: (subscriber: () => void) => {
        subscribers.add(subscriber);
        return () => subscribers.delete(subscriber);
      },
    }),
  };

  const rendered = renderAssistant();
  const currentAssistant = rendered.assistant;
  const executeCurrentReadCall = (toolCallId: string) =>
    executeAutomaticTool(
      currentAssistant(),
      "getLatestNetDefinition",
      toolCallId,
      {},
    );
  const executeCurrentCanonicalMutation = (
    toolCallId: string,
    toolName: string,
    input: unknown,
  ) => executeAutomaticTool(currentAssistant(), toolName, toolCallId, input);
  await waitFor(() => expect(currentAssistant().requestStop).toBeDefined());
  // The baseline is the history the editor first shows: wait until it is the
  // absent one, before the admission publishes live calls.
  await waitFor(() =>
    expect(currentAssistant().additionalTab?.activityIdentities).toEqual([]),
  );
  const initialTools = currentAssistant().automaticTools;
  const canonicalInput = {
    id: "canonical-live",
    name: "CanonicalLive",
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
    targetComponentId: null,
  };
  const conversationId = currentAssistant().conversationId ?? "";
  snapshot = {
    conversation: {
      conversationId,
      settlements: [],
      messages: [
        {
          role: "assistant",
          purpose: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "query_basis",
              toolCallId: "ledger-query",
              state: "output-available",
              input: {},
              output: {
                binding: {
                  conversationId,
                  documentId: netOneId,
                  incarnationId: netOneId,
                },
                disposition: "not-found",
                changes: [],
              },
            },
            {
              type: "dynamic-tool",
              toolName: "getLatestNetDefinition",
              toolCallId: "live-read",
              state: "input-available",
              input: {},
            },
            {
              type: "dynamic-tool",
              toolName: "addPlace",
              toolCallId: "live-mutation",
              state: "input-available",
              input: canonicalInput,
            },
          ],
        },
      ] as never,
    },
    offset: "admitted-offset",
    phase: "live",
    error: undefined,
  };

  act(() => {
    (
      brunchPanelTransportOptions.current as { onAdmission?: () => void }
    ).onAdmission?.();
  });
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());

  for (const initialTool of initialTools ?? []) {
    expect(
      currentAssistant().automaticTools?.find(
        ({ toolName }) => toolName === initialTool.toolName,
      ),
    ).toBe(initialTool);
  }
  const readOutput = executeCurrentReadCall("live-read");
  expect(
    typeof readOutput === "object" &&
      readOutput !== null &&
      "definition" in readOutput,
  ).toBe(true);
  const canonicalOutput = (await executeCurrentCanonicalMutation(
    "live-mutation",
    "addPlace",
    canonicalInput,
  )) as { applied?: boolean; reason?: string } | undefined;
  expect(canonicalOutput?.applied).toBe(false);
  const handle = currentAssistant().documentHandle as
    | PetrinautDocHandle
    | undefined;
  expect(handle?.doc()?.places).toHaveLength(0);

  const toolsAfterCalls = currentAssistant().automaticTools;
  snapshot = { ...snapshot, offset: "terminal-offset" };
  act(() => refresh());
  for (const retainedTool of toolsAfterCalls ?? []) {
    expect(
      currentAssistant().automaticTools?.find(
        ({ toolName }) => toolName === retainedTool.toolName,
      ),
    ).toBe(retainedTool);
  }
  expect(executeCurrentReadCall("live-read")).toEqual(readOutput);
  expect(
    executeCurrentCanonicalMutation(
      "live-mutation",
      "addPlace",
      canonicalInput,
    ),
  ).toEqual(canonicalOutput);
});

test("I does not execute a canonical write while history is loading", async () => {
  flueClientMock.current = {
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => ({ phase: "loading" }),
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  };
  const rendered = renderAssistant();
  const currentAssistant = rendered.assistant;
  const executeCurrentReadCall = (toolCallId: string) =>
    executeAutomaticTool(
      currentAssistant(),
      "getLatestNetDefinition",
      toolCallId,
      {},
    );
  const executeCurrentCanonicalMutation = (
    toolCallId: string,
    toolName: string,
    input: unknown,
  ) => executeAutomaticTool(currentAssistant(), toolName, toolCallId, input);
  await waitFor(() => expect(currentAssistant().requestStop).toBeDefined());
  expect(() => executeCurrentReadCall("loading-read")).toThrow(
    "Conversation history is not ready",
  );
  expect(() =>
    executeCurrentCanonicalMutation("loading-place", "addPlace", {
      id: "blocked",
      name: "Blocked",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
      targetComponentId: null,
    }),
  ).toThrow("Conversation history is not ready");
  const handle = currentAssistant().documentHandle as PetrinautDocHandle;
  expect(handle.doc()?.places).toEqual([]);
});

test("a pending bound mutation in history is not executed again after reload", async () => {
  const pendingPlace = {
    id: "pending",
    name: "Pending",
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
    targetComponentId: null,
  };
  flueClientMock.current = {
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => ({
        conversation: {
          conversationId: "pending-conversation",
          settlements: [],
          messages: [
            {
              role: "assistant",
              purpose: "assistant",
              parts: [
                {
                  type: "dynamic-tool",
                  toolName: "addPlace",
                  toolCallId: "pending-mutation",
                  state: "input-available",
                  input: pendingPlace,
                },
              ],
            },
          ],
        },
        offset: "pending-offset",
        phase: "live",
        error: undefined,
      }),
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  };
  const rendered = renderAssistant();
  const currentAssistant = rendered.assistant;
  const executeCurrentCanonicalMutation = (
    toolCallId: string,
    toolName: string,
    input: unknown,
  ) => executeAutomaticTool(currentAssistant(), toolName, toolCallId, input);
  await waitFor(() => expect(currentAssistant().requestStop).toBeDefined());
  await waitFor(() =>
    expect(() =>
      executeCurrentCanonicalMutation(
        "pending-mutation",
        "addPlace",
        pendingPlace,
      ),
    ).toThrow(/already attempted/u),
  );
  const handle = currentAssistant().documentHandle as PetrinautDocHandle;
  expect(handle.doc()?.places).toEqual([]);
});

test("keeps one session across revisions and replaces one client/tracker pair when document identity changes", async () => {
  const rendered = renderAssistant();
  await waitFor(() =>
    expect(brunchPanelTransportSessions.length).toBeGreaterThan(0),
  );
  const uniqueSessions = () => [
    ...new Map(
      brunchPanelTransportSessions.map((session) => [session.client, session]),
    ).values(),
  ];
  const firstSession = uniqueSessions().at(0);
  expect(firstSession).toBeDefined();
  const handle = rendered.assistant().documentHandle;
  if (handle === undefined) throw new Error("Missing document handle");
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
  expect(uniqueSessions()).toEqual([firstSession]);
  rendered.rerender({
    ...rendered.input,
    openDocument: openDocument(netTwoId),
  });
  await waitFor(() => expect(uniqueSessions()).toHaveLength(2));
  const secondSession = uniqueSessions().at(1);
  expect(secondSession?.client).not.toBe(firstSession?.client);
  expect(secondSession?.tracker).not.toBe(firstSession?.tracker);
});

test("a document change resets the replay baseline and live-call adapter", async () => {
  const rendered = renderAssistant();
  const currentAssistant = rendered.assistant;
  await waitFor(() => expect(currentAssistant().requestStop).toBeDefined());
  const firstMutation = currentAssistant().automaticTools?.find(
    ({ toolName }) => toolName === "addPlace",
  );
  const firstOutput = await waitFor(() =>
    executeAutomaticTool(currentAssistant(), "addPlace", "reused-call", {
      ...placeInput,
      id: "first-place",
      name: "FirstPlace",
    }),
  );
  expect(firstOutput).toHaveProperty("applied");
  rendered.rerender({
    ...rendered.input,
    openDocument: openDocument(netTwoId),
  });
  await waitFor(() =>
    expect(
      currentAssistant().automaticTools?.find(
        ({ toolName }) => toolName === "addPlace",
      ),
    ).not.toBe(firstMutation),
  );
  const secondOutput = await waitFor(() =>
    executeAutomaticTool(currentAssistant(), "addPlace", "reused-call", {
      ...placeInput,
      id: "second-place",
      name: "SecondPlace",
    }),
  );
  expect(secondOutput).toHaveProperty("applied");
});

test.each(["standard", "thorough", "off"] as const)(
  "projects interview length %s into transport and Voice input tracking",
  async (savedLevel) => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        Response.json({
          available: true,
          provider: "live",
          connectionTimeoutMs: 10_000,
        }),
      ),
    );
    const rendered = renderAssistant({
      voice: { enabled: true, realtime: false },
      interviewBudget: { enabled: false, level: savedLevel, setLevel: vi.fn() },
    });
    await waitFor(() =>
      expect(rendered.assistant().renderVoiceMode).toBeDefined(),
    );
    const context = {
      conversationId: "labs-test",
      messages: [],
      status: "ready" as const,
      stop: vi.fn(async () => {}),
      submitText: vi.fn(),
    };
    const expectBudget = (enabled: boolean) => {
      const level = enabled ? savedLevel : "off";
      expect(brunchPanelTransportOptions.current).toEqual(
        expect.objectContaining({ interviewBudgetLevel: level }),
      );
      const assistant = rendered.assistant();
      const composer = assistant.renderComposerControl?.(context);
      if (!isValidElement<{ children: ReactNode }>(composer))
        throw new Error("Missing composer controls");
      expect(
        Children.toArray(composer.props.children).some(
          (child) =>
            isValidElement(child) && child.type === InterviewBudgetControl,
        ),
      ).toBe(enabled);
      expect(Boolean(assistant.renderComposerStatus?.(context))).toBe(enabled);
      const voice = assistant.renderVoiceMode?.({
        ...context,
        inputMode: "voice",
        isAiAssistantOpen: true,
        readSelection: () => ({ items: [], labels: [] }),
        canAcceptVoiceInput: true,
        registerVoiceModeControls: vi.fn(() => () => {}),
        reportVoiceSessionState: vi.fn(),
        setInputMode: vi.fn(),
        setVoiceActive: vi.fn(),
        submitVoiceInput: vi.fn(),
      });
      if (
        !isValidElement<{
          interviewBudgetLevel: string;
        }>(voice)
      )
        throw new Error("Missing Voice control");
      expect(voice.props.interviewBudgetLevel).toBe(level);
    };
    expectBudget(false);
    rendered.rerender({
      ...rendered.input,
      interviewBudget: { ...rendered.input.interviewBudget, enabled: true },
    });
    expectBudget(true);
    rendered.rerender(rendered.input);
    expectBudget(false);
  },
);

// Canonical messages as Flue materializes them: ids of its own, distinct from
// the client message ids, and the submission that delivered each.
const highlightUser = (id: string, text: string, submissionId?: string) => ({
  id,
  role: "user",
  purpose: "user",
  ...(submissionId === undefined ? {} : { submissionId }),
  parts: [{ type: "text", text }],
});
const highlightComments = ledgerCommentsMessage([
  { id: "n1", records: ["e1"], text: "It is a pump." },
]);
const highlightCommentTurn = (id: string, submissionId?: string) => ({
  id,
  role: "system",
  purpose: "dispatch",
  ...(submissionId === undefined ? {} : { submissionId }),
  signal: { tagName: highlightComments.tagName },
  parts: [{ type: "text", text: highlightComments.body }],
});
const highlightFirstTurn = [
  highlightUser("user-1", "The reservoir holds a day of supply.", "sub-1"),
  {
    id: "assistant-1",
    role: "assistant",
    purpose: "assistant",
    submissionId: "sub-1",
    parts: [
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
    ],
  },
];
const observedHistory = (
  messages: readonly unknown[],
): AgentConversationObservationSnapshot => ({
  conversation: {
    conversationId: "conversation-highlights",
    settlements: [],
    messages: messages as never,
  },
  offset: `offset-${messages.length}`,
  phase: "live",
  error: undefined,
});
const historyNotYetRead: AgentConversationObservationSnapshot = {
  conversation: undefined,
  offset: undefined,
  phase: "loading",
  error: undefined,
};

/**
 * Brunch's assistant over an observed conversation whose history and
 * admissions the test releases, submitting through the panel transport.
 */
const renderLedgerHighlights = (
  initial: AgentConversationObservationSnapshot,
) => {
  let snapshot = initial;
  const subscribers = new Set<() => void>();
  const notify = () => {
    for (const subscriber of subscribers) subscriber();
  };
  const deliveries: {
    readonly admit: (submissionId: string) => void;
    readonly refuse: () => void;
    readonly lose: () => void;
  }[] = [];
  const send = vi.fn(
    (_submission: { readonly idempotencyKey?: string }) =>
      new Promise<AgentSendResult>((resolve, reject) => {
        deliveries.push({
          admit: (submissionId) =>
            resolve({
              submissionId,
              uid: "uid",
              offset: `admitted-${submissionId}`,
              streamUrl: "http://brunch.test/stream",
            }),
          refuse: () => reject(new FlueApiError(403, "Refused")),
          lose: () =>
            reject(new TypeError("Connection lost after request write")),
        });
      }),
  );
  flueClientMock.current = {
    send,
    wait: () => new Promise<never>(() => {}),
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => snapshot,
      // Flue publishes again as it re-reads the history.
      refresh: notify,
      subscribe: (subscriber: () => void) => {
        subscribers.add(subscriber);
        return () => subscribers.delete(subscriber);
      },
    }),
  };

  const rendered = renderAssistant();
  const ledgerTab = () => {
    const content = rendered.assistant().additionalTab?.content;
    if (
      !isValidElement<{ highlightChanges?: boolean; messages: unknown[] }>(
        content,
      )
    )
      throw new Error("Missing Ledger tab");
    return content.props;
  };
  return {
    rendered,
    send,
    ledgerTab,
    highlighted: () => ledgerTab().highlightChanges ?? true,
    /** Observe the next history without rendering it yet. */
    observe: (next: AgentConversationObservationSnapshot) => {
      snapshot = next;
      notify();
    },
    publish: (next: AgentConversationObservationSnapshot) =>
      act(() => {
        snapshot = next;
        notify();
      }),
    /** Send a message, returning once Flue has been asked to admit it. */
    submit: async (id: string, text: string) => {
      const sent = send.mock.calls.length;
      const response = rendered.assistant().transport.sendMessages({
        trigger: "submit-message",
        chatId: "chat",
        messageId: id,
        messages: [{ id, role: "user", parts: [{ type: "text", text }] }],
        abortSignal: undefined,
      });
      const settled = response.then(
        () => "admitted",
        () => "failed",
      );
      await waitFor(() => expect(send).toHaveBeenCalledTimes(sent + 1));
      const delivery = deliveries.at(-1);
      if (delivery === undefined) throw new Error("Missing delivery");
      const release = (settle: () => void, expected: string) =>
        act(async () => {
          settle();
          expect(await settled).toBe(expected);
        });
      return {
        admit: (submissionId: string) =>
          release(() => delivery.admit(submissionId), "admitted"),
        refuse: () => release(delivery.refuse, "failed"),
        lose: () => release(delivery.lose, "failed"),
      };
    },
  };
};

test("a submission clears the Ledger's highlights before admission, until a new canonical turn opens", async () => {
  const { rendered, ledgerTab, highlighted, publish, submit } =
    renderLedgerHighlights(observedHistory(highlightFirstTurn));
  /**
   * The highlights clear while Flue holds the admission, and stay cleared once
   * it refuses.
   */
  const submitRefused = async (id: string, text: string) => {
    const delivery = await submit(id, text);
    expect(highlighted()).toBe(false);
    await delivery.refuse();
    expect(highlighted()).toBe(false);
  };
  await waitFor(() => expect(ledgerTab().messages).toHaveLength(2));
  expect(highlighted()).toBe(true);

  await submitRefused("draft-2", "A pump fills it.");
  // A refresh to the same history still has no new turn.
  publish(observedHistory([...highlightFirstTurn]));
  expect(highlighted()).toBe(false);

  // A comment turn opens canonically, wherever it was sent from.
  const commented = [...highlightFirstTurn, highlightCommentTurn("comments-2")];
  publish(observedHistory(commented));
  expect(highlighted()).toBe(true);

  await submitRefused("draft-3", "And a valve.");
  publish(
    observedHistory([...commented, highlightUser("user-3", "And a valve.")]),
  );
  expect(highlighted()).toBe(true);

  // A replaced conversation does not inherit the dismissal.
  await submitRefused("draft-4", "Start over.");
  act(() => rendered.assistant().onClearMessages?.());
  await waitFor(() => expect(highlighted()).toBe(true));
});

test("delivering the same message again keeps the marks of the turn it opened, while a fresh message clears them", async () => {
  const { ledgerTab, highlighted, publish, submit, send } =
    renderLedgerHighlights(observedHistory(highlightFirstTurn));
  await waitFor(() => expect(ledgerTab().messages).toHaveLength(2));

  const delivery = await submit("comments-2", highlightComments.body);
  expect(highlighted()).toBe(false);
  // Flue admits the comments and the turn they open is observed, but the
  // acknowledgement is lost; the canonical turn has an id of Flue's own.
  const commented = [
    ...highlightFirstTurn,
    highlightCommentTurn("entry_direct_comments", "sub-2"),
  ];
  publish(observedHistory(commented));
  expect(highlighted()).toBe(true);
  await delivery.lose();
  expect(highlighted()).toBe(true);

  // Retry delivers the same message, which Flue answers with its receipt.
  const retried = await submit("comments-2", highlightComments.body);
  expect(highlighted()).toBe(true);
  await retried.admit("sub-2");
  expect(send.mock.calls[1]?.[0].idempotencyKey).toBe(
    send.mock.calls[0]?.[0].idempotencyKey,
  );
  publish(observedHistory([...commented]));
  expect(highlighted()).toBe(true);

  // Retry answer sends a fresh message, which is the user's next turn.
  await submit("retry-answer", "It is a pump.");
  expect(highlighted()).toBe(false);
});

test("a turn observed in the same render as a submission is newer than the turn it moves past", async () => {
  const { rendered, ledgerTab, highlighted, observe, send } =
    renderLedgerHighlights(observedHistory(highlightFirstTurn));
  await waitFor(() => expect(ledgerTab().messages).toHaveLength(2));
  const external = [
    ...highlightFirstTurn,
    highlightUser("entry_direct_other", "And a valve.", "sub-other"),
  ];
  await act(async () => {
    void rendered
      .assistant()
      .transport.sendMessages({
        trigger: "submit-message",
        chatId: "chat",
        messageId: "draft-2",
        messages: [
          {
            id: "draft-2",
            role: "user",
            parts: [{ type: "text", text: "A pump fills it." }],
          },
        ],
        abortSignal: undefined,
      })
      .catch(() => {});
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    // Another tab's turn arrives before React renders the submission.
    observe(observedHistory(external));
  });
  expect(ledgerTab().messages).toHaveLength(3);
  expect(highlighted()).toBe(true);
});

test("a message refused before the history is read leaves the turn the history shows unmarked, but not a later one", async () => {
  const { ledgerTab, highlighted, publish, submit } =
    renderLedgerHighlights(historyNotYetRead);
  const delivery = await submit("draft-2", "A pump fills it.");
  await delivery.refuse();

  publish(observedHistory(highlightFirstTurn));
  expect(ledgerTab().messages).toHaveLength(2);
  expect(highlighted()).toBe(false);
  publish(observedHistory([...highlightFirstTurn]));
  expect(highlighted()).toBe(false);

  // A turn opened afterwards, from any tab, marks its changes.
  publish(
    observedHistory([
      ...highlightFirstTurn,
      highlightUser("entry_direct_other", "And a valve.", "sub-other"),
    ]),
  );
  expect(highlighted()).toBe(true);

  // Accepted limit: nothing orders a refused message against the history, so
  // another tab's turn admitted while the history was still being read is
  // taken for the turn moved past, and stays unmarked until the next turn.
  cleanup();
  const concurrent = renderLedgerHighlights(historyNotYetRead);
  const refused = await concurrent.submit("draft-2", "A pump fills it.");
  await refused.refuse();
  const other = [
    ...highlightFirstTurn,
    highlightUser("entry_direct_other", "And a valve.", "sub-other"),
  ];
  concurrent.publish(observedHistory(other));
  expect(concurrent.highlighted()).toBe(false);
  concurrent.publish(
    observedHistory([
      ...other,
      highlightUser("entry_direct_next", "And a tap.", "sub-next"),
    ]),
  );
  expect(concurrent.highlighted()).toBe(true);
});

test("a message admitted before the history is read, whose acknowledgement is lost, marks its turn once a retry returns Flue's receipt", async () => {
  const { highlighted, publish, submit } =
    renderLedgerHighlights(historyNotYetRead);
  const delivery = await submit("comments-2", highlightComments.body);
  await delivery.lose();
  const commented = observedHistory([
    ...highlightFirstTurn,
    highlightCommentTurn("entry_direct_comments", "sub-2"),
  ]);
  // Accepted limit: without a receipt the turn reads as the one moved past.
  publish(commented);
  expect(highlighted()).toBe(false);

  const retried = await submit("comments-2", highlightComments.body);
  expect(highlighted()).toBe(false);
  await retried.admit("sub-2");
  expect(highlighted()).toBe(true);
});

test.each(["before", "after"] as const)(
  "a fresh message sent while the history is read moves past the turn an earlier one opened, with that one's receipt %s it",
  async (receipt) => {
    const { highlighted, publish, submit } =
      renderLedgerHighlights(historyNotYetRead);
    const first = await submit("draft-a", "A pump fills it.");
    if (receipt === "before") await first.admit("sub-a");
    const next = await submit("draft-b", "And a valve.");
    await next.refuse();
    if (receipt === "after") await first.admit("sub-a");
    publish(
      observedHistory([
        ...highlightFirstTurn,
        highlightUser("entry_direct_a", "A pump fills it.", "sub-a"),
      ]),
    );
    expect(highlighted()).toBe(false);
  },
);

test("a receipt restores the marks only of the turn it opened, not of a turn its settlement follows", async () => {
  const { highlighted, publish, submit } =
    renderLedgerHighlights(historyNotYetRead);
  const delivery = await submit("draft-2", "A pump fills it.");
  await delivery.admit("sub-2");
  publish(
    observedHistory([
      ...highlightFirstTurn,
      {
        id: "entry_submission_interrupted_sub-2",
        role: "system",
        purpose: "advisory",
        submissionId: "sub-2",
        settlement: { outcome: "failed" },
        parts: [{ type: "text", text: "The submission failed." }],
      },
    ]),
  );
  expect(highlighted()).toBe(false);
});

test("a message Flue admits before the history is read marks the turn it opens", async () => {
  const ownTurn = [
    ...highlightFirstTurn,
    highlightUser("entry_direct_two", "A pump fills it.", "sub-2"),
  ];

  // The history was read before the admission; the turn follows live.
  const before = renderLedgerHighlights(historyNotYetRead);
  const first = await before.submit("draft-2", "A pump fills it.");
  before.publish(observedHistory(highlightFirstTurn));
  expect(before.highlighted()).toBe(false);
  await first.admit("sub-2");
  before.publish(observedHistory(ownTurn));
  expect(before.highlighted()).toBe(true);
  cleanup();

  // The history already shows the turn when it is first read.
  const after = renderLedgerHighlights(historyNotYetRead);
  const second = await after.submit("draft-2", "A pump fills it.");
  await second.admit("sub-2");
  after.publish(observedHistory(ownTurn));
  expect(after.ledgerTab().messages).toHaveLength(3);
  expect(after.highlighted()).toBe(true);
  cleanup();

  // The history shows the turn before Flue's acknowledgement arrives.
  const acknowledged = renderLedgerHighlights(historyNotYetRead);
  const third = await acknowledged.submit("draft-2", "A pump fills it.");
  acknowledged.publish(observedHistory(ownTurn));
  await third.admit("sub-2");
  expect(acknowledged.highlighted()).toBe(true);
});

test("a conversation Flue does not have yet is a known, empty history", async () => {
  const { highlighted, publish, submit } = renderLedgerHighlights({
    conversation: undefined,
    offset: undefined,
    phase: "absent",
    error: undefined,
  });
  const delivery = await submit("draft-1", "The reservoir holds a day.");
  await delivery.refuse();
  // The first turn, from another tab, is new to this one.
  publish(observedHistory(highlightFirstTurn));
  expect(highlighted()).toBe(true);
});

test("a host that stores the conversation decides which one binds, hears of each message sent in it, and Clear hands it the new one", async () => {
  const replace = vi.fn<(conversationId: string) => void>();
  const start = vi.fn<(conversationId: string) => void>();
  const firstId = ordinaryConstructionConversationIdFrom(netOneId);
  const rendered = renderAssistant({
    conversationPointer: { conversationId: undefined, start, replace },
  });
  const pointAt = (conversationId: string | null) =>
    rendered.rerender({
      ...rendered.input,
      conversationPointer: { conversationId, start, replace },
    });

  // Nothing binds while the host still reads which conversation applies.
  expect(rendered.result.current.assistant).toBeNull();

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
  const submitted = () =>
    act(() =>
      (
        brunchPanelTransportOptions.current as {
          onSubmission?: (messageId: string) => void;
        }
      ).onSubmission?.("message"),
    );
  submitted();
  expect(start.mock.calls).toEqual([["stored-conversation"]]);

  act(() => rendered.assistant().onClearMessages?.());
  expect(replace).toHaveBeenCalledTimes(1);
  const clearedId = replace.mock.calls[0]?.[0] ?? "";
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

test("Flue serves the conversation unless the host names another backend", async () => {
  const { result } = renderAssistant();
  expect(result.current.backend).toBe("flue");
  await waitFor(() => expect(flueClientMock.created).toBeGreaterThan(0));
});

describe("on the durable agents server", () => {
  /** `history` answers the conversation's history read, or `null` for an unknown conversation. */
  const durableServer = ({
    history = () => [],
    turnRunning = true,
    streamAnswer,
  }: {
    history?: () => unknown[] | null;
    /** Whether a reconnect finds a running turn to follow; else it is answered 204. */
    turnRunning?: boolean;
    /** What every reconnect is answered instead, when given. */
    streamAnswer?: () => Response;
  } = {}) => {
    const historyReads: { url: string; init: RequestInit }[] = [];
    const requests: { url: string; init: RequestInit }[] = [];
    const callRecordReads: string[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.endsWith("/browser-calls")) {
        callRecordReads.push(url);
        return Response.json({ calls: {} });
      }
      if (url.endsWith("/messages")) {
        historyReads.push({ url, init: init ?? {} });
        const messages = history();
        return messages === null
          ? Response.json({ error: "Not found" }, { status: 404 })
          : Response.json(messages);
      }
      requests.push({ url, init: init ?? {} });
      if (url.endsWith("/abort")) return new Response(null, { status: 204 });
      if (url.endsWith("/stream") && streamAnswer !== undefined)
        return streamAnswer();
      if (url.endsWith("/stream") && !turnRunning)
        return new Response(null, { status: 204 });
      return createUIMessageStreamResponse({
        stream: new ReadableStream({
          start: (controller) => {
            controller.enqueue({ type: "start", messageId: "reply" });
            controller.enqueue({ type: "finish" });
            controller.close();
          },
        }),
      });
    });
    const body = (index: number): unknown => {
      const sent = requests[index]?.init.body;
      return typeof sent === "string" ? JSON.parse(sent) : undefined;
    };
    return { body, callRecordReads, fetch, historyReads, requests };
  };
  const renderOnDurableServer = (fetch: typeof globalThis.fetch) =>
    renderAssistant({
      chatEndpoint: "http://durable.test",
      backend: { kind: "successor", web: "web-1" },
      fetch,
    });
  const conversationId = () =>
    brunchEvaluationConversationIdFrom(
      ordinaryConstructionConversationIdFrom(netOneId),
    );

  test("each message goes to the durable server, bound to the open net, without a Flue client", async () => {
    const server = durableServer();
    const rendered = renderOnDurableServer(server.fetch);
    expect(rendered.result.current.backend).toBe("successor");

    const response = await rendered.assistant().transport.sendMessages({
      trigger: "submit-message",
      chatId: "chat",
      messageId: undefined,
      messages: [
        { id: "m1", role: "user", parts: [{ type: "text", text: "A queue." }] },
      ],
      abortSignal: undefined,
    });
    for await (const _chunk of response as AsyncIterable<unknown>) {
      // Drain the reply.
    }

    expect(server.requests.map(({ url }) => url)).toEqual([
      "http://durable.test/chat",
    ]);
    // The replay's read, and the hand-edit reporter's of what was shown.
    expect(server.callRecordReads).toHaveLength(2);
    for (const url of server.callRecordReads)
      expect(url).toMatch(
        /^http:\/\/durable\.test\/conversations\/[^/]+\/browser-calls$/,
      );
    expect(server.body(0)).toMatchObject({
      messages: [{ id: "m1", role: "user" }],
    });
    expect((server.body(0) as { binding?: unknown }).binding).toEqual({
      conversationId: conversationId(),
      documentId: netOneId,
      incarnationId: netOneId,
    });
    expect(
      new Headers(server.requests[0]?.init.headers).get("x-brunch-web"),
    ).toBe("web-1");
    expect(flueClientMock.created).toBe(0);
  });

  test("Stop asks the durable server to stop the conversation", async () => {
    const server = durableServer();
    const rendered = renderOnDurableServer(server.fetch);

    await expect(rendered.assistant().requestStop?.()).resolves.toBe(
      "stop-requested",
    );
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.url).toMatch(
      /^http:\/\/durable\.test\/chat\/[^/]+\/abort$/,
    );
    expect(flueClientMock.created).toBe(0);
  });

  test("the panel opens with the conversation's history, read with its headers, and resumes its running turn", async () => {
    const server = durableServer({
      history: () => [
        { id: "m1", role: "user", parts: [{ type: "text", text: "A queue." }] },
        {
          id: "durable:2",
          role: "assistant",
          parts: [{ type: "text", text: "A queue it is." }],
        },
      ],
    });
    const rendered = renderOnDurableServer(server.fetch);

    await waitFor(() =>
      expect(rendered.assistant().messages?.map(({ id }) => id)).toEqual([
        "m1",
        "durable:2",
      ]),
    );
    expect(rendered.assistant().followMessages?.resumeOnOpen).toBe(true);
    expect(server.historyReads[0]?.url).toMatch(
      /^http:\/\/durable\.test\/chat\/[^/]+\/messages$/,
    );
    const headers = new Headers(server.historyReads[0]?.init.headers);
    expect(headers.get("x-brunch-conversation")).toBe(conversationId());
    expect(headers.get("x-brunch-web")).toBe("web-1");
  });

  test("a conversation the durable server does not know opens empty, with no turn to resume", async () => {
    const server = durableServer({ history: () => null });
    const rendered = renderOnDurableServer(server.fetch);

    await waitFor(() => expect(server.historyReads).not.toHaveLength(0));
    await waitFor(() => expect(rendered.assistant().messages).toEqual([]));
    expect(rendered.assistant().followMessages?.resumeOnOpen).toBe(false);
  });

  test("a reconnect that finds the turn already ended reads the history again, and shows its reply", async () => {
    let ended = false;
    const server = durableServer({
      turnRunning: false,
      history: () => [
        { id: "m1", role: "user", parts: [{ type: "text", text: "A queue." }] },
        ...(ended
          ? [
              {
                id: "reply",
                role: "assistant",
                parts: [{ type: "text", text: "A queue it is." }],
              },
            ]
          : []),
      ],
    });
    const rendered = renderOnDurableServer(server.fetch);
    await waitFor(() =>
      expect(rendered.assistant().messages?.map(({ id }) => id)).toEqual([
        "m1",
      ]),
    );
    const reads = server.historyReads.length;

    // The turn ends between the history read and the reconnect.
    ended = true;
    await expect(
      rendered.assistant().transport.reconnectToStream({
        chatId: "chat",
      }),
    ).resolves.toBeNull();

    await waitFor(() =>
      expect(rendered.assistant().messages?.map(({ id }) => id)).toEqual([
        "m1",
        "reply",
      ]),
    );
    expect(server.historyReads).toHaveLength(reads + 1);
  });

  test("a reconnect the server stays too busy to follow ends quietly and reads the history once more", async () => {
    const server = durableServer({
      history: () => [
        { id: "m1", role: "user", parts: [{ type: "text", text: "A queue." }] },
      ],
      streamAnswer: () =>
        Response.json(
          { error: "too many streams" },
          { status: 429, headers: { "Retry-After": "0" } },
        ),
    });
    const rendered = renderOnDurableServer(server.fetch);
    await waitFor(() =>
      expect(rendered.assistant().messages?.map(({ id }) => id)).toEqual([
        "m1",
      ]),
    );
    const reads = server.historyReads.length;

    await expect(
      rendered.assistant().transport.reconnectToStream({ chatId: "chat" }),
    ).resolves.toBeNull();

    expect(
      server.requests.filter(({ url }) => url.endsWith("/stream")),
    ).toHaveLength(4);
    await waitFor(() => expect(server.historyReads).toHaveLength(reads + 1));
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(server.historyReads).toHaveLength(reads + 1);
  });

  test("a reconnect that fails for another reason still fails, with no extra history read", async () => {
    const server = durableServer({
      streamAnswer: () => new Response("Broken.", { status: 500 }),
    });
    const rendered = renderOnDurableServer(server.fetch);
    await waitFor(() => expect(rendered.assistant().messages).toEqual([]));
    const reads = server.historyReads.length;

    await expect(
      rendered.assistant().transport.reconnectToStream({ chatId: "chat" }),
    ).rejects.toThrow("Broken.");
    expect(server.historyReads).toHaveLength(reads);
  });

  test("a sent turn's end reads the history again, which then settles it", async () => {
    let answered = false;
    const server = durableServer({
      history: () =>
        answered
          ? [
              {
                id: "m1",
                role: "user",
                parts: [{ type: "text", text: "A queue." }],
              },
              {
                id: "reply",
                role: "assistant",
                parts: [{ type: "text", text: "A queue it is." }],
              },
            ]
          : [],
    });
    const rendered = renderOnDurableServer(server.fetch);
    await waitFor(() => expect(rendered.assistant().messages).toEqual([]));

    const response = await rendered.assistant().transport.sendMessages({
      trigger: "submit-message",
      chatId: "chat",
      messageId: undefined,
      messages: [
        { id: "m1", role: "user", parts: [{ type: "text", text: "A queue." }] },
      ],
      abortSignal: undefined,
    });
    expect(rendered.assistant().followMessages?.canReplace()).toBe(false);
    answered = true;
    for await (const _chunk of response as AsyncIterable<unknown>) {
      // Drain the reply.
    }

    await waitFor(() =>
      expect(rendered.assistant().messages?.map(({ id }) => id)).toEqual([
        "m1",
        "reply",
      ]),
    );
    expect(rendered.assistant().followMessages?.canReplace()).toBe(true);
  });
});
