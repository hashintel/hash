/**
 * The browser-call lifecycle as one table: each status, before and after its
 * deadline, against each browser event, with what the event returns and the
 * status it leaves. Then the task's own events: collecting a failed call, a
 * wait that ends before the deadline without an outcome, and an abort after
 * the browser's outcome committed.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type ConversationId,
  createRegistry,
  Harness,
  MemoryStorage,
  type TaskId,
} from "@earendil-works/pi-durable";
import { describe, expect, test, vi } from "vitest";

import {
  browserCallEndedWithoutResult,
  browserCallUnstartedRefusal,
} from "@hashintel/brunch-agent";

import {
  fauxAssistantMessage,
  fauxToolCall,
  scriptedModel,
} from "../../test/scripted-model";
import { guardCrashLoops } from "../server/durable-agents-server/conversation-registry/crash-loop-guard";
import {
  bindBrowserDocument,
  browserCallExtension,
  type BrowserCallRecord,
  BrowserCallsDoc,
  type BrowserCallStatus,
  claimBrowserCall,
  claimBrowserCallAs,
  claimLeaseMs,
  failBrowserCall,
  finishBrowserCall,
  hasCommittedFailure,
  hasCommittedResult,
  isAdmittable,
  isAnsweredUncollected,
  isAwaitingBrowser,
  isHeld,
  isLapsedClaim,
  renewBrowserCall,
  startBrowserCall,
  withBrowserClaimDecision,
} from "./browser-call";

const context = BACKGROUND_CONTEXT;
const toolCallId = "call-1";
const binding = "binding-1";
const capability = "capability-1";
const input = { title: "Net" };
const expiresAt = 1_000;
const clocks = { live: () => 0, late: () => expiresAt } as const;

/** A call in `status` as the owner leaves it: a capability once claimed, dropped when it expires or stops. */
const recordIn = (status: BrowserCallStatus): BrowserCallRecord => ({
  toolCallId,
  toolName: "setNetTitle",
  input,
  status,
  issuedAt: 0,
  expiresAt,
  task: 0,
  doorbell: null,
  capability:
    status === "pending" || status === "expired" || status === "stopped"
      ? null
      : capability,
  claimed: status !== "pending",
  // A claim's lease runs to the deadline, so the table reads the deadline alone.
  leaseUntil: status === "pending" ? null : expiresAt,
  output: null,
  metadata: null,
  binding,
  claimant: "tab-1",
  started: false,
});

const openWith = async (status: BrowserCallStatus) => {
  const { models, model } = scriptedModel([]);
  const registry = createRegistry();
  registry.install(browserCallExtension);
  const harness = await Harness.open(
    new MemoryStorage(),
    { models, registry },
    context,
  );
  const root = await harness.root(context, { agent: { model } });
  await harness.commit(async (tx) => {
    const { calls } = await tx.doc(BrowserCallsDoc, root.id);
    calls[toolCallId] = recordIn(status);
  }, context);
  const statusNow = async () =>
    (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls[
      toolCallId
    ]?.status;
  return { harness, conversationId: root.id, statusNow };
};

const proof = { capability, binding };
const claim = {
  toolName: "setNetTitle",
  capability,
  canonicalInput: input,
  binding,
};

/** Each browser event, by name: what it returns. */
const events = {
  claim: (harness: Harness, id: ConversationId, now: () => number) =>
    claimBrowserCall(harness, id, toolCallId, context, now).then(
      (claimed) => claimed !== undefined,
    ),
  claimAs: (harness: Harness, id: ConversationId, now: () => number) =>
    claimBrowserCallAs(
      harness,
      id,
      toolCallId,
      { claimant: "tab-2", binding },
      context,
      now,
    ).then(({ status }) => status),
  start: (harness: Harness, id: ConversationId, now: () => number) =>
    startBrowserCall(harness, id, toolCallId, proof, context, now),
  renew: (harness: Harness, id: ConversationId, now: () => number) =>
    renewBrowserCall(harness, id, toolCallId, proof, context, now),
  finish: (harness: Harness, id: ConversationId, now: () => number) =>
    finishBrowserCall(
      harness,
      { conversationId: id, toolCallId, ...claim, output: { applied: true } },
      context,
      now,
    ),
  fail: (harness: Harness, id: ConversationId, now: () => number) =>
    failBrowserCall(
      harness,
      { conversationId: id, toolCallId, ...claim, disposition: "unstarted" },
      context,
      now,
    ),
};

type Expected = {
  readonly [Event in keyof typeof events]: readonly [
    Awaited<ReturnType<(typeof events)[Event]>>,
    BrowserCallStatus,
  ];
};

/** Before the deadline: `[returned, status after]` per event. */
const live: Record<BrowserCallStatus, Expected> = {
  pending: {
    claim: [true, "claimed"],
    claimAs: ["claimed", "claimed"],
    start: ["refused", "pending"],
    renew: [false, "pending"],
    finish: ["not-issued", "pending"],
    fail: ["not-issued", "pending"],
  },
  claimed: {
    claim: [false, "claimed"],
    // Unstarted: another tab takes it over.
    claimAs: ["claimed", "claimed"],
    start: ["started", "claimed"],
    renew: [true, "claimed"],
    finish: ["settled", "finished"],
    fail: ["failed", "failed"],
  },
  finished: {
    claim: [false, "finished"],
    claimAs: ["ended", "finished"],
    start: ["refused", "finished"],
    renew: [false, "finished"],
    // A retry after a crash between the commit and the ring rings again.
    finish: ["settled", "finished"],
    fail: ["not-issued", "finished"],
  },
  failed: {
    claim: [false, "failed"],
    claimAs: ["ended", "failed"],
    start: ["refused", "failed"],
    renew: [false, "failed"],
    finish: ["not-issued", "failed"],
    fail: ["failed", "failed"],
  },
  settled: {
    claim: [false, "settled"],
    claimAs: ["ended", "settled"],
    start: ["refused", "settled"],
    renew: [false, "settled"],
    finish: ["settled", "settled"],
    fail: ["not-issued", "settled"],
  },
  "failure-settled": {
    claim: [false, "failure-settled"],
    claimAs: ["ended", "failure-settled"],
    start: ["refused", "failure-settled"],
    renew: [false, "failure-settled"],
    finish: ["not-issued", "failure-settled"],
    fail: ["failed", "failure-settled"],
  },
  // A discarded result; a discarded failure's receipts are proved on a real turn below.
  discarded: {
    claim: [false, "discarded"],
    claimAs: ["ended", "discarded"],
    start: ["refused", "discarded"],
    renew: [false, "discarded"],
    finish: ["settled", "discarded"],
    fail: ["not-issued", "discarded"],
  },
  expired: {
    claim: [false, "expired"],
    claimAs: ["ended", "expired"],
    start: ["refused", "expired"],
    renew: [false, "expired"],
    finish: ["not-issued", "expired"],
    fail: ["not-issued", "expired"],
  },
  stopped: {
    claim: [false, "stopped"],
    claimAs: ["ended", "stopped"],
    start: ["refused", "stopped"],
    renew: [false, "stopped"],
    finish: ["not-issued", "stopped"],
    fail: ["not-issued", "stopped"],
  },
};

/** Every status, from the table keyed by the union, so none can be left out. */
const statuses = Object.keys(live) as BrowserCallStatus[];

/** At the deadline nothing is admitted; a retry still gets its committed outcome's receipt. */
const late = Object.fromEntries(
  statuses.map((status): [string, Expected] => [
    status,
    {
      claim: [false, status],
      claimAs: ["ended", status],
      start: ["refused", status],
      renew: [false, status],
      finish:
        live[status].finish[1] === status
          ? live[status].finish
          : ["not-issued", status],
      fail:
        live[status].fail[1] === status
          ? live[status].fail
          : ["not-issued", status],
    },
  ]),
) as Record<BrowserCallStatus, Expected>;

describe.each([
  ["before the deadline", clocks.live, live],
  ["at the deadline", clocks.late, late],
] as const)("%s", (_, now, table) => {
  test.each(
    statuses.flatMap((status) =>
      (Object.keys(events) as (keyof typeof events)[]).map(
        (event) => [status, event] as const,
      ),
    ),
  )("%s, %s", async (status, event) => {
    const { harness, conversationId, statusNow } = await openWith(status);
    try {
      const returned = await events[event](harness, conversationId, now);
      expect([returned, await statusNow()]).toEqual(table[status][event]);
    } finally {
      await harness.close(context);
    }
  });
});

test.each(statuses)("%s falls in the categories its readers ask", (status) => {
  const record = recordIn(status);
  expect({
    awaiting: isAwaitingBrowser(record),
    answeredUncollected: isAnsweredUncollected(record),
    admittable: [isAdmittable(record, 0), isAdmittable(record, expiresAt)],
    held: [isHeld(record, 0), isHeld(record, expiresAt)],
    committedResult: hasCommittedResult(record),
    committedFailure: hasCommittedFailure(record),
  }).toEqual({
    // `recordIn` sets no `failure`, so a discarded record here is a discarded result.
    committedResult: status === "settled" || status === "discarded",
    committedFailure: status === "failure-settled",
    awaiting: status === "pending" || status === "claimed",
    answeredUncollected: status === "finished" || status === "failed",
    admittable: [status === "pending" || status === "claimed", false],
    // An unclaimed call holds its turn until it expires; a claim while its lease is live.
    held: [
      status === "pending" ||
        status === "claimed" ||
        status === "finished" ||
        status === "failed",
      status === "finished" || status === "failed",
    ],
  });
});

describe("a claim's lease", () => {
  /** A pending call, expiring well after several leases, claimed by `tab-1` at 0 through `claimBrowserCallAs`. */
  const claimedAtZero = async () => {
    const opened = await openWith("pending");
    await opened.harness.commit(async (tx) => {
      const { calls } = await tx.doc(BrowserCallsDoc, opened.conversationId);
      calls[toolCallId]!.expiresAt = 100 * claimLeaseMs;
    }, context);
    const claimed = await claimBrowserCallAs(
      opened.harness,
      opened.conversationId,
      toolCallId,
      { claimant: "tab-1", binding },
      context,
      clocks.live,
    );
    if (claimed.status !== "claimed") throw new Error(claimed.status);
    const record = async () =>
      (await opened.harness.snapshot(
        BrowserCallsDoc,
        opened.conversationId,
        context,
      ))!.calls[toolCallId]!;
    const holder = { capability: claimed.claim.capability, binding };
    const answer = { toolName: "setNetTitle", canonicalInput: input, binding };
    return { ...opened, holder, answer, record };
  };
  const lapsed = () => claimLeaseMs;

  test("lapses unrenewed: the call is claimable again, and the old capability no longer starts, renews, finishes or fails it", async () => {
    const { harness, conversationId, holder, answer, record } =
      await claimedAtZero();
    try {
      expect((await record()).leaseUntil).toBe(claimLeaseMs);
      expect(isLapsedClaim(await record(), claimLeaseMs - 1)).toBe(false);
      expect(isLapsedClaim(await record(), claimLeaseMs)).toBe(true);
      expect(isHeld(await record(), claimLeaseMs)).toBe(false);
      expect(
        await startBrowserCall(
          harness,
          conversationId,
          toolCallId,
          holder,
          context,
          lapsed,
        ),
      ).toBe("refused");
      expect(
        await renewBrowserCall(
          harness,
          conversationId,
          toolCallId,
          holder,
          context,
          lapsed,
        ),
      ).toBe(false);
      expect(
        await finishBrowserCall(
          harness,
          {
            conversationId,
            toolCallId,
            ...answer,
            ...holder,
            output: { applied: true },
          },
          context,
          lapsed,
        ),
      ).toBe("not-issued");
      expect(
        await failBrowserCall(
          harness,
          {
            conversationId,
            toolCallId,
            ...answer,
            ...holder,
            disposition: "unstarted",
          },
          context,
          lapsed,
        ),
      ).toBe("not-issued");
      expect((await record()).status).toBe("claimed");

      // The same tab claims afresh: a new capability, a new lease.
      const reclaimed = await claimBrowserCallAs(
        harness,
        conversationId,
        toolCallId,
        { claimant: "tab-1", binding },
        context,
        lapsed,
      );
      expect(reclaimed.status).toBe("claimed");
      expect(
        reclaimed.status === "claimed" && reclaimed.claim.capability,
      ).not.toBe(holder.capability);
      expect((await record()).leaseUntil).toBe(2 * claimLeaseMs);
    } finally {
      await harness.close(context);
    }
  });

  test("is kept by renewals, which commit only once less than half of it remains", async () => {
    const { harness, conversationId, holder, record } = await claimedAtZero();
    const renewAt = (at: number) =>
      renewBrowserCall(
        harness,
        conversationId,
        toolCallId,
        holder,
        context,
        () => at,
      );
    try {
      // More than half remains: confirmed, not written.
      expect(await renewAt(5_000)).toBe(true);
      expect((await record()).leaseUntil).toBe(claimLeaseMs);
      // Less than half remains: extended from the renewal.
      expect(await renewAt(15_000)).toBe(true);
      expect((await record()).leaseUntil).toBe(15_000 + claimLeaseMs);
      // Renewed every 5 s, the claim outlives many leases.
      for (let at = 20_000; at <= 4 * claimLeaseMs; at += 5_000)
        // eslint-disable-next-line no-await-in-loop -- Each renewal follows the last, as a tab's do.
        expect(await renewAt(at)).toBe(true);
      expect(isLapsedClaim(await record(), 4 * claimLeaseMs + 1)).toBe(false);
      expect(isHeld(await record(), 4 * claimLeaseMs + 1)).toBe(true);
    } finally {
      await harness.close(context);
    }
  });

  test("once started, a lapsed lease stops holding the turn but keeps the call its holder's", async () => {
    const { harness, conversationId, holder, answer, record } =
      await claimedAtZero();
    try {
      expect(
        await startBrowserCall(
          harness,
          conversationId,
          toolCallId,
          holder,
          context,
          () => 1_000,
        ),
      ).toBe("started");
      const afterLease = () => 1_000 + claimLeaseMs;
      expect(isHeld(await record(), afterLease())).toBe(false);
      expect(
        (
          await claimBrowserCallAs(
            harness,
            conversationId,
            toolCallId,
            { claimant: "tab-2", binding },
            context,
            afterLease,
          )
        ).status,
      ).toBe("started");
      expect(
        await renewBrowserCall(
          harness,
          conversationId,
          toolCallId,
          holder,
          context,
          afterLease,
        ),
      ).toBe(true);
      expect(isHeld(await record(), afterLease())).toBe(true);
      expect(
        await finishBrowserCall(
          harness,
          {
            conversationId,
            toolCallId,
            ...answer,
            ...holder,
            output: { applied: true },
          },
          context,
          () => 3 * claimLeaseMs,
        ),
      ).toBe("settled");
    } finally {
      await harness.close(context);
    }
  });
});

test("a discarded record with a failure is a committed failure, not a committed result", () => {
  const record = { ...recordIn("discarded"), failure: "failed" as const };
  expect([hasCommittedResult(record), hasCommittedFailure(record)]).toEqual([
    false,
    true,
  ]);
});

/** A turn whose one `setNetTitle` call waits for the browser. */
const openWaitingCall = async (storage = new MemoryStorage()) => {
  const { models, model } = scriptedModel([
    fauxAssistantMessage(
      fauxToolCall("setNetTitle", input, { id: toolCallId }),
      {
        stopReason: "toolUse",
      },
    ),
    fauxAssistantMessage("Done."),
  ]);
  const registry = createRegistry();
  registry.install(browserCallExtension);
  const harness = await Harness.open(storage, { models, registry }, context);
  const root = await harness.root(context, {
    agent: { model, extensions: [browserCallExtension] },
  });
  await harness.commit(
    (tx) =>
      bindBrowserDocument(tx, root.id, {
        conversationId: "conversation-1",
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
      toolCallId
    ];
  await vi.waitFor(async () => {
    expect(typeof (await record())?.doorbell).toBe("number");
  });
  const resultText = async () => {
    const { messages } = await root.context(context);
    const result = messages.find(
      (message) =>
        message.role === "toolResult" && message.toolCallId === toolCallId,
    );
    return result?.role === "toolResult"
      ? result.content.flatMap((part) =>
          part.type === "text" ? [part.text] : [],
        )
      : undefined;
  };
  return { harness, root, submission, record, resultText, models };
};

/**
 * Claim the waiting call and commit the browser's outcome without ringing
 * the doorbell, as a crash between the outcome commit and the ring leaves it.
 */
const answerWithoutRing = async (
  harness: Harness,
  conversationId: ConversationId,
  outcome: "finished" | "failed",
) => {
  const claimed = await claimBrowserCall(
    harness,
    conversationId,
    toolCallId,
    context,
    Date.now,
  );
  await harness.commit(async (tx) => {
    const record = (await tx.doc(BrowserCallsDoc, conversationId)).calls[
      toolCallId
    ]!;
    record.status = outcome;
    if (outcome === "finished") {
      record.output = { applied: true };
      record.metadata = { verified: true };
    } else {
      record.failure = "failed";
    }
  }, context);
  return {
    conversationId,
    toolCallId,
    toolName: "setNetTitle",
    capability: claimed!.capability,
    canonicalInput: claimed!.input,
  };
};

/** What an aborted turn must leave of an answered call: terminal, not held, its outcome and capability kept. */
const expectDiscarded = (
  record: BrowserCallRecord | undefined,
  outcome: "finished" | "failed",
  capabilityHeld: string,
) => {
  expect(record).toMatchObject({
    status: "discarded",
    capability: capabilityHeld,
    ...(outcome === "finished"
      ? { output: { applied: true }, metadata: { verified: true } }
      : { failure: "failed" }),
  });
  expect(isHeld(record!, 0)).toBe(false);
  expect(isAnsweredUncollected(record!)).toBe(false);
};

/** A browser's retry of the outcome it already reported. */
const retryOutcome = (
  harness: Harness,
  proofOf: Awaited<ReturnType<typeof answerWithoutRing>>,
  outcome: "finished" | "failed",
) =>
  outcome === "finished"
    ? finishBrowserCall(
        harness,
        { ...proofOf, output: { applied: true } },
        context,
        Date.now,
      )
    : failBrowserCall(
        harness,
        { ...proofOf, disposition: "failed" },
        context,
        Date.now,
      );

describe.each(["finished", "failed"] as const)(
  "a %s call whose turn is aborted before it is collected",
  (outcome) => {
    test("ends discarded on a conversation abort, and a retried report still gets its receipt", async () => {
      const { harness, root, record } = await openWaitingCall();
      try {
        const proofOf = await answerWithoutRing(harness, root.id, outcome);
        await root.abort(context);
        await vi.waitFor(async () => {
          expect((await record())?.status).toBe("discarded");
        });
        expectDiscarded(await record(), outcome, proofOf.capability);

        expect(await retryOutcome(harness, proofOf, outcome)).toBe(
          outcome === "finished" ? "settled" : "failed",
        );
        expect((await record())?.status).toBe("discarded");
      } finally {
        await harness.close(context);
      }
    });

    test("ends discarded when the crash-loop guard aborts it on reopen", async () => {
      // A second owner opens the storage while the first still holds the
      // tool task's invocation, as after a crash; the first is idle until
      // its doorbell, a day away.
      const storage = Object.assign(new MemoryStorage(), {
        close: async () => {},
      });
      const first = await openWaitingCall(storage);
      const proofOf = await answerWithoutRing(
        first.harness,
        first.root.id,
        outcome,
      );

      const registry = createRegistry();
      registry.install(browserCallExtension);
      const harness = await Harness.open(
        storage,
        { models: first.models, registry },
        context,
      );
      try {
        const root = await harness.conversation(first.root.id, context);
        const aborted = await guardCrashLoops(harness, root!, 1, context);
        expect(aborted?.tasks).toEqual([
          expect.objectContaining({ kind: "pi.tool" }),
        ]);
        const record = async () =>
          (await harness.snapshot(BrowserCallsDoc, first.root.id, context))
            ?.calls[toolCallId];
        await vi.waitFor(async () => {
          expect((await record())?.status).toBe("discarded");
        });
        expectDiscarded(await record(), outcome, proofOf.capability);
      } finally {
        await harness.close(context);
        await first.harness.close(context);
      }
    });
  },
);

test("a collected failure is delivered once: a retried report is acknowledged without a second wake", async () => {
  const { harness, root, submission, record, resultText } =
    await openWaitingCall();
  try {
    const claimed = await claimBrowserCall(
      harness,
      root.id,
      toolCallId,
      context,
      Date.now,
    );
    const failure = {
      conversationId: root.id,
      toolCallId,
      toolName: "setNetTitle",
      capability: claimed!.capability,
      canonicalInput: claimed!.input,
      disposition: "unstarted" as const,
    };
    expect(await failBrowserCall(harness, failure, context, Date.now)).toBe(
      "failed",
    );
    expect((await submission.wait(context)).status).toBe("done");
    expect((await record())?.status).toBe("failure-settled");
    expect(await resultText()).toEqual([browserCallUnstartedRefusal]);

    expect(await failBrowserCall(harness, failure, context, Date.now)).toBe(
      "failed",
    );
    expect((await record())?.status).toBe("failure-settled");
  } finally {
    await harness.close(context);
  }
});

test.each([
  ["unclaimed", false, browserCallUnstartedRefusal],
  [
    "claimed single-shot, so maybe run",
    true,
    browserCallEndedWithoutResult("stopped", "setNetTitle"),
  ],
] as const)(
  "a wait that ends before the deadline without an outcome stops the call, not expires it (%s)",
  async (_, claim, text) => {
    const { harness, root, submission, record, resultText } =
      await openWaitingCall();
    try {
      if (claim)
        await claimBrowserCall(harness, root.id, toolCallId, context, Date.now);
      await harness.abortTask((await record())!.doorbell as TaskId, context);
      expect((await submission.wait(context)).status).toBe("done");
      expect((await record())?.status).toBe("stopped");
      expect((await record())?.capability).toBeNull();
      expect(await resultText()).toEqual([text]);
    } finally {
      await harness.close(context);
    }
  },
);

test("a conversation abort stops a call still awaiting the browser", async () => {
  const { harness, root, record } = await openWaitingCall();
  try {
    await root.abort(context);
    await vi.waitFor(async () => {
      expect((await record())?.status).toBe("stopped");
    });
    expect((await record())?.capability).toBeNull();
  } finally {
    await harness.close(context);
  }
});

test("a storage failure on the wake's abort mark fails the Session, and nothing retries the wake", async () => {
  let doorbell: number | undefined;
  const storage = new (class extends MemoryStorage {
    override commit(
      ...[batches, receive, callContext]: Parameters<MemoryStorage["commit"]>
    ) {
      const marksDoorbell = batches.some((batch) =>
        batch.some(
          (write) =>
            write.type === "task" &&
            write.value.id === doorbell &&
            write.value.abortRequested,
        ),
      );
      return marksDoorbell
        ? Promise.reject(new Error("storage unavailable"))
        : super.commit(batches, receive, callContext);
    }
  })();
  const { harness, root, record } = await openWaitingCall(storage);
  doorbell = (await record())!.doorbell!;
  const abortTask = vi.spyOn(harness, "abortTask");
  const claimed = await claimBrowserCall(
    harness,
    root.id,
    toolCallId,
    context,
    Date.now,
  );

  expect(
    await finishBrowserCall(
      harness,
      {
        conversationId: root.id,
        toolCallId,
        toolName: "setNetTitle",
        capability: claimed!.capability,
        canonicalInput: claimed!.input,
        output: { applied: true },
      },
      context,
      Date.now,
    ),
  ).toBe("settled");
  const closed = await harness.closed;
  expect(closed.kind).toBe("failed");
  expect(closed.kind === "failed" && closed.error).toMatchObject({
    message: "storage unavailable",
  });
  await sleep(600);
  expect(abortTask).toHaveBeenCalledTimes(1);
});

test.each(["finish", "fail"] as const)(
  "a %s waits for a claim decision in flight, so the abandonment sweep never reads between them",
  async (outcome) => {
    const { harness, root, record } = await openWaitingCall();
    try {
      const claimed = await claimBrowserCall(
        harness,
        root.id,
        toolCallId,
        context,
        Date.now,
      );
      const proofOf = {
        conversationId: root.id,
        toolCallId,
        toolName: "setNetTitle",
        capability: claimed!.capability,
        canonicalInput: claimed!.input,
      };
      const decision = Promise.withResolvers<void>();
      const sweep = withBrowserClaimDecision(harness, () => decision.promise);
      const answering =
        outcome === "finish"
          ? finishBrowserCall(
              harness,
              { ...proofOf, output: null },
              context,
              Date.now,
            )
          : failBrowserCall(
              harness,
              { ...proofOf, disposition: "failed" },
              context,
              Date.now,
            );
      await sleep(50);
      expect((await record())?.status).toBe("claimed");
      decision.resolve();
      await sweep;
      await answering;
      expect((await record())?.status).not.toBe("claimed");
    } finally {
      await harness.close(context);
    }
  },
);
