/** @vitest-environment jsdom */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { use, useEffect, useLayoutEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  createJsonDocHandle,
  type PetrinautDocHandle,
} from "@hashintel/petrinaut-core";
import { ErrorTrackerContext } from "@hashintel/petrinaut/react";

import { ordinaryConstructionConversationIdFrom } from "../../hosts/petrinaut/brunch-conversation-id";
import {
  BrunchProvider,
  type BrunchProviderSession,
  type BrunchProviderState,
} from "./brunch-provider";
import { BrunchAssistantContext } from "./editor-api-plugin";

import type { BrunchPanelConversationTracker } from "../../legacy-use-chat/chat-transport";
import type { PetrinautAiAssistant } from "./petrinaut";

const flueClients = vi.hoisted(
  () =>
    [] as {
      readonly fetch: typeof fetch | undefined;
      readonly abort: () => Promise<{ aborted: boolean }>;
    }[],
);
const panelSessions = vi.hoisted(
  () =>
    [] as {
      readonly client: unknown;
      readonly tracker: BrunchPanelConversationTracker;
    }[],
);

vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (options: { fetch?: typeof fetch }) => {
    const abort = vi.fn(async () => ({ aborted: true }));
    flueClients.push({ fetch: options.fetch, abort });
    return {
      abort,
      observe: () => ({
        close: () => {},
        getSnapshot: () => ({ phase: "absent" }),
        refresh: () => {},
        subscribe: () => () => {},
      }),
    };
  },
}));
vi.mock("../../legacy-use-chat/chat-transport", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../legacy-use-chat/chat-transport")
    >();
  return {
    ...actual,
    createBrunchPanelTransport: (
      ...args: Parameters<typeof actual.createBrunchPanelTransport>
    ) => {
      panelSessions.push({ client: args[0], tracker: args[1] });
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
const handleFor = (id?: string) =>
  createJsonDocHandle({
    ...(id === undefined ? {} : { id }),
    initial: structuredClone(emptyDefinition),
  });

/** Brunch's panel content as the editor mounts it: it marks Brunch shown on its handle. */
const BrunchContent = ({ handle }: { handle: PetrinautDocHandle }) => {
  const show = use(BrunchAssistantContext)?.show;
  useLayoutEffect(() => show?.(handle.id), [show, handle.id]);
  return null;
};

const sessionFor = (
  documentId: string,
  handle: PetrinautDocHandle,
  fetch?: typeof globalThis.fetch,
): BrunchProviderSession => ({
  actorKey: "test-owner",
  chatEndpoint: "/agents/petrinaut",
  ...(fetch === undefined ? {} : { fetch }),
  openDocument: { documentId, editor: { handle, readTitle: () => "Net" } },
  conversationPointer: {
    conversationId: null,
    start: () => {},
    replace: () => {},
  },
  voice: { enabled: false, realtime: false },
  interviewBudget: { enabled: false, level: "off", setLevel: () => {} },
  words: { enabled: false },
});

const sessionHandleOf = (session: BrunchProviderSession) => {
  const handle = session.openDocument?.editor?.handle;
  if (handle === undefined) throw new Error("The session has no editor.");
  return handle;
};

const states: BrunchProviderState[] = [];
const ErrorTracker = ({ children }: { children: ReactNode }) => (
  <ErrorTrackerContext value={{ captureException: () => {} }}>
    {children}
  </ErrorTrackerContext>
);
const element = (
  session: BrunchProviderSession | null,
  contentHandle: PetrinautDocHandle | null,
) => (
  <ErrorTracker>
    <BrunchProvider session={session}>
      {(state) => {
        states.push(state);
        return contentHandle === null ? null : (
          <BrunchContent handle={contentHandle} />
        );
      }}
    </BrunchProvider>
  </ErrorTracker>
);
const lastState = () => states.at(-1);

beforeEach(() => {
  flueClients.length = 0;
  panelSessions.length = 0;
  states.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => Response.json({ available: false })),
  );
});
afterEach(async () => {
  cleanup();
  // Each Flue client is created once its conversation's instance id resolves,
  // after the render that asked for it; settle them before the next test counts.
  await Promise.allSettled(panelSessions.map(({ client }) => client));
  vi.unstubAllGlobals();
});

test("a new fetch on every render keeps the session's client and tracker, and requests go through the latest", async () => {
  const handle = handleFor("net-1");
  const firstFetch = vi.fn<typeof fetch>(async () => new Response());
  const view = render(element(sessionFor("net-1", handle, firstFetch), handle));
  await waitFor(() => expect(flueClients).toHaveLength(1));
  const [built] = panelSessions;

  const fetches = [firstFetch];
  for (let i = 0; i < 3; i++) {
    const nextFetch = vi.fn<typeof fetch>(async () => new Response());
    fetches.push(nextFetch);
    view.rerender(element(sessionFor("net-1", handle, nextFetch), handle));
  }
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

  expect(flueClients).toHaveLength(1);
  for (const session of panelSessions) {
    expect(session.tracker).toBe(built?.tracker);
    expect(session.client).toBe(built?.client);
  }

  await flueClients[0]?.fetch?.("https://brunch.test/request");
  const latestFetch = fetches.at(-1);
  expect(latestFetch).toHaveBeenCalledWith("https://brunch.test/request");
  for (const earlier of fetches.slice(0, -1)) {
    expect(earlier).not.toHaveBeenCalled();
  }
});

test("a request from the earlier session rejects once the host stops passing a fetch", async () => {
  const handle = handleFor("net-1");
  const hostFetch = vi.fn<typeof fetch>(async () => new Response());
  const view = render(element(sessionFor("net-1", handle, hostFetch), handle));
  await waitFor(() => expect(flueClients).toHaveLength(1));
  const earlierFetch = flueClients[0]?.fetch;
  if (earlierFetch === undefined) {
    throw new Error("The session's Flue client should have a fetch.");
  }

  view.rerender(element(sessionFor("net-1", handle), handle));
  await expect(earlierFetch("https://brunch.test/request")).rejects.toThrow(
    "The Brunch session requires a host `fetch` for this request",
  );
  expect(hostFetch).not.toHaveBeenCalled();
});

test("Brunch is not shown while no content is mounted", () => {
  const handle = handleFor("net-1");
  render(element(sessionFor("net-1", handle), null));
  expect(lastState()?.shown).toBe(false);
});

test("content on the session's document shows Brunch, and another document does not", () => {
  const handle = handleFor("net-1");
  const view = render(element(sessionFor("net-1", handle), handle));
  expect(lastState()?.shown).toBe(true);

  view.rerender(element(sessionFor("net-2", handleFor("net-2")), handle));
  expect(lastState()?.shown).toBe(false);
});

test("a version load swaps the handle on the same document, keeping Brunch shown and its client", async () => {
  const first = handleFor();
  const view = render(element(sessionFor("web~net", first), first));
  await waitFor(() => expect(flueClients).toHaveLength(1));
  const shownFrom = states.length - 1;
  expect(lastState()?.shown).toBe(true);

  const second = handleFor();
  expect(second.id).not.toBe(first.id);
  view.rerender(element(sessionFor("web~net", second), second));
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

  expect(states.slice(shownFrom).map(({ shown }) => shown)).not.toContain(
    false,
  );
  expect(flueClients).toHaveLength(1);
});

test("the context carries the session's assistant once content is shown, and none after the session ends", async () => {
  const handle = handleFor("net-1");
  const assistants: unknown[] = [];
  const AssistantProbe = () => {
    assistants.push(use(BrunchAssistantContext)?.assistant);
    return null;
  };
  const withProbe = (session: BrunchProviderSession | null) => (
    <ErrorTracker>
      <BrunchProvider session={session}>
        <BrunchContent handle={handle} />
        <AssistantProbe />
      </BrunchProvider>
    </ErrorTracker>
  );
  const view = render(withProbe(sessionFor("net-1", handle)));
  await waitFor(() => expect(assistants.at(-1)).toBeTruthy());

  view.rerender(withProbe(null));
  expect(assistants.at(-1)).toBeNull();
});

test("no commit pairs the next net's editor with the previous net's assistant", async () => {
  const first = handleFor("net-1");
  const second = handleFor("net-2");
  const commits: { handleId: string; assistant: unknown }[] = [];
  /** Records what the context holds in every commit, as an editor plugin's effects would see it. */
  const CommitProbe = ({ handle }: { handle: PetrinautDocHandle }) => {
    const assistant = use(BrunchAssistantContext)?.assistant;
    useLayoutEffect(() => {
      commits.push({ handleId: handle.id, assistant });
    });
    return null;
  };
  const withProbe = (documentId: string, handle: PetrinautDocHandle) => (
    <ErrorTracker>
      <BrunchProvider session={sessionFor(documentId, handle)}>
        <BrunchContent handle={handle} />
        <CommitProbe handle={handle} />
      </BrunchProvider>
    </ErrorTracker>
  );

  const view = render(withProbe("net-1", first));
  await waitFor(() => expect(commits.at(-1)?.assistant).toBeTruthy());
  const firstAssistant = commits.at(-1)?.assistant;

  view.rerender(withProbe("net-2", second));
  await waitFor(() => expect(commits.at(-1)?.assistant).toBeTruthy());

  const secondCommits = commits.filter(
    ({ handleId }) => handleId === second.id,
  );
  expect(secondCommits.length).toBeGreaterThan(0);
  for (const { assistant } of secondCommits) {
    expect(assistant).not.toBe(firstAssistant);
  }
});

describe("a new session on the same document and editor", () => {
  const voiceConfig = { available: true, connectionTimeoutMs: 5_000 };

  const switchSessions = async (
    before: BrunchProviderSession,
    after: BrunchProviderSession,
  ) => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => Response.json(voiceConfig)),
    );
    const commits: {
      session: BrunchProviderSession;
      assistant: unknown;
      voice: unknown;
    }[] = [];
    const CommitProbe = ({
      session,
      voice,
    }: {
      session: BrunchProviderSession;
      voice: unknown;
    }) => {
      const assistant = use(BrunchAssistantContext)?.assistant;
      useLayoutEffect(() => {
        commits.push({ session, assistant, voice });
      });
      return null;
    };
    const handle = sessionHandleOf(before);
    const withProbe = (session: BrunchProviderSession) => (
      <ErrorTracker>
        <BrunchProvider session={session}>
          {(state) => (
            <>
              <BrunchContent handle={handle} />
              <CommitProbe session={session} voice={state.openAIVoiceConfig} />
            </>
          )}
        </BrunchProvider>
      </ErrorTracker>
    );

    const view = render(withProbe(before));
    await waitFor(() => {
      expect(commits.at(-1)?.assistant).toBeTruthy();
      expect(commits.at(-1)?.voice).toEqual(voiceConfig);
    });
    const previous = commits.at(-1);

    view.rerender(withProbe(after));
    await waitFor(() => expect(commits.at(-1)?.assistant).toBeTruthy());

    return {
      previousAssistant: previous?.assistant,
      afterCommits: commits.filter(({ session }) => session === after),
    };
  };

  test("a different actor gets none of the previous actor's assistant or Voice", async () => {
    const handle = handleFor("net-1");
    const before = sessionFor("net-1", handle);
    const { previousAssistant, afterCommits } = await switchSessions(before, {
      ...before,
      actorKey: "other-owner",
    });
    expect(afterCommits[0]).toMatchObject({
      assistant: null,
      voice: undefined,
    });
    for (const { assistant } of afterCommits) {
      expect(assistant).not.toBe(previousAssistant);
    }
  });

  const otherPointer = (conversationId: string) => ({
    conversationId,
    start: () => {},
    replace: () => {},
  });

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
        conversationPointer: otherPointer("net-1:other"),
      }),
    },
  ])(
    "a different $input alone: no consumer renders or runs an effect with the previous assistant",
    async ({ change }) => {
      const handle = handleFor("net-1");
      const before = sessionFor("net-1", handle);
      const after = change(before);
      const seen: {
        session: BrunchProviderSession;
        phase: "render" | "layout" | "passive";
        assistant: unknown;
      }[] = [];
      /** Records what a consumer of the context sees in each phase of each commit. */
      const PhaseProbe = ({ session }: { session: BrunchProviderSession }) => {
        const assistant = use(BrunchAssistantContext)?.assistant;
        seen.push({ session, phase: "render", assistant });
        useLayoutEffect(() => {
          seen.push({ session, phase: "layout", assistant });
        });
        useEffect(() => {
          seen.push({ session, phase: "passive", assistant });
        });
        return null;
      };
      const withProbe = (session: BrunchProviderSession) => (
        <ErrorTracker>
          <BrunchProvider session={session}>
            <BrunchContent handle={handle} />
            <PhaseProbe session={session} />
          </BrunchProvider>
        </ErrorTracker>
      );

      const view = render(withProbe(before));
      await waitFor(() => expect(seen.at(-1)?.assistant).toBeTruthy());
      const previousAssistant = seen.at(-1)?.assistant;

      view.rerender(withProbe(after));
      await waitFor(() => {
        const latest = seen.at(-1);
        expect(latest?.session).toBe(after);
        expect(latest?.assistant).toBeTruthy();
        expect(latest?.assistant).not.toBe(previousAssistant);
      });

      expect(
        seen
          .filter(
            ({ session, assistant }) =>
              session === after && assistant === previousAssistant,
          )
          .map(({ phase }) => phase),
      ).toEqual([]);
    },
  );

  test("a fresh conversation after Clear: no consumer renders or runs an effect with the previous assistant", async () => {
    const handle = handleFor("net-1");
    const session = sessionFor("net-1", handle);
    const seen: {
      cleared: boolean;
      assistant: PetrinautAiAssistant | null | undefined;
    }[] = [];
    let cleared = false;
    const PhaseProbe = () => {
      const assistant = use(BrunchAssistantContext)?.assistant;
      seen.push({ cleared, assistant });
      useLayoutEffect(() => {
        seen.push({ cleared, assistant });
      });
      useEffect(() => {
        seen.push({ cleared, assistant });
      });
      return null;
    };
    render(
      <ErrorTracker>
        <BrunchProvider session={session}>
          <BrunchContent handle={handle} />
          <PhaseProbe />
        </BrunchProvider>
      </ErrorTracker>,
    );
    await waitFor(() => expect(seen.at(-1)?.assistant).toBeTruthy());
    const previousAssistant = seen.at(-1)?.assistant;

    act(() => {
      cleared = true;
      previousAssistant?.onClearMessages?.();
    });
    await waitFor(() => {
      expect(seen.at(-1)?.assistant).toBeTruthy();
      expect(seen.at(-1)?.assistant).not.toBe(previousAssistant);
    });

    expect(
      seen.filter(
        (entry) => entry.cleared && entry.assistant === previousAssistant,
      ),
    ).toEqual([]);
  });

  test("a different endpoint gets none of the previous endpoint's assistant or Voice", async () => {
    const handle = handleFor("net-1");
    const before = sessionFor("net-1", handle);
    const { previousAssistant, afterCommits } = await switchSessions(before, {
      ...before,
      chatEndpoint: "/agents/petrinaut-next",
    });
    expect(afterCommits[0]).toMatchObject({
      assistant: null,
      voice: undefined,
    });
    for (const { assistant } of afterCommits) {
      expect(assistant).not.toBe(previousAssistant);
    }
  });
});

test("a session that arrives after its content keeps Brunch shown and its client across a version load", async () => {
  const first = handleFor();
  const view = render(element(null, first));
  view.rerender(element(sessionFor("web~net", first), first));
  await waitFor(() => expect(flueClients).toHaveLength(1));
  const shownFrom = states.length - 1;
  expect(lastState()?.shown).toBe(true);

  const second = handleFor();
  view.rerender(element(sessionFor("web~net", second), second));
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

  expect(states.slice(shownFrom).map(({ shown }) => shown)).not.toContain(
    false,
  );
  expect(flueClients).toHaveLength(1);
});

test("content on a handle that is not the session's editor does not show Brunch", () => {
  const sessionHandle = handleFor("net-1");
  render(element(sessionFor("net-1", sessionHandle), handleFor("elsewhere")));
  expect(lastState()?.shown).toBe(false);
});

test("content mounted before its session shows Brunch once the session arrives", () => {
  const handle = handleFor("net-1");
  const view = render(element(null, handle));
  expect(lastState()?.shown).toBe(false);

  view.rerender(element(sessionFor("net-1", handle), handle));
  expect(lastState()?.shown).toBe(true);
});

test("no session leaves the children mounted with no assistant and no Voice", () => {
  const handle = handleFor("net-1");
  const view = render(element(sessionFor("net-1", handle), handle));
  view.rerender(element(null, handle));
  expect(lastState()).toEqual({ shown: false, openAIVoiceConfig: null });
});

/**
 * The session's own state, read through what it publishes: `toolApprovals`
 * is the binding's approval coordinator, which holds standing consent, and
 * `conversationId` after Clear is the fresh conversation the session picked
 * itself. A remounted session has a new coordinator and has forgotten Clear.
 */
describe("the session's own state", () => {
  const sessionStateProbe = (handle: PetrinautDocHandle) => {
    const assistants: (PetrinautAiAssistant | null | undefined)[] = [];
    const AssistantProbe = () => {
      assistants.push(use(BrunchAssistantContext)?.assistant);
      return null;
    };
    const withProbe = (session: BrunchProviderSession) => (
      <ErrorTracker>
        <BrunchProvider session={session}>
          <BrunchContent handle={handle} />
          <AssistantProbe />
        </BrunchProvider>
      </ErrorTracker>
    );
    const latest = () => assistants.at(-1);
    return { withProbe, latest };
  };

  /** Renders `before`, clears its chat and returns what the session then holds. */
  const clearedSession = async (before: BrunchProviderSession) => {
    const probe = sessionStateProbe(sessionHandleOf(before));
    const view = render(probe.withProbe(before));
    await waitFor(() => expect(probe.latest()?.toolApprovals).toBeTruthy());
    const first = probe.latest();
    act(() => {
      first?.onClearMessages?.();
    });
    await waitFor(() => {
      expect(probe.latest()?.conversationId).not.toBe(first?.conversationId);
      expect(probe.latest()?.toolApprovals).toBeTruthy();
    });
    return {
      ...probe,
      view,
      firstConversationId: first?.conversationId,
      cleared: probe.latest(),
    };
  };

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
    "a different $input starts the session afresh, with no standing approvals and no conversation Clear picked",
    async ({ change }) => {
      const before = sessionFor("net-1", handleFor("net-1"));
      const after = change(before);
      const { view, withProbe, latest, firstConversationId, cleared } =
        await clearedSession(before);

      view.rerender(withProbe(after));
      await waitFor(() => {
        expect(latest()?.toolApprovals).toBeTruthy();
        expect(latest()?.toolApprovals).not.toBe(cleared?.toolApprovals);
      });
      expect(latest()?.conversationId).toBe(firstConversationId);
    },
  );

  test("a version load keeps the session: its approvals and the conversation Clear picked", async () => {
    const before = sessionFor("net-1", handleFor("net-1"));
    const { view, withProbe, latest, cleared } = await clearedSession(before);
    const second = handleFor("net-1-loaded");
    const loaded: BrunchProviderSession = {
      ...before,
      openDocument: {
        documentId: "net-1",
        editor: { handle: second, readTitle: () => "Net" },
      },
    };

    view.rerender(withProbe(loaded));
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    expect(latest()?.toolApprovals).toBe(cleared?.toolApprovals);
    expect(latest()?.conversationId).toBe(cleared?.conversationId);
  });

  test("another open document keeps the session: back on the first, its conversation is the one Clear picked", async () => {
    const before = sessionFor("net-1", handleFor("net-1"));
    const { view, withProbe, latest, cleared } = await clearedSession(before);
    const elsewhere: BrunchProviderSession = {
      ...before,
      openDocument: {
        documentId: "net-2",
        editor: before.openDocument?.editor ?? null,
      },
    };

    view.rerender(withProbe(elsewhere));
    await waitFor(() =>
      expect(latest()?.conversationId).not.toBe(cleared?.conversationId),
    );
    view.rerender(withProbe(before));
    await waitFor(() =>
      expect(latest()?.conversationId).toBe(cleared?.conversationId),
    );
  });

  test("the host's pointer storing the conversation keeps the session, its client and its approvals", async () => {
    const handle = handleFor("net-1");
    const before = sessionFor("net-1", handle);
    const probe = sessionStateProbe(handle);
    const view = render(probe.withProbe(before));
    await waitFor(() => {
      expect(probe.latest()?.toolApprovals).toBeTruthy();
      expect(flueClients).toHaveLength(1);
    });
    const first = probe.latest();

    view.rerender(
      probe.withProbe({
        ...before,
        conversationPointer: {
          conversationId: ordinaryConstructionConversationIdFrom("net-1"),
          start: () => {},
          replace: () => {},
        },
      }),
    );
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    expect(probe.latest()?.toolApprovals).toBe(first?.toolApprovals);
    expect(probe.latest()?.conversationId).toBe(first?.conversationId);
    expect(flueClients).toHaveLength(1);
  });
});

/**
 * The host's pointer catching up with the conversation the session already
 * chose: it stores the document's first conversation once the first message
 * is sent, or the fresh one Clear picked. Nothing about the session changes,
 * so a consumer keeps the same assistant in every phase of every commit, and
 * the chat panel under it stays mounted.
 */
/** Stands where the editor's chat panel sits, and reports each mount. */
const Panel = ({ onMount }: { onMount: () => void }) => {
  useEffect(() => {
    onMount();
  }, [onMount]);
  return null;
};

describe("a pointer that catches up with the session's conversation", () => {
  const pointerCatchUp = (handle: PetrinautDocHandle) => {
    const seen: {
      phase: "render" | "layout" | "passive";
      assistant: PetrinautAiAssistant | null | undefined;
    }[] = [];
    const onPanelMount = vi.fn<() => void>();
    /** Records what a consumer sees, and renders a panel where the editor's chat sits. */
    const PhaseProbe = () => {
      const assistant = use(BrunchAssistantContext)?.assistant;
      seen.push({ phase: "render", assistant });
      useLayoutEffect(() => {
        seen.push({ phase: "layout", assistant });
      });
      useEffect(() => {
        seen.push({ phase: "passive", assistant });
      });
      return assistant ? <Panel onMount={onPanelMount} /> : null;
    };
    const withProbe = (session: BrunchProviderSession) => (
      <ErrorTracker>
        <BrunchProvider session={session}>
          <BrunchContent handle={handle} />
          <PhaseProbe />
        </BrunchProvider>
      </ErrorTracker>
    );
    return {
      withProbe,
      seen,
      latest: () => seen.at(-1)?.assistant,
      panelMounts: () => onPanelMount.mock.calls.length,
    };
  };

  const settle = () =>
    act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });

  test("the first conversation's id stored: the same assistant throughout, one panel mount, no new client", async () => {
    const handle = handleFor("net-1");
    const before = sessionFor("net-1", handle);
    const probe = pointerCatchUp(handle);
    const view = render(probe.withProbe(before));
    await waitFor(() => {
      expect(probe.latest()).toBeTruthy();
      expect(flueClients).toHaveLength(1);
    });
    const assistant = probe.latest();
    const tracker = panelSessions.at(-1)?.tracker;
    const from = probe.seen.length;
    const mountsBefore = probe.panelMounts();

    const pointer = before.conversationPointer;
    if (pointer === undefined) throw new Error("The session has no pointer.");
    view.rerender(
      probe.withProbe({
        ...before,
        conversationPointer: {
          conversationId: ordinaryConstructionConversationIdFrom("net-1"),
          start: pointer.start,
          replace: pointer.replace,
        },
      }),
    );
    await settle();

    expect(
      probe.seen.slice(from).filter((entry) => entry.assistant !== assistant),
    ).toEqual([]);
    expect(probe.panelMounts()).toBe(mountsBefore);
    expect(flueClients).toHaveLength(1);
    expect(panelSessions.at(-1)?.tracker).toBe(tracker);
  });

  test("the conversation Clear picked stored: the same assistant throughout, one panel mount, no new client", async () => {
    const handle = handleFor("net-1");
    const replaced: string[] = [];
    const pointer = {
      conversationId: null,
      start: () => {},
      replace: (conversationId: string) => {
        replaced.push(conversationId);
      },
    };
    const before: BrunchProviderSession = {
      ...sessionFor("net-1", handle),
      conversationPointer: pointer,
    };
    const probe = pointerCatchUp(handle);
    const view = render(probe.withProbe(before));
    await waitFor(() => expect(probe.latest()).toBeTruthy());
    const first = probe.latest();
    act(() => {
      first?.onClearMessages?.();
    });
    await waitFor(() => {
      expect(probe.latest()).toBeTruthy();
      expect(probe.latest()).not.toBe(first);
      expect(flueClients).toHaveLength(2);
    });
    const assistant = probe.latest();
    const tracker = panelSessions.at(-1)?.tracker;
    const from = probe.seen.length;
    const mountsBefore = probe.panelMounts();
    const [nextId] = replaced;
    if (nextId === undefined) throw new Error("Clear stored no conversation.");

    view.rerender(
      probe.withProbe({
        ...before,
        conversationPointer: { ...pointer, conversationId: nextId },
      }),
    );
    await settle();

    expect(
      probe.seen.slice(from).filter((entry) => entry.assistant !== assistant),
    ).toEqual([]);
    expect(probe.panelMounts()).toBe(mountsBefore);
    expect(flueClients).toHaveLength(2);
    expect(panelSessions.at(-1)?.tracker).toBe(tracker);
  });
});

test("a different actor stops the leaving session's running turn through its own client", async () => {
  const handle = handleFor("net-1");
  const before = sessionFor("net-1", handle);
  const view = render(element(before, handle));
  await waitFor(() => {
    expect(flueClients).toHaveLength(1);
    expect(panelSessions.length).toBeGreaterThan(0);
  });
  panelSessions.at(-1)?.tracker.recordAdmission({
    kind: "user",
    messageId: "message-running",
    admission: { submissionId: "running" },
  });

  view.rerender(element({ ...before, actorKey: "other-owner" }, handle));
  await waitFor(() => expect(flueClients).toHaveLength(2));
  await waitFor(() => expect(flueClients[0]?.abort).toHaveBeenCalledOnce());
  expect(flueClients[1]?.abort).not.toHaveBeenCalled();
});
