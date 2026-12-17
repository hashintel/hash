/**
 * The browser-call lifecycle as one table: each status, before and after its
 * deadline, against each browser event, with what the event returns and the
 * status it leaves. Then the parked tool's own events: parking, a wake by an
 * outcome signalled before or after the park, a crash after the outcome,
 * expiry, collecting a failed call, and an abort while parked.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type ConversationId,
  createRegistry,
  defineExtension,
  defineTool,
  type Extension,
  Harness,
  type JsonObject,
  MemoryStorage,
  type TaskId,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { describe, expect, test, vi } from "vitest";

import {
  type BrowserCallClaim,
  browserCallEndedWithoutResult,
  browserCallUnstartedRefusal,
} from "@hashintel/brunch-agent";

import {
  fauxAssistantMessage,
  fauxToolCall,
  scriptedModel,
} from "../../test/scripted-model";
import {
  admitsBrowser,
  bindBrowserDocument,
  browserCallExtension,
  type BrowserCallRecord,
  BrowserCallsDoc,
  type BrowserCallStatus,
  callTtlMs,
  claimBrowserCall,
  claimBrowserCallAs,
  claimLeaseMs,
  failBrowserCall,
  finishBrowserCall,
  hasBrowserResult,
  hasCommittedFailure,
  hasCommittedResult,
  isAdmittable,
  isAnsweredUncollected,
  isAwaitingBrowser,
  isHeld,
  isLapsedClaim,
  renewBrowserCall,
  setNetTitleTool,
  startBrowserCall,
  turnHeldUntil,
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
    browserResult: hasBrowserResult(record),
    committedFailure: hasCommittedFailure(record),
  }).toEqual({
    // `recordIn` sets no `failure`, so a discarded record here is a discarded result.
    committedResult: status === "settled" || status === "discarded",
    browserResult:
      status === "finished" || status === "settled" || status === "discarded",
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

test("a turn a live claim holds is answered from that claim's task alone, and delivered calls' tasks in one read of the live tasks", async () => {
  const reads: number[] = [];
  let inspections = 0;
  // Task 1, the claim's tool, sleeps; task 5 is completing and task 6
  // abort-marked, both live to Pi Durable but unable to collect an outcome.
  // Tasks 2 to 4 ended, so they are not live.
  const live = [
    { id: 1, abortRequested: false, state: { status: "sleeping" } },
    { id: 5, abortRequested: false, state: { status: "completing" } },
    { id: 6, abortRequested: true, state: { status: "sleeping" } },
  ];
  const harness = {
    getTask: async (id: number) => {
      reads.push(id);
      return (
        live.find((task) => task.id === id) ?? {
          abortRequested: false,
          state: { status: "terminal" },
        }
      );
    },
    inspect: async () => {
      inspections += 1;
      return { tasks: live.map((record) => ({ record })) };
    },
  } as unknown as Harness;
  const settledOn = (task: number) => ({
    ...recordIn("settled"),
    toolCallId: `delivered-${task}`,
    task,
  });
  const delivered = [2, 3, 4].map(settledOn);
  expect(
    await turnHeldUntil(
      harness,
      [...delivered, { ...recordIn("claimed"), task: 1 }],
      0,
      context,
    ),
  ).toBe(expiresAt);
  expect([reads, inspections]).toEqual([[1], 0]);

  // With no claim, a delivered call whose tool is live still holds the turn,
  // found in one read of the live tasks.
  reads.length = 0;
  expect(
    await turnHeldUntil(harness, [...delivered, settledOn(1)], 0, context),
  ).toBe("settling");
  expect([reads, inspections]).toEqual([[], 1]);

  // A delivered call whose tool is completing or abort-marked does not.
  expect(
    await turnHeldUntil(
      harness,
      [...delivered, settledOn(5), settledOn(6)],
      0,
      context,
    ),
  ).toBeUndefined();
  expect([reads, inspections]).toEqual([[], 2]);
});

/** Whether `harness`'s `setNetTitle` call is parked: its tool task sleeps, holding no invocation. */
const parkedTool = async (harness: Harness) =>
  (await harness.inspect(context)).tasks.find(
    ({ record, state }) =>
      record.kind === "pi.tool" && state.kind === "sleeping",
  );

/** A conversation whose model calls `setNetTitle` once, then answers "Done.". */
const scriptedTurn = () =>
  scriptedModel([
    fauxAssistantMessage(
      fauxToolCall("setNetTitle", input, { id: toolCallId }),
      {
        stopReason: "toolUse",
      },
    ),
    fauxAssistantMessage("Done."),
  ]);

/** `browserCallExtension` with `tool` standing in for `setNetTitle`, and `tasks`. */
const standIn = (
  tool: ToolRegistration,
  tasks: Parameters<typeof defineExtension>[0]["tasks"] = [],
) => defineExtension({ name: browserCallExtension.name, tools: [tool], tasks });

/**
 * A turn whose one `setNetTitle` call is issued, through `extension`, on a
 * Harness reading `now`. Returns once the call's record is committed;
 * `parked` waits for its park.
 */
const openWaitingCall = async ({
  storage = new MemoryStorage(),
  extension = browserCallExtension,
  now,
}: {
  readonly storage?: MemoryStorage;
  readonly extension?: Extension;
  readonly now?: () => number;
} = {}) => {
  const { models, model } = scriptedTurn();
  const registry = createRegistry();
  registry.install(extension);
  const harness = await Harness.open(
    storage,
    { models, registry, ...(now === undefined ? {} : { now }) },
    context,
  );
  const root = await harness.root(context, {
    agent: { model, extensions: [extension] },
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
  const recordIn = async (reader: Harness) =>
    (await reader.snapshot(BrowserCallsDoc, root.id, context))?.calls[
      toolCallId
    ];
  const record = () => recordIn(harness);
  await vi.waitFor(async () => {
    expect(await record()).toBeDefined();
  });
  const parked = () =>
    vi.waitFor(async () => {
      const task = await parkedTool(harness);
      expect(task).toBeDefined();
      return task!;
    });
  const resultTextIn = async (reader: Harness) => {
    const conversation = await reader.conversation(root.id, context);
    const { messages } = await conversation!.context(context);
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
  const resultText = () => resultTextIn(harness);
  return {
    harness,
    root,
    submission,
    record,
    recordIn,
    parked,
    resultText,
    resultTextIn,
    models,
  };
};

/** Claim the issued call single-shot, as the browser does; the proof its outcome carries. */
const claimIssued = async (
  harness: Harness,
  conversationId: ConversationId,
) => {
  const claimed = await claimBrowserCall(
    harness,
    conversationId,
    toolCallId,
    context,
    Date.now,
  );
  if (claimed === undefined)
    throw new Error(`${toolCallId} was not claimable.`);
  return {
    conversationId,
    toolCallId,
    toolName: "setNetTitle",
    capability: claimed.capability,
    canonicalInput: claimed.input,
  };
};

/**
 * Claim the parked call and commit the browser's outcome without its
 * signal: the outcome committed and the tool not yet woken to collect it.
 */
const answerWithoutSignal = async (
  harness: Harness,
  conversationId: ConversationId,
  outcome: "finished" | "failed",
) => {
  const proofOf = await claimIssued(harness, conversationId);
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
  return proofOf;
};

const settledText = JSON.stringify({ applied: true });

test("a parked call holds no invocation: the Harness wakes for it only at its expiry", async () => {
  const { harness, record, parked } = await openWaitingCall();
  try {
    const tool = await parked();
    const { expiresAt: callExpiry, task } = (await record())!;
    expect(tool.record.id).toBe(task);
    expect(tool.state).toEqual({ kind: "sleeping", until: callExpiry });
    expect(harness.wake()).toEqual({ active: false, at: callExpiry });
  } finally {
    await harness.close(context);
  }
});

test("an outcome signalled before the park wakes it at once", async () => {
  let runs = 0;
  let answered: Promise<"settled" | "not-issued"> | undefined;
  // Answers in the window between the issue commit and the park.
  const answering: ToolRegistration = defineTool({
    ...setNetTitleTool,
    execute: async (args, api, toolContext) => {
      runs += 1;
      const result = await setNetTitleTool.execute(args, api, toolContext);
      if (result.kind === "sleep" && answered === undefined) {
        const harness = await harnessReady.promise;
        answered = claimIssued(harness, api.conversationId).then((proofOf) =>
          finishBrowserCall(
            harness,
            { ...proofOf, output: { applied: true } },
            context,
            Date.now,
          ),
        );
        await answered;
      }
      return result;
    },
  });
  const harnessReady = Promise.withResolvers<Harness>();
  const { harness, submission, record, resultText } = await openWaitingCall({
    extension: standIn(answering),
  });
  harnessReady.resolve(harness);
  try {
    expect((await submission.wait(context)).status).toBe("done");
    expect(await answered).toBe("settled");
    expect((await record())?.status).toBe("settled");
    expect(await resultText()).toEqual([settledText]);
    // The issue run, then one run woken by the stored signal.
    expect(runs).toBe(2);
  } finally {
    await harness.close(context);
  }
});

test("an outcome committed just before the process dies is delivered on reopen, without the browser running again", async () => {
  // The first owner's woken run commits nothing until it is cancelled, as
  // when the process dies after the outcome commit; its storage stays open
  // for the next owner.
  const storage = Object.assign(new MemoryStorage(), {
    close: async () => {},
  });
  const woken = Promise.withResolvers<void>();
  const diesWhenWoken: ToolRegistration = defineTool({
    ...setNetTitleTool,
    execute: async (args, api, toolContext) => {
      if (api.wake === undefined)
        return setNetTitleTool.execute(args, api, toolContext);
      woken.resolve();
      return new Promise<never>((_resolve, reject) => {
        const signal = toolContext.abortSignal;
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    },
  });
  const first = await openWaitingCall({
    storage,
    extension: standIn(diesWhenWoken),
  });
  await first.parked();
  const proofOf = await claimIssued(first.harness, first.root.id);
  expect(
    await finishBrowserCall(
      first.harness,
      { ...proofOf, output: { applied: true } },
      context,
      Date.now,
    ),
  ).toBe("settled");
  await woken.promise;
  expect((await first.record())?.status).toBe("finished");

  const registry = createRegistry();
  registry.install(browserCallExtension);
  const harness = await Harness.open(
    storage,
    { models: first.models, registry },
    context,
  );
  harness.resume();
  try {
    const submission = await harness.submission(first.submission.id, context);
    expect((await submission!.wait(context)).status).toBe("done");
    expect(await first.recordIn(harness)).toMatchObject({
      status: "settled",
      output: { applied: true },
      capability: proofOf.capability,
    });
    expect(await first.resultTextIn(harness)).toEqual([settledText]);
  } finally {
    await harness.close(context);
    await first.harness.close(context);
  }
});

test.each([
  ["unclaimed", false, browserCallUnstartedRefusal],
  [
    "claimed single-shot, so maybe run",
    true,
    browserCallEndedWithoutResult("expired", "setNetTitle"),
  ],
] as const)(
  "a call with no outcome by its expiry ends expired (%s)",
  async (_, claim, text) => {
    let time = 0;
    const { harness, root, submission, record, parked, resultText } =
      await openWaitingCall({ now: () => time });
    try {
      await parked();
      if (claim)
        await claimBrowserCall(harness, root.id, toolCallId, context, () => 0);
      time = callTtlMs;
      harness.resume();
      expect((await submission.wait(context)).status).toBe("done");
      expect((await record())?.status).toBe("expired");
      expect((await record())?.capability).toBeNull();
      expect(await resultText()).toEqual([text]);
    } finally {
      await harness.close(context);
    }
  },
);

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
  proofOf: Awaited<ReturnType<typeof answerWithoutSignal>>,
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
      const { harness, root, record, parked } = await openWaitingCall();
      try {
        await parked();
        const proofOf = await answerWithoutSignal(harness, root.id, outcome);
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

    test("ends discarded when a later owner aborts its parked tool task", async () => {
      // A second owner opens the storage, as after a crash, and aborts the
      // tool task, as a stop or the abandoned-turn sweep does.
      const storage = Object.assign(new MemoryStorage(), {
        close: async () => {},
      });
      const first = await openWaitingCall({ storage });
      const tool = await first.parked();
      const proofOf = await answerWithoutSignal(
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
      harness.resume();
      try {
        await harness.abortTask(tool.record.id, context);
        await vi.waitFor(async () => {
          expect((await first.recordIn(harness))?.status).toBe("discarded");
        });
        expectDiscarded(
          await first.recordIn(harness),
          outcome,
          proofOf.capability,
        );
      } finally {
        await harness.close(context);
        await first.harness.close(context);
      }
    });
  },
);

test("a collected failure is delivered once: a retried report is acknowledged without a second wake", async () => {
  const { harness, root, submission, record, parked, resultText } =
    await openWaitingCall();
  try {
    await parked();
    const failure = {
      ...(await claimIssued(harness, root.id)),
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

test("a conversation abort stops a call still awaiting the browser", async () => {
  const { harness, root, record, parked } = await openWaitingCall();
  try {
    await parked();
    await root.abort(context);
    await vi.waitFor(async () => {
      expect((await record())?.status).toBe("stopped");
    });
    expect((await record())?.capability).toBeNull();
  } finally {
    await harness.close(context);
  }
});

/**
 * `setNetTitle` cut off between its issue commit and its park: the run
 * never returns its sleep, and rejects once aborted. Pi Durable runs no
 * `cancel` for such a run, so the call is left `pending`.
 */
const cutOffBeforePark: ToolRegistration = defineTool({
  ...setNetTitleTool,
  execute: async (args, api, toolContext) => {
    const result = await setNetTitleTool.execute(args, api, toolContext);
    if (result.kind !== "sleep") return result;
    return new Promise<never>((_resolve, reject) => {
      const signal = toolContext.abortSignal;
      signal?.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    });
  },
});

/** A call issued through `cutOffBeforePark`; `abort` ends its turn before it parks. */
const openCutOffCall = async () => {
  const call = await openWaitingCall({ extension: standIn(cutOffBeforePark) });
  const abort = async () => {
    await call.root.abort(context);
    const { task } = (await call.record())!;
    await vi.waitFor(async () => {
      expect(
        (await call.harness.getTask(task as TaskId, context))?.state.status,
      ).toBe("terminal");
    });
    // The gap: no `cancel` ran, so the call still looks claimable.
    expect((await call.record())?.status).not.toBe("stopped");
  };
  const issued = (await call.record())!;
  return { ...call, abort, binding: issued.binding ?? "" };
};

describe("a call whose turn is aborted after its issue commit, before its park", () => {
  test.each([
    [
      "an owner's claim",
      (harness: Harness, id: ConversationId, issuedTo: string) =>
        claimBrowserCallAs(
          harness,
          id,
          toolCallId,
          { claimant: "tab-1", binding: issuedTo },
          context,
          Date.now,
        ).then(({ status }) => status),
      "ended",
    ],
    [
      "a single-shot claim",
      (harness: Harness, id: ConversationId) =>
        claimBrowserCall(harness, id, toolCallId, context, Date.now),
      undefined,
    ],
  ] as const)(
    "refuses %s, and ends the call stopped in the same commit",
    async (_, claimCall, refused) => {
      const {
        harness,
        root,
        record,
        abort,
        binding: issuedTo,
      } = await openCutOffCall();
      try {
        expect((await record())?.status).toBe("pending");
        await abort();
        expect(await claimCall(harness, root.id, issuedTo)).toBe(refused);
        expect(await record()).toMatchObject({
          status: "stopped",
          capability: null,
          claimed: false,
        });
      } finally {
        await harness.close(context);
      }
    },
  );

  test("refuses a start for a claim made before the abort, and ends the call stopped", async () => {
    const {
      harness,
      root,
      record,
      abort,
      binding: issuedTo,
    } = await openCutOffCall();
    try {
      const claimed = await claimBrowserCallAs(
        harness,
        root.id,
        toolCallId,
        { claimant: "tab-1", binding: issuedTo },
        context,
        Date.now,
      );
      if (claimed.status !== "claimed")
        throw new Error(`${toolCallId} was not claimable.`);
      await abort();
      expect(
        await startBrowserCall(
          harness,
          root.id,
          toolCallId,
          { capability: claimed.claim.capability, binding: issuedTo },
          context,
          Date.now,
        ),
      ).toBe("refused");
      expect(await record()).toMatchObject({
        status: "stopped",
        capability: null,
        started: false,
      });
    } finally {
      await harness.close(context);
    }
  });

  test.each([
    [
      "a renewal",
      (harness: Harness, id: ConversationId, claim: BrowserCallClaim) =>
        renewBrowserCall(
          harness,
          id,
          toolCallId,
          { capability: claim.capability, binding: claim.binding },
          context,
          Date.now,
        ),
      false,
    ],
    [
      "a result",
      (harness: Harness, id: ConversationId, claim: BrowserCallClaim) =>
        finishBrowserCall(
          harness,
          {
            conversationId: id,
            toolCallId,
            toolName: claim.toolName,
            capability: claim.capability,
            canonicalInput: claim.input as JsonObject,
            binding: claim.binding,
            output: { applied: true },
          },
          context,
          Date.now,
        ),
      "not-issued",
    ],
    [
      "a failure",
      (harness: Harness, id: ConversationId, claim: BrowserCallClaim) =>
        failBrowserCall(
          harness,
          {
            conversationId: id,
            toolCallId,
            toolName: claim.toolName,
            capability: claim.capability,
            canonicalInput: claim.input as JsonObject,
            binding: claim.binding,
            disposition: "failed",
          },
          context,
          Date.now,
        ),
      "not-issued",
    ],
  ] as const)(
    "refuses %s for a claim made before the abort, ends the call stopped, and lists it not admittable",
    async (_, act, refused) => {
      const {
        harness,
        root,
        record,
        abort,
        binding: issuedTo,
      } = await openCutOffCall();
      try {
        const claimed = await claimBrowserCallAs(
          harness,
          root.id,
          toolCallId,
          { claimant: "tab-1", binding: issuedTo },
          context,
          Date.now,
        );
        if (claimed.status !== "claimed")
          throw new Error(`${toolCallId} was not claimable.`);
        await abort();
        expect(
          await admitsBrowser(harness, (await record())!, Date.now(), context),
        ).toBe(false);
        expect(await act(harness, root.id, claimed.claim)).toBe(refused);
        expect(await record()).toMatchObject({
          status: "stopped",
          capability: null,
          output: null,
        });
        expect((await record())?.failure).toBeUndefined();
      } finally {
        await harness.close(context);
      }
    },
  );
});

test.each(["finish", "fail"] as const)(
  "a %s whose signal finds the park past its deadline commits no outcome, and the woken tool ends the call expired",
  async (outcome) => {
    let time = 0;
    const { harness, root, submission, record, parked } = await openWaitingCall(
      { now: () => time },
    );
    try {
      await parked();
      const claimed = await claimBrowserCall(
        harness,
        root.id,
        toolCallId,
        context,
        () => 0,
      );
      if (claimed === undefined)
        throw new Error(`${toolCallId} was not claimable.`);
      const proofOf = {
        conversationId: root.id,
        toolCallId,
        toolName: claimed.toolName,
        capability: claimed.capability,
        canonicalInput: claimed.input,
      };
      // The route's clock still admits the call; the Harness's is past it.
      time = callTtlMs;
      expect(
        outcome === "finish"
          ? await finishBrowserCall(
              harness,
              { ...proofOf, output: { applied: true } },
              context,
              () => 0,
            )
          : await failBrowserCall(
              harness,
              { ...proofOf, disposition: "failed" },
              context,
              () => 0,
            ),
      ).toBe("not-issued");
      expect((await record())?.status).toBe("claimed");
      harness.resume();
      expect((await submission.wait(context)).status).toBe("done");
      expect((await record())?.status).toBe("expired");
    } finally {
      await harness.close(context);
    }
  },
);

test("a storage failure on the outcome commit loses the outcome and its signal together", async () => {
  let failOutcomes = false;
  const storage = new (class extends MemoryStorage {
    override commit(
      ...[batches, receive, callContext]: Parameters<MemoryStorage["commit"]>
    ) {
      const signalsTool = batches.some((batch) =>
        batch.some((write) => write.type === "task"),
      );
      return failOutcomes && signalsTool
        ? Promise.reject(new Error("storage unavailable"))
        : super.commit(batches, receive, callContext);
    }
  })();
  // Every later owner opens the same storage.
  storage.close = async () => {};
  const first = await openWaitingCall({ storage });
  await first.parked();
  const proofOf = await claimIssued(first.harness, first.root.id);
  failOutcomes = true;
  await expect(
    finishBrowserCall(
      first.harness,
      { ...proofOf, output: { applied: true } },
      context,
      Date.now,
    ),
  ).rejects.toThrow("storage unavailable");
  const closed = await first.harness.closed;
  expect(closed.kind).toBe("failed");
  failOutcomes = false;

  const registry = createRegistry();
  registry.install(browserCallExtension);
  const harness = await Harness.open(
    storage,
    { models: first.models, registry },
    context,
  );
  try {
    // Neither half committed: the call is still claimed and its tool still parked.
    expect((await first.recordIn(harness))?.status).toBe("claimed");
    expect(await parkedTool(harness)).toBeDefined();
  } finally {
    await harness.close(context);
  }
});

test.each(["finish", "fail"] as const)(
  "a %s waits for a claim decision in flight, so the abandonment sweep never reads between them",
  async (outcome) => {
    const { harness, root, record, parked } = await openWaitingCall();
    try {
      await parked();
      const proofOf = await claimIssued(harness, root.id);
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
