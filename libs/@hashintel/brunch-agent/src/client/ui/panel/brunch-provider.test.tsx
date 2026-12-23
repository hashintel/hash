/** @vitest-environment jsdom */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { use, useEffect, useLayoutEffect, type ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  type PetrinautDocHandle,
} from "@hashintel/petrinaut-core";
import { ErrorTrackerContext } from "@hashintel/petrinaut/react";

import {
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
} from "../../hosts/petrinaut/document-conversation";
import { createTestEditorApi } from "../testing/create-test-editor-api";
import { createBrowserCallFetch } from "../testing/fake-flue-server";
import {
  BrunchProvider,
  type BrunchProviderSession,
  type BrunchProviderState,
} from "./brunch-provider";
import { BrunchAssistantContext } from "./editor-api-plugin";

import type { SessionEditor } from "./editor-browser-calls";
import type { BrunchPanelConfig } from "./petrinaut";
import type { FlueConversationState } from "@flue/sdk";

const server = await vi.hoisted(async () => {
  const { createFakeFlueServer } = await import("../testing/fake-flue-server");
  return createFakeFlueServer();
});
vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (options: { url: string; fetch?: typeof fetch }) =>
    server.createFlueClient(options),
}));
/** The in-memory Flue server every client of these tests reaches. */
const flue = () => server;
const clients = () => server.clients;

afterEach(async () => {
  cleanup();
  // A session ended by unmounting may still be finishing its leave.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  server.reset();
  localStorage.clear();
});

const emptyDefinition = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};
const handleFor = (id?: string) =>
  createJsonDocHandle({
    ...(id === undefined ? {} : { id }),
    initial: structuredClone(emptyDefinition),
  });

/** One editor per handle, as one mounted `<Petrinaut>` holds one. */
const editors = new WeakMap<PetrinautDocHandle, SessionEditor>();
const editorFor = (handle: PetrinautDocHandle): SessionEditor => {
  let editor = editors.get(handle);
  if (editor === undefined) {
    editor = {
      api: createTestEditorApi(createPetrinaut({ document: handle })),
      editRefusal: () => null,
    };
    editors.set(handle, editor);
  }
  return editor;
};

/**
 * Brunch's panel content as the editor mounts it: it marks Brunch shown in
 * the editor of `handle`, through the real `show`.
 */
const BrunchContent = ({ handle }: { handle: PetrinautDocHandle }) => {
  const show = use(BrunchAssistantContext)?.show;
  const editor = editorFor(handle);
  useLayoutEffect(() => show?.(editor), [show, editor]);
  return null;
};

/** A host pointer whose `start` and `replace` are recorded. */
const recordingPointer = (conversationId: string | null | undefined) => ({
  conversationId,
  start: vi.fn<(id: string) => void>(),
  replace: vi.fn<(id: string) => void>(),
});

const sessionFor = (
  documentId: string,
  handle: PetrinautDocHandle,
  /** The host's `fetch`; `null` passes none. */
  fetch: typeof globalThis.fetch | null = createBrowserCallFetch(
    () => undefined,
  ).fetch,
  pointer: BrunchProviderSession["conversationPointer"] = recordingPointer(
    null,
  ),
): BrunchProviderSession => ({
  actorKey: "test-owner",
  chatEndpoint: "/agents/petrinaut",
  ...(fetch === null ? {} : { fetch }),
  openDocument: { documentId, editor: { handle, readTitle: () => "Net" } },
  conversationPointer: pointer,
  voice: { enabled: false, realtime: false },
  interviewBudget: { enabled: false, level: "off", setLevel: () => {} },
  words: { enabled: false },
});

const sessionHandleOf = (session: BrunchProviderSession) => {
  const handle = session.openDocument?.editor?.handle;
  if (handle === undefined) throw new Error("The session has no editor.");
  return handle;
};

const ErrorTracker = ({ children }: { children: ReactNode }) => (
  <ErrorTrackerContext value={{ captureException: () => {} }}>
    {children}
  </ErrorTrackerContext>
);

/** What a consumer of the context sees in each phase of each commit. */
type Seen = {
  readonly session: BrunchProviderSession | null;
  readonly phase: "render" | "layout" | "passive";
  readonly assistant: BrunchPanelConfig | null | undefined;
};

/**
 * The provider with Brunch's content on `contentHandle`'s editor, recording
 * the provider's state and what a consumer sees in every phase of every
 * commit.
 */
const renderProvider = (
  session: BrunchProviderSession | null,
  contentHandle: PetrinautDocHandle | null = session === null
    ? null
    : sessionHandleOf(session),
) => {
  const states: BrunchProviderState[] = [];
  const seen: Seen[] = [];
  const PhaseProbe = ({ probed }: { probed: BrunchProviderSession | null }) => {
    const assistant = use(BrunchAssistantContext)?.assistant;
    seen.push({ session: probed, phase: "render", assistant });
    useLayoutEffect(() => {
      seen.push({ session: probed, phase: "layout", assistant });
    });
    useEffect(() => {
      seen.push({ session: probed, phase: "passive", assistant });
    });
    return null;
  };
  const element = (
    next: BrunchProviderSession | null,
    content: PetrinautDocHandle | null,
  ) => (
    <ErrorTracker>
      <BrunchProvider session={next}>
        {(state) => {
          states.push(state);
          return (
            <>
              {content === null ? null : <BrunchContent handle={content} />}
              <PhaseProbe probed={next} />
            </>
          );
        }}
      </BrunchProvider>
    </ErrorTracker>
  );
  const view = render(element(session, contentHandle));
  return {
    states,
    seen,
    lastState: () => states.at(-1),
    assistant: () => seen.at(-1)?.assistant,
    rerender: (
      next: BrunchProviderSession | null,
      content: PetrinautDocHandle | null = next === null
        ? contentHandle
        : sessionHandleOf(next),
    ) => view.rerender(element(next, content)),
  };
};

/** Waits for the session's assistant, and returns it. */
const assistantOf = async (page: ReturnType<typeof renderProvider>) => {
  await waitFor(() => expect(page.assistant()).toBeTruthy());
  const assistant = page.assistant();
  if (!assistant) throw new Error("No assistant was published.");
  return assistant;
};

const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 0)));

const firstConversationOf = (documentId: string) =>
  ordinaryConstructionConversationIdFrom(documentId);

// --- The host's fetch ------------------------------------------------------

test("a new fetch on every render keeps the session's client, and requests go through the latest", async () => {
  const handle = handleFor("net-1");
  const firstFetch = vi.fn<typeof fetch>(async () => new Response());
  const page = renderProvider(sessionFor("net-1", handle, firstFetch));
  const assistant = await assistantOf(page);
  expect(clients()).toHaveLength(1);

  const fetches = [firstFetch];
  for (let i = 0; i < 3; i++) {
    const nextFetch = vi.fn<typeof fetch>(async () => new Response());
    fetches.push(nextFetch);
    page.rerender(sessionFor("net-1", handle, nextFetch));
  }
  await settle();

  expect(clients()).toHaveLength(1);
  expect(clients()[0]?.observations.map(({ closed }) => closed)).toEqual([
    false,
  ]);
  expect(page.assistant()?.session).toBe(assistant.session);

  await clients()[0]?.fetch?.("https://brunch.test/request");
  expect(fetches.at(-1)).toHaveBeenCalledWith(
    "https://brunch.test/request",
    undefined,
  );
  for (const earlier of fetches.slice(0, -1)) {
    expect(earlier).not.toHaveBeenCalled();
  }
});

test("a request from the session rejects once the host stops passing a fetch", async () => {
  const handle = handleFor("net-1");
  const hostFetch = vi.fn<typeof fetch>(async () => new Response());
  const page = renderProvider(sessionFor("net-1", handle, hostFetch));
  await assistantOf(page);
  const sessionFetch = clients()[0]?.fetch;
  if (sessionFetch === undefined) {
    throw new Error("The session's Flue client should have a fetch.");
  }

  page.rerender(sessionFor("net-1", handle, null));
  await expect(sessionFetch("https://brunch.test/request")).rejects.toThrow(
    "The Brunch session requires a host `fetch` for this request",
  );
  expect(hostFetch).not.toHaveBeenCalled();
  expect(clients()).toHaveLength(1);
});

// --- Where Brunch is shown -------------------------------------------------

test("Brunch is not shown while no content is mounted, and opens no client", async () => {
  const page = renderProvider(sessionFor("net-1", handleFor("net-1")), null);
  await settle();
  expect(page.lastState()?.shown).toBe(false);
  expect(page.assistant()).toBeNull();
  expect(clients()).toHaveLength(0);
});

test("content on the session's document shows Brunch, and on another document's editor does not", () => {
  const handle = handleFor("net-1");
  const page = renderProvider(sessionFor("net-1", handle));
  expect(page.lastState()?.shown).toBe(true);

  page.rerender(sessionFor("net-2", handleFor("net-2")), handle);
  expect(page.lastState()?.shown).toBe(false);
});

test("content on a handle that is not the session's editor does not show Brunch", () => {
  const page = renderProvider(
    sessionFor("net-1", handleFor("net-1")),
    handleFor("elsewhere"),
  );
  expect(page.lastState()?.shown).toBe(false);
});

test("content mounted before its session shows Brunch once the session arrives", () => {
  const handle = handleFor("net-1");
  const page = renderProvider(null, handle);
  expect(page.lastState()?.shown).toBe(false);

  page.rerender(sessionFor("net-1", handle));
  expect(page.lastState()?.shown).toBe(true);
});

test("the context carries the session's assistant once content is shown, and none after the session ends; the children stay with no Voice", async () => {
  const handle = handleFor("net-1");
  const page = renderProvider(sessionFor("net-1", handle));
  await assistantOf(page);

  page.rerender(null, handle);
  expect(page.assistant()).toBeNull();
  expect(page.lastState()).toEqual({ shown: false, openAIVoiceConfig: null });
  await settle();
  expect(clients()[0]?.observations.every(({ closed }) => closed)).toBe(true);
});

// --- Which inputs replace the session ------------------------------------

describe("a change that replaces the session publishes none of the previous assistant", () => {
  test.each<{
    input: string;
    change: (before: BrunchProviderSession) => BrunchProviderSession;
  }>([
    {
      input: "document",
      change: (before) => ({
        ...before,
        openDocument: {
          documentId: "net-2",
          editor: before.openDocument?.editor ?? null,
        },
      }),
    },
    {
      input: "actor",
      change: (before) => ({ ...before, actorKey: "other-owner" }),
    },
    {
      input: "actor header",
      change: (before) => ({ ...before, legacyActorHeader: true }),
    },
    {
      input: "endpoint",
      change: (before) => ({
        ...before,
        chatEndpoint: "/agents/petrinaut-next",
      }),
    },
    {
      input: "conversation",
      change: (before) => ({
        ...before,
        conversationPointer: recordingPointer("net-1:other"),
      }),
    },
  ])(
    "a different $input alone: no consumer renders or runs an effect with the previous assistant, and the previous session ends",
    async ({ change }) => {
      const before = sessionFor("net-1", handleFor("net-1"));
      const after = change(before);
      const page = renderProvider(before);
      const previous = await assistantOf(page);

      page.rerender(after);
      await waitFor(() => {
        const latest = page.seen.at(-1);
        expect(latest?.session).toBe(after);
        expect(latest?.assistant).toBeTruthy();
        expect(latest?.assistant).not.toBe(previous);
      });

      expect(
        page.seen
          .filter(
            ({ session, assistant }) =>
              session === after && assistant === previous,
          )
          .map(({ phase }) => phase),
      ).toEqual([]);
      expect(page.assistant()?.session).not.toBe(previous.session);
      // The previous session's observation is closed; the new one is live.
      expect(clients()).toHaveLength(2);
      expect(clients()[0]?.observations.every(({ closed }) => closed)).toBe(
        true,
      );
      expect(clients()[1]?.observations.map(({ closed }) => closed)).toEqual([
        false,
      ]);
    },
  );

  test("a fresh conversation after Clear: no consumer renders or runs an effect with the previous assistant", async () => {
    const pointer = recordingPointer(null);
    const session = sessionFor("net-1", handleFor("net-1"), undefined, pointer);
    const page = renderProvider(session);
    const previous = await assistantOf(page);
    const from = page.seen.length;

    act(() => {
      previous.onClearMessages?.();
    });
    await waitFor(() => {
      expect(page.assistant()).toBeTruthy();
      expect(page.assistant()).not.toBe(previous);
    });

    expect(pointer.replace).toHaveBeenCalledOnce();
    const [nextId] = pointer.replace.mock.calls[0] ?? [];
    expect(nextId).toMatch(
      new RegExp(`^${firstConversationOf("net-1")}:`, "u"),
    );
    expect(page.assistant()?.conversationId).toBe(
      brunchEvaluationConversationIdFrom(nextId ?? ""),
    );
    // No commit after Clear shows the previous conversation's assistant.
    expect(
      page.seen.slice(from).filter(({ assistant }) => assistant === previous),
    ).toEqual([]);
    expect(clients()).toHaveLength(2);
    expect(clients()[0]?.observations.every(({ closed }) => closed)).toBe(true);
  });

  test.each<{
    input: string;
    change: (before: BrunchProviderSession) => BrunchProviderSession;
  }>([
    {
      input: "actor",
      change: (before) => ({ ...before, actorKey: "other-owner" }),
    },
    {
      input: "actor header",
      change: (before) => ({ ...before, legacyActorHeader: true }),
    },
    {
      input: "endpoint",
      change: (before) => ({
        ...before,
        chatEndpoint: "/agents/petrinaut-next",
      }),
    },
  ])(
    "a different $input starts afresh: the conversation Clear picked is forgotten",
    async ({ change }) => {
      const before = sessionFor("net-1", handleFor("net-1"));
      const page = renderProvider(before);
      const first = await assistantOf(page);
      act(() => {
        first.onClearMessages?.();
      });
      await waitFor(() =>
        expect(page.assistant()?.conversationId).not.toBe(first.conversationId),
      );

      page.rerender(change(before));
      await waitFor(() =>
        expect(page.assistant()?.conversationId).toBe(first.conversationId),
      );
      // Standing consent belongs to the session's own approval coordinator,
      // which `openSession` creates per session: a new client is a new one.
      // Its end with the editor is witnessed in
      // `tests/petrinaut-brunch-integration/src/local-storage-demo-app.session-lifetime.integration.test.tsx`
      // ("standing consent ends with its editor").
      expect(clients()).toHaveLength(3);
    },
  );
});

test("another open document on the same editor: back on the first, its conversation is the one Clear picked", async () => {
  const before = sessionFor("net-1", handleFor("net-1"));
  const page = renderProvider(before);
  const first = await assistantOf(page);
  act(() => {
    first.onClearMessages?.();
  });
  await waitFor(() =>
    expect(page.assistant()?.conversationId).not.toBe(first.conversationId),
  );
  const clearedId = page.assistant()?.conversationId;

  page.rerender({
    ...before,
    openDocument: {
      documentId: "net-2",
      editor: before.openDocument?.editor ?? null,
    },
  });
  await waitFor(() =>
    expect(page.assistant()?.conversationId).toBe(
      brunchEvaluationConversationIdFrom(firstConversationOf("net-2")),
    ),
  );
  page.rerender(before);
  await waitFor(() => expect(page.assistant()?.conversationId).toBe(clearedId));
});

// --- A saved version's handle and its context ----------------------------

test("a saved version's handle on the same document keeps Brunch shown and the conversation Clear picked, and ends the old editor's session", async () => {
  const first = handleFor();
  const before = sessionFor("web~net", first);
  const page = renderProvider(before);
  const initial = await assistantOf(page);
  act(() => {
    initial.onClearMessages?.();
  });
  await waitFor(() =>
    expect(page.assistant()?.conversationId).not.toBe(initial.conversationId),
  );
  const cleared = await assistantOf(page);
  await waitFor(() => expect(clients()).toHaveLength(2));
  const clearedUrl = clients()[1]?.url;
  const shownFrom = page.states.length - 1;
  expect(page.lastState()?.shown).toBe(true);

  const second = handleFor();
  expect(second.id).not.toBe(first.id);
  page.rerender({
    ...before,
    openDocument: {
      documentId: "web~net",
      editor: { handle: second, readTitle: () => "Net" },
    },
  });
  await waitFor(() => expect(clients()).toHaveLength(3));
  await waitFor(() => expect(page.assistant()).toBeTruthy());

  expect(page.states.slice(shownFrom).map(({ shown }) => shown)).not.toContain(
    false,
  );
  expect(page.assistant()?.conversationId).toBe(cleared.conversationId);
  expect(page.assistant()?.session).not.toBe(cleared.session);
  // The same conversation, on a client of the new editor's own.
  expect(clients()[2]?.url).toBe(clearedUrl);
  expect(clients()[1]?.observations.every(({ closed }) => closed)).toBe(true);
  expect(clients()[2]?.observations.map(({ closed }) => closed)).toEqual([
    false,
  ]);
});

test("a session that arrives after its content stays shown across a saved version's handle", async () => {
  const first = handleFor();
  const page = renderProvider(null, first);
  page.rerender(sessionFor("web~net", first));
  await assistantOf(page);
  const shownFrom = page.states.length - 1;
  expect(page.lastState()?.shown).toBe(true);

  page.rerender(sessionFor("web~net", handleFor()));
  await waitFor(() => expect(clients()).toHaveLength(2));
  await assistantOf(page);
  expect(page.states.slice(shownFrom).map(({ shown }) => shown)).not.toContain(
    false,
  );
});

test("a version load's context alone, on the same handle, keeps the session and its client", async () => {
  const handle = handleFor("net-1");
  const before = sessionFor("net-1", handle);
  const page = renderProvider(before);
  const assistant = await assistantOf(page);

  page.rerender({
    ...before,
    versionLoad: {
      id: "version-2",
      decisionTime: "2026-11-16T00:00:00.000Z",
    },
  });
  await settle();
  expect(page.assistant()?.session).toBe(assistant.session);
  expect(page.assistant()?.conversationId).toBe(assistant.conversationId);
  expect(clients()).toHaveLength(1);
  expect(clients()[0]?.observations.map(({ closed }) => closed)).toEqual([
    false,
  ]);
});

// --- The host's pointer --------------------------------------------------

describe("a pointer that catches up with the session's conversation", () => {
  /** Stands where the editor's chat panel sits, and reports each mount. */
  const Panel = ({ onMount }: { onMount: () => void }) => {
    useEffect(() => {
      onMount();
    }, [onMount]);
    return null;
  };

  const renderWithPanel = (session: BrunchProviderSession) => {
    const seen: (BrunchPanelConfig | null | undefined)[] = [];
    const onPanelMount = vi.fn<() => void>();
    const Probe = () => {
      const assistant = use(BrunchAssistantContext)?.assistant;
      seen.push(assistant);
      useLayoutEffect(() => {
        seen.push(assistant);
      });
      useEffect(() => {
        seen.push(assistant);
      });
      return assistant ? <Panel onMount={onPanelMount} /> : null;
    };
    const handle = sessionHandleOf(session);
    const element = (next: BrunchProviderSession) => (
      <ErrorTracker>
        <BrunchProvider session={next}>
          <BrunchContent handle={handle} />
          <Probe />
        </BrunchProvider>
      </ErrorTracker>
    );
    const view = render(element(session));
    return {
      seen,
      latest: () => seen.at(-1),
      panelMounts: () => onPanelMount.mock.calls.length,
      rerender: (next: BrunchProviderSession) => view.rerender(element(next)),
    };
  };

  test("the first conversation's id stored: the same assistant throughout, one panel mount, the same client", async () => {
    const pointer = recordingPointer(null);
    const before = sessionFor("net-1", handleFor("net-1"), undefined, pointer);
    const page = renderWithPanel(before);
    await waitFor(() => expect(page.latest()).toBeTruthy());
    const assistant = page.latest();
    const from = page.seen.length;
    const mountsBefore = page.panelMounts();

    page.rerender({
      ...before,
      conversationPointer: {
        ...pointer,
        conversationId: firstConversationOf("net-1"),
      },
    });
    await settle();

    expect(page.seen.slice(from).filter((seen) => seen !== assistant)).toEqual(
      [],
    );
    expect(page.panelMounts()).toBe(mountsBefore);
    expect(clients()).toHaveLength(1);
    expect(clients()[0]?.observations.map(({ closed }) => closed)).toEqual([
      false,
    ]);
  });

  test("the conversation Clear picked stored: the same assistant throughout, one panel mount, the same client", async () => {
    const pointer = recordingPointer(null);
    const before = sessionFor("net-1", handleFor("net-1"), undefined, pointer);
    const page = renderWithPanel(before);
    await waitFor(() => expect(page.latest()).toBeTruthy());
    const first = page.latest();
    act(() => {
      first?.onClearMessages?.();
    });
    await waitFor(() => {
      expect(page.latest()).toBeTruthy();
      expect(page.latest()).not.toBe(first);
      expect(clients()).toHaveLength(2);
    });
    const assistant = page.latest();
    const from = page.seen.length;
    const mountsBefore = page.panelMounts();
    const [nextId] = pointer.replace.mock.calls[0] ?? [];
    if (nextId === undefined) throw new Error("Clear stored no conversation.");

    page.rerender({
      ...before,
      conversationPointer: { ...pointer, conversationId: nextId },
    });
    await settle();

    expect(page.seen.slice(from).filter((seen) => seen !== assistant)).toEqual(
      [],
    );
    expect(page.panelMounts()).toBe(mountsBefore);
    expect(clients()).toHaveLength(2);
    expect(clients()[1]?.observations.map(({ closed }) => closed)).toEqual([
      false,
    ]);
  });
});

test("an ordinary send starts the pointer's conversation before it is admitted, and Clear replaces it once", async () => {
  const pointer = recordingPointer(null);
  const page = renderProvider(
    sessionFor("net-1", handleFor("net-1"), undefined, pointer),
  );
  const assistant = await assistantOf(page);

  const held = flue().holdNextSend();
  act(() => {
    assistant.session.source.actions.send({ text: "Hello Brunch" });
  });
  await waitFor(() => expect(flue().sends).toHaveLength(1));
  // Asked for, not yet admitted, and nothing in the record.
  expect(pointer.start.mock.calls).toEqual([[firstConversationOf("net-1")]]);
  expect(flue().recordAt(clients()[0]?.url ?? "")).toBeUndefined();
  await act(async () => held.release());
  await settle();
  expect(pointer.start).toHaveBeenCalledOnce();
  expect(pointer.replace).not.toHaveBeenCalled();

  act(() => {
    page.assistant()?.onClearMessages?.();
  });
  await waitFor(() =>
    expect(page.assistant()?.conversationId).not.toBe(assistant.conversationId),
  );
  expect(pointer.replace).toHaveBeenCalledOnce();
  expect(pointer.start).toHaveBeenCalledOnce();
});

test("a send admitted after its document was left starts no pointer of the next document", async () => {
  const first = recordingPointer(null);
  const second = recordingPointer(null);
  const handle = handleFor("net-1");
  const page = renderProvider(sessionFor("net-1", handle, undefined, first));
  const assistant = await assistantOf(page);

  const held = flue().holdNextSend();
  act(() => {
    assistant.session.source.actions.send({ text: "Hello Brunch" });
  });
  await waitFor(() => expect(flue().sends).toHaveLength(1));
  expect(first.start).toHaveBeenCalledOnce();

  const nextHandle = handleFor("net-2");
  page.rerender(sessionFor("net-2", nextHandle, undefined, second));
  await waitFor(() =>
    expect(page.assistant()?.conversationId).toBe(
      brunchEvaluationConversationIdFrom(firstConversationOf("net-2")),
    ),
  );
  await act(async () => held.release());
  await settle();
  await settle();

  expect(second.start).not.toHaveBeenCalled();
  expect(first.start).toHaveBeenCalledOnce();
  expect(first.replace).not.toHaveBeenCalled();
  expect(second.replace).not.toHaveBeenCalled();
});

test("an unresolved pointer opens no session until it resolves", async () => {
  const handle = handleFor("net-1");
  const before = sessionFor(
    "net-1",
    handle,
    undefined,
    recordingPointer(undefined),
  );
  const page = renderProvider(before);
  await settle();
  expect(page.lastState()?.shown).toBe(true);
  expect(page.assistant()).toBeNull();
  expect(clients()).toHaveLength(0);

  page.rerender({ ...before, conversationPointer: recordingPointer(null) });
  const assistant = await assistantOf(page);
  expect(assistant.conversationId).toBe(
    brunchEvaluationConversationIdFrom(firstConversationOf("net-1")),
  );
  expect(clients()).toHaveLength(1);
});

// --- Leaving ---------------------------------------------------------------

test("a different actor stops the leaving session's running turn through its own client", async () => {
  const handle = handleFor("net-1");
  const before = sessionFor("net-1", handle);
  const page = renderProvider(before);
  const assistant = await assistantOf(page);
  act(() => {
    assistant.session.source.actions.send({ text: "Hello Brunch" });
  });
  await waitFor(() => expect(flue().sends).toHaveLength(1));
  const url = clients()[0]?.url ?? "";
  // The turn is admitted and its reply runs: the record shows it unsettled.
  await act(async () => {
    flue().publish(url, {
      conversationId: assistant.conversationId ?? "",
      settlements: [],
      messages: [
        {
          id: "user-running",
          role: "user",
          purpose: "user",
          display: "visible",
          submissionId: "submission-1",
          parts: [{ type: "text", text: "Hello Brunch", state: "done" }],
        },
      ],
    } satisfies FlueConversationState);
  });
  await settle();
  expect(clients()[0]?.aborts).toBe(0);

  page.rerender({ ...before, actorKey: "other-owner" });
  await waitFor(() => expect(clients()).toHaveLength(2));
  await waitFor(() => expect(clients()[0]?.aborts).toBe(1));
  expect(clients()[1]?.aborts).toBe(0);
});
