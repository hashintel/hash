/** @vitest-environment jsdom */
import { expect, test, vi } from "vitest";

import { canonicalContent } from "@hashintel/brunch-agent";

import { canonicalPetrinautClientToolNames } from "../tools/brunch-client-tools";
import { openSession } from "./open-session";

import type {
  AgentConversationObservationSnapshot,
  FlueClient,
  FlueConversationState,
} from "@flue/sdk";

/** Each Flue client the session builds, with the observation the test drives. */
const flueClients = vi.hoisted(
  () =>
    [] as {
      readonly url: string;
      readonly fetch: typeof fetch | undefined;
      readonly observe: (conversation: FlueConversationState) => void;
      readonly abort: ReturnType<typeof vi.fn>;
    }[],
);

vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (options: { url: string; fetch?: typeof fetch }) => {
    const listeners = new Set<() => void>();
    let snapshot: AgentConversationObservationSnapshot = {
      conversation: undefined,
      offset: undefined,
      phase: "absent",
      error: undefined,
    };
    const abort = vi.fn(async () => ({ aborted: true }));
    flueClients.push({
      url: options.url,
      fetch: options.fetch,
      observe: (conversation) => {
        snapshot = { ...snapshot, conversation, phase: "live" };
        for (const listener of listeners) listener();
      },
      abort,
    });
    return {
      url: options.url,
      observe: () => ({
        getSnapshot: () => snapshot,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        refresh: () => {},
        close: () => listeners.clear(),
      }),
      send: async () => ({
        streamUrl: `${options.url}/stream`,
        offset: "-1",
        submissionId: "submission-1",
        uid: "instance",
        deduplicated: false,
      }),
      abort,
    } as unknown as FlueClient;
  },
}));

const binding = { conversationId: "conversation-1", documentId: "document-1" };

/** A coordinator that holds each call until it is answered or closed. */
const fakeCoordinator = () => {
  const listeners = new Set<() => void>();
  const pending = new Map<
    string,
    (decision: { decision: "allow" | "deny" }) => void
  >();
  const refused = new Set<string>();
  const deniedByPerson = new Set<string>();
  let snapshot: ReadonlySet<string> = new Set();
  const notify = () => {
    snapshot = new Set(pending.keys());
    for (const listener of listeners) listener();
  };
  const settle = (toolCallId: string, decision: "allow" | "deny") => {
    const resolve = pending.get(toolCallId);
    if (resolve === undefined) return false;
    pending.delete(toolCallId);
    if (decision === "deny") refused.add(toolCallId);
    resolve({ decision });
    notify();
    return true;
  };
  const coordinator = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getPendingSnapshot: () => snapshot,
    approvalState: (toolCallId: string) =>
      pending.has(toolCallId)
        ? ("awaiting" as const)
        : refused.has(toolCallId)
          ? ("refused" as const)
          : null,
    refusedByPerson: (toolCallId: string) => deniedByPerson.has(toolCallId),
    resolve: (toolCallId: string, choice: string) => {
      if (!pending.has(toolCallId)) return false;
      if (choice === "reject-once") deniedByPerson.add(toolCallId);
      return settle(toolCallId, choice === "reject-once" ? "deny" : "allow");
    },
    close: vi.fn(() => {
      for (const toolCallId of pending.keys()) settle(toolCallId, "deny");
    }),
    request: (toolCallId: string, signal: AbortSignal) =>
      new Promise<{ decision: "allow" | "deny" }>((resolve) => {
        pending.set(toolCallId, resolve);
        signal.addEventListener("abort", () => settle(toolCallId, "deny"), {
          once: true,
        });
        notify();
      }),
  };
  return coordinator;
};

/** A session whose requests go through the `fetch` the test holds now. */
const sessionWith = async (
  hostFetch: { current: typeof fetch },
  overrides?: {
    readonly prepareInput?: () => void;
    readonly forgetCall?: (toolCallId: string) => void;
    readonly execute?: (call: { toolName: string }) => Promise<unknown>;
  },
) => {
  const coordinators: ReturnType<typeof fakeCoordinator>[] = [];
  const executed: string[] = [];
  const session = await openSession({
    connection: {
      actorKey: "owner",
      chatEndpoint: "http://brunch.test/agents/petrinaut",
      fetch: () => hostFetch.current,
    },
    binding,
    tools: { clientToolNames: canonicalPetrinautClientToolNames },
    editor: {
      metadataFor: () => undefined,
      prepareInput: overrides?.prepareInput ?? (() => {}),
      acceptsRevision: () => true,
      ...(overrides?.forgetCall === undefined
        ? {}
        : { forgetCall: overrides.forgetCall }),
      execute:
        overrides?.execute ??
        (async ({ toolName }) => {
          executed.push(toolName);
          return { applied: true };
        }),
    },
    approvals: {
      createCoordinator: () => {
        const coordinator = fakeCoordinator();
        coordinators.push(coordinator);
        return coordinator;
      },
      optionsFor: () => ["allow-once", "allow-always", "reject-once"],
      admissionFor:
        (coordinator) =>
        async ({ toolCallId, signal }) => {
          const { decision } = await coordinator.request(toolCallId, signal);
          return decision === "allow"
            ? { admitted: true }
            : { admitted: false, output: { applied: false } };
        },
    },
    restoreDraft: () => {},
    report: () => {},
  });
  const client = flueClients.at(-1);
  if (client === undefined) throw new Error("The session built no client.");
  return { session, client, coordinators, executed };
};

/** A fetch that answers a claim of `call-remove` and records every request. */
const serverFetch = (requests: string[]) =>
  vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init);
    requests.push(`${request.method} ${new URL(request.url).pathname}`);
    if (request.url.includes("/browser-calls/") && request.method === "GET") {
      return Response.json({
        capability: "capability-1",
        binding: canonicalContent(binding),
        toolName: "removePlace",
        input: { placeId: "place-1" },
      });
    }
    return new Response(null, { status: 404 });
  });

/** The record once this page's send was admitted, its reply waiting on a removal. */
const waitingOnRemoval: FlueConversationState = {
  conversationId: binding.conversationId,
  messages: [
    {
      id: "user-1",
      role: "user",
      purpose: "user",
      display: "visible",
      submissionId: "submission-1",
      parts: [{ type: "text", text: "Remove the place.", state: "done" }],
    },
    {
      id: "reply-1",
      role: "assistant",
      purpose: "assistant",
      display: "visible",
      submissionId: "submission-1",
      parts: [
        {
          type: "dynamic-tool",
          toolCallId: "call-remove",
          toolName: "removePlace",
          state: "input-available",
          input: { placeId: "place-1" },
        },
      ],
    },
  ],
  settlements: [],
};

test("requests go through the latest fetch the host gave, on one client", async () => {
  const first = vi.fn<typeof fetch>(async () => new Response("first"));
  const latest = vi.fn<typeof fetch>(async () => new Response("latest"));
  const hostFetch = { current: first };
  const { session, client } = await sessionWith(hostFetch);
  const clientCount = flueClients.length;

  hostFetch.current = latest;
  const response = await client.fetch?.("http://brunch.test/request");
  expect(await response?.text()).toBe("latest");
  expect(first).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledOnce();
  expect(flueClients).toHaveLength(clientCount);
  session.end();
});

test("ending the session leaves it: its reply is stopped, the store closes, and an approval it waits on settles as stopped", async () => {
  const firstRequests: string[] = [];
  const latestRequests: string[] = [];
  const hostFetch = { current: serverFetch(firstRequests) };
  const { session, client, coordinators, executed } =
    await sessionWith(hostFetch);
  const [coordinator] = coordinators;
  // The browser call's claim goes through the host's newer `fetch`.
  hostFetch.current = serverFetch(latestRequests);

  session.source.actions.send({ text: "Remove the place." });
  await vi.waitFor(() =>
    expect(session.source.getView().messages).toEqual([
      expect.objectContaining({ sendState: "sending" }),
    ]),
  );
  // The admission lands, then the record shows the call.
  await new Promise((resolve) => setTimeout(resolve, 0));
  client.observe(waitingOnRemoval);
  await vi.waitFor(() =>
    expect(session.source.getView().calls).toEqual({
      "call-remove": {
        status: "awaiting-consent",
        approval: { options: ["allow-once", "allow-always", "reject-once"] },
      },
    }),
  );
  expect(firstRequests).toEqual([]);
  expect(latestRequests).toContain(
    `GET ${new URL(`${client.url}/browser-calls/call-remove`).pathname}`,
  );

  const listener = vi.fn();
  session.source.subscribe(listener);
  session.end();
  const endedView = session.source.getView();
  listener.mockClear();

  expect(coordinator?.approvalState("call-remove")).toBe("refused");
  expect(coordinator?.getPendingSnapshot().size).toBe(0);
  expect(coordinator?.close).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(client.abort).toHaveBeenCalledOnce());
  // An answer after the end changes nothing, and nothing runs.
  session.source.actions.respondToApproval({
    toolCallId: "call-remove",
    kind: "allow-once",
  });
  client.observe({ ...waitingOnRemoval, settlements: [] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(executed).toEqual([]);
  // The store took in nothing after the end.
  expect(listener).not.toHaveBeenCalled();
  expect(session.source.getView()).toBe(endedView);
});

test("a call the person denies shows their refusal", async () => {
  const hostFetch = { current: serverFetch([]) };
  const { session, client, executed } = await sessionWith(hostFetch);

  session.source.actions.send({ text: "Remove the place." });
  await vi.waitFor(() =>
    expect(session.source.getView().messages).toEqual([
      expect.objectContaining({ sendState: "sending" }),
    ]),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  client.observe(waitingOnRemoval);
  await vi.waitFor(() =>
    expect(session.source.getView().calls["call-remove"]?.status).toBe(
      "awaiting-consent",
    ),
  );

  session.source.actions.respondToApproval({
    toolCallId: "call-remove",
    kind: "reject-once",
  });
  expect(session.source.getView().calls).toStrictEqual({
    "call-remove": { status: "ended", approved: false },
  });
  expect(executed).toEqual([]);
  session.end();
});

test("a call stopped by the session's end, before anyone answered, shows no refusal", async () => {
  const hostFetch = { current: serverFetch([]) };
  const { session, client } = await sessionWith(hostFetch);

  session.source.actions.send({ text: "Remove the place." });
  await vi.waitFor(() =>
    expect(session.source.getView().messages).toEqual([
      expect.objectContaining({ sendState: "sending" }),
    ]),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  client.observe(waitingOnRemoval);
  await vi.waitFor(() =>
    expect(session.source.getView().calls["call-remove"]?.status).toBe(
      "awaiting-consent",
    ),
  );

  session.end();
  expect(session.source.getView().calls).toStrictEqual({
    "call-remove": { status: "ended" },
  });
});

test("forgets a prepared browser call when execution fails", async () => {
  const hostFetch = { current: serverFetch([]) };
  const prepareInput = vi.fn();
  const forgetCall = vi.fn();
  const { session, client } = await sessionWith(hostFetch, {
    prepareInput,
    forgetCall,
    execute: async () => {
      throw new Error("Editor execution failed.");
    },
  });

  session.source.actions.send({ text: "Remove the place." });
  await vi.waitFor(() =>
    expect(session.source.getView().messages).toEqual([
      expect.objectContaining({ sendState: "sending" }),
    ]),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  client.observe(waitingOnRemoval);
  await vi.waitFor(() =>
    expect(session.source.getView().calls["call-remove"]?.status).toBe(
      "awaiting-consent",
    ),
  );

  session.source.actions.respondToApproval({
    toolCallId: "call-remove",
    kind: "allow-once",
  });
  await vi.waitFor(() => expect(prepareInput).toHaveBeenCalledOnce());
  await vi.waitFor(() =>
    expect(forgetCall).toHaveBeenCalledWith("call-remove"),
  );
  expect(forgetCall).toHaveBeenCalledOnce();
  session.end();
});
