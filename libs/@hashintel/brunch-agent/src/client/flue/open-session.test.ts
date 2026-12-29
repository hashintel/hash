/** @vitest-environment jsdom */
import { expect, test, vi } from "vitest";

import { brunchTools, canonicalContent } from "@hashintel/brunch-agent";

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
      observeCalls: number;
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
    const entry = {
      url: options.url,
      fetch: options.fetch,
      observe: (conversation: FlueConversationState) => {
        snapshot = { ...snapshot, conversation, phase: "live" };
        for (const listener of listeners) listener();
      },
      abort,
      observeCalls: 0,
    };
    flueClients.push(entry);
    return {
      url: options.url,
      observe: () => {
        entry.observeCalls += 1;
        return {
          getSnapshot: () => snapshot,
          subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          refresh: () => {},
          // As Flue's: once, it shows itself closed, then drops its listeners.
          close: () => {
            if (snapshot.phase === "closed") return;
            snapshot = { ...snapshot, phase: "closed" };
            for (const listener of listeners) listener();
            listeners.clear();
          },
        };
      },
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

test("a call the session ran is forgotten by the host that keeps its input, once it settles", async () => {
  const forgetCall = vi.fn();
  const hostFetch = { current: serverFetch([]) };
  const { session, client } = await sessionWith(hostFetch, { forgetCall });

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
  expect(forgetCall).not.toHaveBeenCalled();

  session.source.actions.respondToApproval({
    toolCallId: "call-remove",
    kind: "reject-once",
  });
  await vi.waitFor(() =>
    expect(forgetCall).toHaveBeenCalledExactlyOnceWith("call-remove"),
  );
  session.end();
});

test("the session's committed read is its own observation's record, and ends with the session", async () => {
  const hostFetch = { current: serverFetch([]) };
  const { session, client } = await sessionWith(hostFetch);
  const observations = flueClients.at(-1)?.observeCalls ?? -1;
  expect(observations).toBe(1);
  expect(session.committed.getSnapshot()).toMatchObject({
    phase: "absent",
    messages: undefined,
  });
  const committedListener = vi.fn();
  session.committed.subscribe(committedListener);

  client.observe(waitingOnRemoval);
  expect(committedListener).toHaveBeenCalledOnce();
  // As recorded: the browser call's part keeps Flue's shape.
  expect(session.committed.getSnapshot().messages).toBe(
    waitingOnRemoval.messages,
  );

  session.end();
  expect(committedListener).toHaveBeenCalledTimes(2);
  expect(session.committed.getSnapshot().phase).toBe("closed");
  expect(flueClients.at(-1)?.observeCalls).toBe(1);
});

test("a call awaiting consent whose lease renewals hang, left for another session, runs nowhere and posts nothing, however late its renewals and consent settle (#13)", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    const requests: string[] = [];
    const posted: string[] = [];
    const heldRenewals: (() => void)[] = [];
    // Claims answer, renewals hang until the test lets them go, and every
    // other post (a result or a failure) is recorded.
    const slowFetch = vi.fn<typeof fetch>(async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      requests.push(`${request.method} ${path}`);
      if (request.method === "GET" && path.includes("/browser-calls/")) {
        return Response.json({
          capability: "capability-1",
          binding: canonicalContent(binding),
          toolName: "removePlace",
          input: { placeId: "place-1" },
        });
      }
      if (request.method === "POST" && path.endsWith("/lease")) {
        return new Promise<Response>((resolve) => {
          heldRenewals.push(() => resolve(new Response(null)));
        });
      }
      if (request.method === "POST") posted.push(path);
      return new Response(null, { status: 404 });
    });
    const claims = () =>
      requests.filter(
        (request) =>
          request.startsWith("GET ") &&
          request.endsWith("/browser-calls/call-remove"),
      );
    const renewals = () =>
      requests.filter((request) => request.endsWith("/lease"));

    const first = await sessionWith({ current: slowFetch });
    first.session.source.actions.send({ text: "Remove the place." });
    await vi.waitFor(() =>
      expect(first.session.source.getView().messages).toEqual([
        expect.objectContaining({ sendState: "sending" }),
      ]),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    first.client.observe(waitingOnRemoval);
    // Observed again: the call is still claimed once.
    first.client.observe({ ...waitingOnRemoval });
    await vi.waitFor(() =>
      expect(first.session.source.getView().calls["call-remove"]?.status).toBe(
        "awaiting-consent",
      ),
    );
    expect(claims()).toHaveLength(1);

    // One renewal hangs past the next interval, which sends another.
    vi.advanceTimersByTime(5_000);
    vi.advanceTimersByTime(5_000);
    expect(renewals()).toHaveLength(2);
    expect(heldRenewals).toHaveLength(2);

    first.session.end();
    // Leaving stops the renewals: no interval is left behind.
    expect(vi.getTimerCount()).toBe(0);

    // The next session of the conversation, as a replacement editor opens it.
    const second = await sessionWith({ current: slowFetch });
    second.client.observe(waitingOnRemoval);
    second.client.observe({ ...waitingOnRemoval });

    // The hung renewals and the consent settle only now.
    for (const release of heldRenewals) release();
    first.session.source.actions.respondToApproval({
      toolCallId: "call-remove",
      kind: "allow-once",
    });
    first.coordinators[0]?.resolve("call-remove", "allow-once");
    vi.advanceTimersByTime(20_000);
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Nothing ran on either editor, nothing was posted for the call, and
    // the replacement neither claimed it nor shows it as its own.
    expect(first.executed).toEqual([]);
    expect(second.executed).toEqual([]);
    expect(posted).toEqual([]);
    expect(claims()).toHaveLength(1);
    expect(renewals()).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
    expect(second.session.source.getView().calls["call-remove"]?.status).toBe(
      "held-elsewhere",
    );
    // The first session's leave stopped its own reply; the second, which
    // sent nothing, stops nothing.
    expect(first.client.abort).toHaveBeenCalledOnce();
    expect(second.client.abort).not.toHaveBeenCalled();
    second.session.end();
  } finally {
    vi.useRealTimers();
  }
});

const draftInput = {
  experiment: {
    name: "Baseline",
    scenarioId: "baseline",
    scenarioParameterValues: {},
    runCount: 10,
    seed: 42,
    dt: 0.1,
    maxTime: 10,
    metricIds: ["throughput"],
    execution: { mode: "simulate" },
  },
  declarations: [{ subject: "result", statement: "No guarantee." }],
  unsupported: [],
};

type RecordedDraft = {
  readonly submissionId?: string;
  readonly call?: Readonly<Record<string, unknown>> | null;
  readonly outcome?: "completed" | "failed" | "aborted";
};

const answered = {
  state: "output-available",
  output: { brunchBrowserResult: true, output: { status: "drafted" } },
};

/** One turn whose reply holds the draft call as `call` leaves it, unless `null`. */
const draftTurn = ({
  submissionId = "submission-1",
  call = {},
  outcome,
}: RecordedDraft = {}) => ({
  messages: [
    {
      id: `user-${submissionId}`,
      role: "user",
      purpose: "user",
      display: "visible",
      submissionId,
      parts: [{ type: "text", text: "Draft it.", state: "done" }],
    },
    {
      id: `reply-${submissionId}`,
      role: "assistant",
      purpose: "assistant",
      display: "visible",
      submissionId,
      parts:
        call === null
          ? []
          : [
              {
                type: "dynamic-tool",
                toolCallId: "call-draft",
                toolName: brunchTools.draftPetrinautExperiment,
                state: "input-available",
                input: draftInput,
                ...call,
              },
            ],
    },
  ],
  settlements: outcome === undefined ? [] : [{ submissionId, outcome }],
});

const draftRecord = (...turns: RecordedDraft[]) => {
  const recorded = turns.map(draftTurn);
  return {
    conversationId: binding.conversationId,
    messages: recorded.flatMap(({ messages }) => messages),
    settlements: recorded.flatMap(({ settlements }) => settlements),
  } as unknown as FlueConversationState;
};

/**
 * A session whose own turn issued a draft. The claim's and the result's
 * answers wait for the test and arrive whatever became of their signal.
 */
const sessionWithDraft = async () => {
  const claimAnswer = Promise.withResolvers<void>();
  const resultAnswer = Promise.withResolvers<void>();
  const requests: string[] = [];
  const fetchDraft = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!url.pathname.includes("/browser-calls/")) {
      return new Response(null, { status: 404 });
    }
    const method = init?.method ?? "GET";
    const ending = url.pathname.split("/").at(-1);
    requests.push(ending === "call-draft" ? method : `${method} ${ending}`);
    if (method === "GET") {
      await claimAnswer.promise;
      return Response.json({
        capability: "capability-1",
        binding: canonicalContent(binding),
        toolName: brunchTools.draftPetrinautExperiment,
        input: draftInput,
      });
    }
    if (ending === "call-draft") await resultAnswer.promise;
    return Response.json({ settled: true });
  });
  const opened = await sessionWith({ current: fetchDraft });
  const { session, client } = opened;
  session.source.actions.send({ text: "Draft it." });
  await new Promise((resolve) => setTimeout(resolve, 0));
  client.observe(draftRecord({}));
  expect(session.ownCalls.getSnapshot()).toEqual(new Set(["call-draft"]));
  const claim = () =>
    session.claim({
      toolCallId: "call-draft",
      toolName: brunchTools.draftPetrinautExperiment,
      input: draftInput,
    });
  return { ...opened, requests, claim, claimAnswer, resultAnswer };
};

type DraftSession = Awaited<ReturnType<typeof sessionWithDraft>>;

const draftEndings: [string, (draft: DraftSession) => void][] = [
  ["the session ends", ({ session }) => session.end()],
  [
    "the person stops the reply",
    ({ session }) => session.source.actions.stop(),
  ],
  [
    "the record shows the call failed",
    ({ client }) =>
      client.observe(
        draftRecord({ call: { state: "output-error", errorText: "Expired." } }),
      ),
  ],
  [
    "the turn settles without the call's output",
    ({ client }) => client.observe(draftRecord({ outcome: "aborted" })),
  ],
  [
    "the call leaves the record",
    ({ client }) => client.observe(draftRecord({ call: null })),
  ],
];

test.each(draftEndings)(
  "a draft claim still waiting for its answer is refused once %s, and its lease is not renewed",
  async (_name, endDraft) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const draft = await sessionWithDraft();
      const claimed = draft.claim();
      const refused = expect(claimed).rejects.toThrow(
        /ended before .* delivered/u,
      );
      await vi.waitFor(() => expect(draft.requests).toEqual(["GET"]));

      endDraft(draft);
      draft.claimAnswer.resolve();

      await refused;
      expect(draft.requests).toEqual(["GET"]);
      expect(vi.getTimerCount()).toBe(0);
      draft.session.end();
    } finally {
      vi.useRealTimers();
    }
  },
);

test.each(draftEndings)(
  "a claimed draft posts neither a result nor a failure once %s",
  async (_name, endDraft) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const draft = await sessionWithDraft();
      draft.claimAnswer.resolve();
      const issued = await draft.claim();
      expect(vi.getTimerCount()).toBe(1);
      expect(issued.signal.aborted).toBe(false);

      endDraft(draft);

      expect(issued.signal.aborted).toBe(true);

      expect(vi.getTimerCount()).toBe(0);
      await expect(issued.submit({ status: "drafted" })).rejects.toThrow(
        /ended before .* delivered/u,
      );
      await issued.fail("failed");
      expect(draft.requests).toEqual(["GET"]);
      draft.session.end();
    } finally {
      vi.useRealTimers();
    }
  },
);

test.each(draftEndings)(
  "a draft result the server accepts late is not reported as delivered once %s",
  async (_name, endDraft) => {
    const draft = await sessionWithDraft();
    draft.claimAnswer.resolve();
    const issued = await draft.claim();
    const submitted = issued.submit({ status: "drafted" });
    const refused = expect(submitted).rejects.toThrow(
      /ended before .* delivered/u,
    );
    await vi.waitFor(() => expect(draft.requests).toEqual(["GET", "POST"]));

    endDraft(draft);
    draft.resultAnswer.resolve();

    await refused;
    draft.session.end();
  },
);

test.each([
  ["while its turn runs on", {}],
  ["with its turn completed", { outcome: "completed" }],
  ["with its turn failed after it", { outcome: "failed" }],
] as const)(
  "a draft whose own result the record shows before the server answers is delivered, %s",
  async (_name, settlement) => {
    const draft = await sessionWithDraft();
    draft.claimAnswer.resolve();
    const issued = await draft.claim();
    const submitted = issued.submit({ status: "drafted" });
    await vi.waitFor(() => expect(draft.requests).toEqual(["GET", "POST"]));

    draft.client.observe(draftRecord({ call: answered, ...settlement }));
    // The call is over, so stopping what is left of its turn undoes nothing.
    draft.session.source.actions.stop();
    draft.resultAnswer.resolve();

    await expect(submitted).resolves.toBeUndefined();
    expect(issued.signal.aborted).toBe(false);
    draft.session.end();
  },
);

test("a result recorded before this claim submitted one is not its own", async () => {
  const draft = await sessionWithDraft();
  draft.claimAnswer.resolve();
  const issued = await draft.claim();

  draft.client.observe(draftRecord({ call: answered }));

  await expect(issued.submit({ status: "drafted" })).rejects.toThrow(
    /ended before .* delivered/u,
  );
  expect(draft.requests).toEqual(["GET"]);
  draft.session.end();
});

test("another turn's call under the same id, however it ended, leaves a draft claim alone", async () => {
  const draft = await sessionWithDraft();
  const earlier = {
    submissionId: "submission-0",
    call: { state: "output-error", errorText: "Expired." },
  };
  draft.client.observe(draftRecord(earlier, {}));
  draft.claimAnswer.resolve();
  const issued = await draft.claim();

  draft.client.observe(draftRecord({ ...earlier, outcome: "aborted" }, {}));
  draft.resultAnswer.resolve();

  await expect(issued.submit({ status: "drafted" })).resolves.toBeUndefined();
  expect(draft.requests).toEqual(["GET", "POST"]);
  issued.release();
  draft.session.end();
});

test.each([
  ...draftEndings,
  [
    "the call has its result",
    ({ client }: DraftSession) =>
      client.observe(draftRecord({ call: answered })),
  ],
  [
    "only another page's turn holds the call",
    ({ client }: DraftSession) =>
      client.observe(draftRecord({ submissionId: "submission-0" })),
  ],
] satisfies [string, (draft: DraftSession) => void][])(
  "a draft claim asks the server nothing once %s",
  async (_name, endDraft) => {
    const draft = await sessionWithDraft();
    draft.claimAnswer.resolve();
    endDraft(draft);

    await expect(draft.claim()).rejects.toThrow(/ended before .* delivered/u);
    expect(draft.requests).toEqual([]);
    draft.session.end();
  },
);

test("a draft can't be claimed after a Stop found its turn already over", async () => {
  const draft = await sessionWithDraft();
  draft.client.abort.mockResolvedValueOnce({ aborted: false });
  draft.session.source.actions.stop();
  await new Promise((resolve) => setTimeout(resolve, 0));

  await expect(draft.claim()).rejects.toThrow(/ended before/u);
  expect(draft.requests).toEqual([]);
  draft.session.end();
});

test("a Stop that fails ends the claim it met, and the turn that runs on can be claimed again", async () => {
  const draft = await sessionWithDraft();
  draft.claimAnswer.resolve();
  const met = await draft.claim();
  draft.client.abort.mockRejectedValueOnce(new Error("Unreachable."));
  draft.session.source.actions.stop();
  await new Promise((resolve) => setTimeout(resolve, 0));

  await expect(met.submit({ status: "drafted" })).rejects.toThrow(
    /ended before/u,
  );
  const again = await draft.claim();
  draft.resultAnswer.resolve();
  await expect(again.submit({ status: "drafted" })).resolves.toBeUndefined();
  expect(draft.requests).toEqual(["GET", "GET", "POST"]);
  draft.session.end();
});
