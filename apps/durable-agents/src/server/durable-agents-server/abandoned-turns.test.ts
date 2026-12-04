import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type Conversation,
  createRegistry,
  defineExtension,
  defineTool,
  type Harness,
  LiveDoc,
  MemoryStorage,
  type TaskId,
} from "@earendil-works/pi-durable";
import { obj } from "@earendil-works/pi-schema";
import { expect, test, vi } from "vitest";

import {
  fauxAssistantMessage,
  fauxToolCall,
  scriptedModel,
} from "../../../test/scripted-model";
import {
  bindBrowserDocument,
  browserCallExtension,
  BrowserCallsDoc,
  type BrowserCallStatus,
  claimBrowserCall,
  claimBrowserCallAs,
  claimLeaseMs,
  finishBrowserCall,
  renewBrowserCall,
  setNetTitleTool,
} from "../../browser-call/browser-call";
import { createAbandonedTurns } from "./abandoned-turns";
import { createConversationRegistry } from "./conversation-registry";
import { createRequestSlots } from "./request-slots";

const context = BACKGROUND_CONTEXT;
const chatId = "abandonment-regression";
const timeoutMs = 20;

/** `harness`, whose snapshot reads each wait for `read` first. */
const holdingSnapshots = (
  harness: Harness,
  read: Promise<void>,
  onHeld: () => void,
): Harness => {
  const snapshot = harness.snapshot.bind(harness);
  return new Proxy(harness, {
    get: (target, key): unknown =>
      key === "snapshot"
        ? async (...args: unknown[]): Promise<unknown> => {
            onHeld();
            await read;
            return Reflect.apply(snapshot, undefined, args);
          }
        : Reflect.get(target, key, target),
  });
};

/** Each paired case: whether a watcher attached during the read, and how the turn ends up. */
const attachCases = [
  { attachDuringRead: false, outcome: { running: false, failure: "aborted" } },
  { attachDuringRead: true, outcome: { running: true, failure: undefined } },
];

/**
 * An earlier turn of the conversation whose `setNetTitle` call the browser
 * answered without its signal (the outcome committed, the parked tool not yet
 * woken to collect it), then aborted before the tool collected the outcome.
 */
const runDiscardingTurn = async (harness: Harness, root: Conversation) => {
  await harness.commit(
    (tx) =>
      bindBrowserDocument(tx, root.id, {
        conversationId: chatId,
        documentId: "net-1",
      }),
    context,
  );
  const submission = await root.submit(
    { type: "input", content: "Title it." },
    context,
  );
  const record = async () =>
    (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls[
      discardedCallId
    ];
  await vi.waitFor(async () => {
    expect(await parkedTool(harness)).toBeDefined();
  });
  await claimBrowserCall(harness, root.id, discardedCallId, context, Date.now);
  await harness.commit(async (tx) => {
    const call = (await tx.doc(BrowserCallsDoc, root.id)).calls[
      discardedCallId
    ]!;
    call.status = "finished";
    call.output = { applied: true };
  }, context);
  await root.abort(context);
  expect((await submission.wait(context)).status).toBe("unanswered");
  expect((await record())?.status).toBe("discarded");
};

const discardedCallId = "discarded-call";
const seededBinding = "binding-1";

/** `harness`'s parked browser tool: a `pi.tool` task that sleeps. */
const parkedTool = async (harness: Harness) =>
  (await harness.inspect(context)).tasks.find(
    ({ record, state }) =>
      record.kind === "pi.tool" && state.kind === "sleeping",
  );

/**
 * A conversation from the production registry on MemoryStorage whose turn is
 * running a real tool that waits for its abort. Only the storage's ownership
 * read and, on request, the monitor's snapshot reads are controlled; the
 * monitor's clock and timers are faked once the tool has started. With
 * `afterDiscardingTurn`, the turn follows one that `runDiscardingTurn` ran.
 */
const openWaitingTurn = async ({ afterDiscardingTurn = false } = {}) => {
  let toolEntered = false;
  let ownershipChecks = 0;
  let readOwner: () => Promise<boolean> = async () => true;
  let snapshotRead: Promise<void> | undefined;
  let heldSnapshots = 0;
  const storage = Object.assign(new MemoryStorage(), {
    isOwner: async () => {
      ownershipChecks += 1;
      return readOwner();
    },
  });
  const hold = defineTool({
    name: "hold",
    description: "Wait until the real tool context aborts.",
    parameters: obj({}),
    replay: "safe",
    execute: async (_args, _api, toolContext) => {
      toolEntered = true;
      return new Promise<never>((_resolve, reject) => {
        const signal = toolContext.abortSignal;
        if (signal?.aborted === true) {
          reject(signal.reason);
          return;
        }
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    },
  });
  const extension = defineExtension({ name: "test.hold", tools: [hold] });
  const { models, model } = scriptedModel([
    ...(afterDiscardingTurn
      ? [
          fauxAssistantMessage(
            fauxToolCall(
              "setNetTitle",
              { title: "Net" },
              { id: discardedCallId },
            ),
            { stopReason: "toolUse" },
          ),
        ]
      : []),
    fauxAssistantMessage(fauxToolCall("hold", {}), { stopReason: "toolUse" }),
  ]);
  const conversations = createConversationRegistry(
    {
      now: Date.now,
      openStorage: async () => storage,
      // One initially absent conversation is created; afterwards only `ifOwned` reads it.
      storageExists: async () => false,
      createRegistry: () => {
        const registry = createRegistry();
        registry.install(extension);
        registry.install(browserCallExtension);
        return registry;
      },
      models,
      agent: { model, extensions: [extension, browserCallExtension] },
    },
    {
      maxTurns: 100,
      crashLoopRestarts: 5,
      requestSlots: createRequestSlots(1),
    },
    context,
  );
  try {
    const { harness, root } = await conversations.create(chatId);
    if (afterDiscardingTurn) await runDiscardingTurn(harness, root);
    await root.submit({ type: "input", content: "Wait." }, context);
    await vi.waitFor(() => expect(toolEntered).toBe(true));
    expect(
      (await harness.snapshot(LiveDoc, root.id, context))?.run,
    ).toBeDefined();

    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const turns = createAbandonedTurns({
      now: Date.now,
      timeoutMs,
      ifOwned: async (conversationId) => {
        const conversation = await conversations.ifOwned(conversationId);
        if (conversation === undefined || snapshotRead === undefined)
          return conversation;
        return {
          ...conversation,
          harness: holdingSnapshots(conversation.harness, snapshotRead, () => {
            heldSnapshots += 1;
          }),
        };
      },
      context,
    });
    return {
      turns,
      live: () => harness.snapshot(LiveDoc, root.id, context),
      /**
       * Record a browser call of the turn in `status`, expiring `expiresInMs`
       * from now; a claimed one with a lease of `leaseInMs` from now, started
       * when `started` says so.
       */
      seedCall: (
        status: BrowserCallStatus,
        expiresInMs: number,
        { leaseInMs, started }: { leaseInMs?: number; started?: boolean } = {},
      ) =>
        harness.commit(async (tx) => {
          const { calls } = await tx.doc(BrowserCallsDoc, root.id);
          calls.seeded = {
            toolCallId: "seeded",
            toolName: "petrinaut_get_net",
            input: {},
            status,
            issuedAt: Date.now(),
            expiresAt: Date.now() + expiresInMs,
            task: 0,
            doorbell: null,
            capability: status === "claimed" ? "capability" : null,
            claimed: status !== "pending",
            leaseUntil: leaseInMs === undefined ? null : Date.now() + leaseInMs,
            output: null,
            metadata: null,
            binding: seededBinding,
            // A delivered call names its tool task: here one that has ended.
            ...(status === "settled" || status === "failure-settled"
              ? { ownerAtOutcome: { task: -1 as TaskId, restarts: 0 } }
              : {}),
            ...(started === undefined ? {} : { started, claimant: "tab-1" }),
          };
        }, context),
      /** Claim the seeded call as a tab would, under the owner's claim rule. */
      claimSeeded: () =>
        claimBrowserCallAs(
          harness,
          root.id,
          "seeded",
          { claimant: "tab-1", binding: seededBinding },
          context,
          Date.now,
        ),
      /** Renew the seeded call's lease with `capability`, as a tab does every 5 s. */
      renewSeeded: (capability: string) =>
        renewBrowserCall(
          harness,
          root.id,
          "seeded",
          { capability, binding: seededBinding },
          context,
          Date.now,
        ),
      /** Whether the turn still runs, and why its last run failed, if it did. */
      outcome: async () => {
        const live = await harness.snapshot(LiveDoc, root.id, context);
        return {
          running: live?.run !== undefined,
          failure: live?.runFailure?.reason,
        };
      },
      ownershipChecks: () => ownershipChecks,
      heldSnapshots: () => heldSnapshots,
      setOwnerRead: (next: () => Promise<boolean>) => {
        readOwner = next;
      },
      /** Hold the monitor's snapshot reads until the returned function is called. */
      holdSnapshots: () => {
        const read = Promise.withResolvers<void>();
        snapshotRead = read.promise;
        return read.resolve;
      },
      close: async () => {
        turns.close();
        vi.useRealTimers();
        await conversations.close();
      },
    };
  } catch (error) {
    vi.useRealTimers();
    await conversations.close();
    throw error;
  }
};

test("an unwatched live turn is aborted", async () => {
  const fixture = await openWaitingTurn();
  try {
    fixture.turns.opened(chatId);
    await vi.advanceTimersByTimeAsync(timeoutMs * 4);
    expect(fixture.ownershipChecks()).toBe(1);
    expect((await fixture.live())?.runFailure?.reason).toBe("aborted");
  } finally {
    await fixture.close();
  }
});

const liveLease = { leaseInMs: 60_000 };
const lapsedLease = { leaseInMs: 0 };

test.each([
  // An unwatched, unclaimed call gets its full wait.
  { status: "pending", expiresInMs: 60_000, aborted: false },
  { status: "pending", expiresInMs: 0, aborted: true },
  { status: "claimed", expiresInMs: 60_000, ...liveLease, aborted: false },
  { status: "claimed", expiresInMs: 60_000, ...lapsedLease, aborted: true },
  { status: "claimed", expiresInMs: 0, ...liveLease, aborted: true },
  {
    status: "claimed",
    expiresInMs: 60_000,
    ...lapsedLease,
    started: true,
    aborted: true,
  },
  {
    status: "claimed",
    expiresInMs: 60_000,
    ...liveLease,
    started: true,
    aborted: false,
  },
  { status: "finished", expiresInMs: 60_000, aborted: false },
  { status: "finished", expiresInMs: 0, aborted: false },
  { status: "failed", expiresInMs: 0, aborted: false },
  { status: "settled", expiresInMs: 60_000, aborted: true },
  { status: "failure-settled", expiresInMs: 60_000, aborted: true },
  { status: "discarded", expiresInMs: 60_000, aborted: true },
  { status: "expired", expiresInMs: 0, aborted: true },
  { status: "stopped", expiresInMs: 60_000, aborted: true },
] as const)(
  "a $status call (started=$started) expiring in $expiresInMs ms, leased for $leaseInMs ms, leaves the unwatched turn aborted=$aborted",
  async ({ status, expiresInMs, aborted, ...lease }) => {
    const fixture = await openWaitingTurn();
    try {
      await fixture.seedCall(status, expiresInMs, lease);
      fixture.turns.opened(chatId);
      await vi.advanceTimersByTimeAsync(timeoutMs * 4);
      expect((await fixture.outcome()).running).toBe(!aborted);
    } finally {
      await fixture.close();
    }
  },
);

test("an unclaimed call holds the unwatched turn until it expires, rechecked about once a lease", async () => {
  const fixture = await openWaitingTurn();
  try {
    const expiresInMs = 4 * claimLeaseMs;
    await fixture.seedCall("pending", expiresInMs);
    fixture.turns.opened(chatId);
    await vi.advanceTimersByTimeAsync(expiresInMs - timeoutMs);
    expect((await fixture.outcome()).running).toBe(true);
    // Not once a second: once a lease, the soonest a claim taken now could lapse.
    expect(fixture.ownershipChecks()).toBeLessThanOrEqual(5);
    await vi.advanceTimersByTimeAsync(claimLeaseMs);
    expect(await fixture.outcome()).toEqual({
      running: false,
      failure: "aborted",
    });
  } finally {
    await fixture.close();
  }
});

test("a dead tab's claim releases the unwatched turn once its lease lapses, without a check every second", async () => {
  const fixture = await openWaitingTurn();
  try {
    await fixture.seedCall("pending", 24 * 60 * 60_000);
    expect((await fixture.claimSeeded()).status).toBe("claimed");
    fixture.turns.opened(chatId);
    await vi.advanceTimersByTimeAsync(claimLeaseMs - timeoutMs);
    expect((await fixture.outcome()).running).toBe(true);
    await vi.advanceTimersByTimeAsync(2 * timeoutMs);
    expect(await fixture.outcome()).toEqual({
      running: false,
      failure: "aborted",
    });
    expect(fixture.ownershipChecks()).toBeLessThanOrEqual(3);
  } finally {
    await fixture.close();
  }
});

test("a claim taken after a check found the call unclaimed still releases the turn within two leases of the tab dying", async () => {
  const fixture = await openWaitingTurn();
  try {
    await fixture.seedCall("pending", 24 * 60 * 60_000);
    fixture.turns.opened(chatId);
    await vi.advanceTimersByTimeAsync(timeoutMs * 2);
    expect(fixture.ownershipChecks()).toBe(1);
    expect((await fixture.claimSeeded()).status).toBe("claimed");
    await vi.advanceTimersByTimeAsync(2 * claimLeaseMs);
    expect(await fixture.outcome()).toEqual({
      running: false,
      failure: "aborted",
    });
  } finally {
    await fixture.close();
  }
});

test("a renewed claim keeps holding the unwatched turn; once renewals stop, its lease lapses and the turn is aborted", async () => {
  const fixture = await openWaitingTurn();
  try {
    await fixture.seedCall("pending", 24 * 60 * 60_000);
    const claimed = await fixture.claimSeeded();
    if (claimed.status !== "claimed") throw new Error(claimed.status);
    fixture.turns.opened(chatId);
    for (let renewal = 0; renewal < 12; renewal++) {
      // eslint-disable-next-line no-await-in-loop -- Each renewal follows the last one's wait, as a tab's do.
      await vi.advanceTimersByTimeAsync(5_000);
      // eslint-disable-next-line no-await-in-loop
      expect(await fixture.renewSeeded(claimed.claim.capability)).toBe(true);
    }
    expect((await fixture.outcome()).running).toBe(true);
    await vi.advanceTimersByTimeAsync(claimLeaseMs + timeoutMs);
    expect(await fixture.outcome()).toEqual({
      running: false,
      failure: "aborted",
    });
  } finally {
    await fixture.close();
  }
});

test("an unwatched turn after one aborted with an answered call is still aborted", async () => {
  const fixture = await openWaitingTurn({ afterDiscardingTurn: true });
  try {
    fixture.turns.opened(chatId);
    await vi.advanceTimersByTimeAsync(timeoutMs * 4);
    expect(await fixture.outcome()).toEqual({
      running: false,
      failure: "aborted",
    });
  } finally {
    await fixture.close();
  }
});

test("a sweep between a call's collection and its tool result does not abort the turn", async () => {
  const toolReturned = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  // The waiting tool, paused after its call was collected and before Pi commits its result; its park passes through.
  const gated = defineExtension({
    name: "test.gated-browser-tool",
    tools: [
      defineTool({
        ...setNetTitleTool,
        execute: async (args, api, toolContext) => {
          const result = await setNetTitleTool.execute(args, api, toolContext);
          if (result.kind !== undefined) return result;
          toolReturned.resolve();
          await release.promise;
          return result;
        },
      }),
    ],
  });
  const callId = "gated-call";
  const { models, model } = scriptedModel([
    fauxAssistantMessage(
      fauxToolCall("setNetTitle", { title: "Net" }, { id: callId }),
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("Done."),
  ]);
  const storage = Object.assign(new MemoryStorage(), {
    isOwner: async () => true,
  });
  const conversations = createConversationRegistry(
    {
      now: Date.now,
      openStorage: async () => storage,
      storageExists: async () => false,
      createRegistry: () => {
        const registry = createRegistry();
        registry.install(gated);
        return registry;
      },
      models,
      agent: { model, extensions: [gated] },
    },
    {
      maxTurns: 100,
      crashLoopRestarts: 5,
      requestSlots: createRequestSlots(1),
    },
    context,
  );
  const turns = createAbandonedTurns({
    timeoutMs,
    ifOwned: (conversationId) => conversations.ifOwned(conversationId),
    context,
    // The faked clock, once the timers are faked below.
    now: () => Date.now(),
  });
  try {
    const { harness, root } = await conversations.create(chatId, {
      binding: { conversationId: chatId, documentId: "net-1" },
    });
    const submission = await root.submit(
      { type: "input", content: "Title it." },
      context,
    );
    const record = async () =>
      (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls[
        callId
      ];
    await vi.waitFor(async () => {
      expect(await parkedTool(harness)).toBeDefined();
    });
    const claimed = await claimBrowserCall(
      harness,
      root.id,
      callId,
      context,
      Date.now,
    );
    await finishBrowserCall(
      harness,
      {
        conversationId: root.id,
        toolCallId: callId,
        toolName: "setNetTitle",
        capability: claimed!.capability,
        canonicalInput: claimed!.input,
        output: { applied: true },
      },
      context,
      Date.now,
    );
    await toolReturned.promise;
    expect((await record())?.status).toBe("settled");

    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    turns.opened(chatId);
    await vi.advanceTimersByTimeAsync(timeoutMs * 4);
    vi.useRealTimers();

    release.resolve();
    expect((await submission.wait(context)).status).toBe("done");
    expect(
      (await harness.snapshot(LiveDoc, root.id, context))?.runFailure,
    ).toBeUndefined();
  } finally {
    release.resolve();
    turns.close();
    vi.useRealTimers();
    await conversations.close();
  }
});

test("a continuously watched turn is not checked or aborted", async () => {
  const fixture = await openWaitingTurn();
  try {
    fixture.turns.attach(chatId);
    fixture.turns.opened(chatId);
    await vi.advanceTimersByTimeAsync(timeoutMs * 4);
    expect(fixture.ownershipChecks()).toBe(0);
    expect((await fixture.live())?.run).toBeDefined();
  } finally {
    await fixture.close();
  }
});

test.each(attachCases)(
  "the ownership read resolves after a watcher attached=$attachDuringRead",
  async ({ attachDuringRead, outcome }) => {
    const fixture = await openWaitingTurn();
    const ownership = Promise.withResolvers<boolean>();
    try {
      fixture.setOwnerRead(() => ownership.promise);
      fixture.turns.opened(chatId);
      await vi.advanceTimersByTimeAsync(timeoutMs);
      expect(fixture.ownershipChecks()).toBe(1);
      expect((await fixture.live())?.run).toBeDefined();

      if (attachDuringRead) fixture.turns.attach(chatId);
      ownership.resolve(true);
      await vi.advanceTimersByTimeAsync(timeoutMs * 4);
      expect(await fixture.outcome()).toEqual(outcome);
    } finally {
      ownership.resolve(true);
      await fixture.close();
    }
  },
);

test.each(attachCases)(
  "the snapshot read resolves after a watcher attached=$attachDuringRead",
  async ({ attachDuringRead, outcome }) => {
    const fixture = await openWaitingTurn();
    const release = fixture.holdSnapshots();
    try {
      fixture.turns.opened(chatId);
      await vi.advanceTimersByTimeAsync(timeoutMs);
      expect(fixture.ownershipChecks()).toBe(1);
      expect(fixture.heldSnapshots()).toBe(1);

      if (attachDuringRead) fixture.turns.attach(chatId);
      release();
      await vi.advanceTimersByTimeAsync(timeoutMs * 4);
      expect(await fixture.outcome()).toEqual(outcome);
    } finally {
      release();
      await fixture.close();
    }
  },
);

test("a transient ownership read is retried, but confirmed loss stops checks", async () => {
  const fixture = await openWaitingTurn();
  try {
    fixture.setOwnerRead(async () => {
      throw new Error("temporary read failure");
    });
    fixture.turns.opened(chatId);
    await vi.advanceTimersByTimeAsync(timeoutMs);
    expect(fixture.ownershipChecks()).toBe(1);
    expect((await fixture.live())?.run).toBeDefined();
    fixture.setOwnerRead(async () => false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fixture.ownershipChecks()).toBe(2);
    expect((await fixture.live())?.run).toBeDefined();
  } finally {
    await fixture.close();
  }
});

test("closing the monitor during the ownership read prevents the abort", async () => {
  const fixture = await openWaitingTurn();
  const ownership = Promise.withResolvers<boolean>();
  try {
    fixture.setOwnerRead(() => ownership.promise);
    fixture.turns.opened(chatId);
    await vi.advanceTimersByTimeAsync(timeoutMs);
    expect(fixture.ownershipChecks()).toBe(1);

    fixture.turns.close();
    ownership.resolve(true);
    await vi.advanceTimersByTimeAsync(timeoutMs * 4);
    expect(await fixture.outcome()).toEqual({
      running: true,
      failure: undefined,
    });
  } finally {
    ownership.resolve(true);
    await fixture.close();
  }
});
