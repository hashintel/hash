/**
 * The observe route through the real boundaries of `hash-agent-fixture.ts`: what an authenticated observer is sent of
 * its conversation's stored state, over TCP, as writers in the same process store commits, and how each observation
 * ends. A pool whose snapshot reads can be held (`gatedPool`) places commits between a snapshot and its frame.
 */
import { randomUUID } from "node:crypto";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import {
  IncomingMessage,
  request as httpRequest,
  Server,
  ServerResponse,
} from "node:http";

import { fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { expect, test, vi } from "vitest";

import { hashAgent } from "../../src/agent/hash-agent.ts";
import { frameBudgetBytes } from "../../src/server/public-conversation.ts";
import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage.ts";
import {
  abort,
  aliceIn as aliceFor,
  claimElsewhere,
  context,
  gatedPool,
  holdSessionChecks,
  keyOf,
  minuteEachSend,
  observe,
  observedFrame,
  pageOrigin,
  poolIsIdle,
  provider,
  runtimePool,
  schema,
  scriptedProvider,
  seedAbortedSends,
  send,
  serveErrors,
  sessionCheckCount,
  setHashApiStatus,
  setSessionWebId,
  settled,
  settledFrame,
  setUpHashAgentFixture,
  startServer,
  storageRow,
  submissionCount,
  submit,
  submitReleasing,
  toolRows,
  waitFor,
  withServer,
} from "./hash-agent-fixture.ts";

import type { PoolClient } from "pg";

setUpHashAgentFixture();

const aliceIn = (conversationId: string) =>
  aliceFor(conversationId, "web-target");

type RunningServer = Awaited<ReturnType<typeof startServer>>;

const sendAs = (
  server: RunningServer,
  alice: ReturnType<typeof aliceIn>,
  key: string,
  text?: string,
) => submit(server, { ...alice, body: send(key, text) });

const settleAs = (
  server: RunningServer,
  alice: ReturnType<typeof aliceIn>,
  key: string,
  text?: string,
) => submitReleasing(server, { ...alice, body: send(key, text) }, settled);

const expectClean = () => {
  expect(poolIsIdle()).toBe(true);
  expect(serveErrors).toEqual([]);
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const spyClock = () => {
  const realNow = Date.now;
  let offset = 0;
  const spy = vi
    .spyOn(Date, "now")
    .mockImplementation(() => realNow() + offset);
  return {
    advance: (ms: number) => {
      offset += ms;
    },
    restore: () => spy.mockRestore(),
  };
};

/** Whether `promise` settles within `ms`. */
const settlesWithin = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise.then(() => true), delay(ms).then(() => false)]);

const aliceHeaders = {
  origin: pageOrigin,
  cookie: "ory_kratos_session=alice-session",
  "x-hash-web-id": "web-target",
} as const;

/**
 * Alice's observe request for `conversationId`, which can be left before it is answered; `answered` settles with its
 * status, or `undefined` once its connection closed unanswered, and `closed` settles `true` once the server's matched
 * `ServerResponse` emits `close` (after the server's own `close` listener has run).
 */
const pendingObserve = (server: RunningServer, conversationId: string) => {
  const path = `/conversations/${conversationId}/observe`;
  const closed = Promise.withResolvers<boolean>();
  let matched = false;
  let outgoing: ReturnType<typeof httpRequest> | undefined;
  const onStart = (message: unknown) => {
    if (
      typeof message !== "object" ||
      message === null ||
      !("request" in message) ||
      !("response" in message) ||
      !("server" in message)
    ) {
      return;
    }
    const { request, response, server: httpServer } = message;
    if (
      !(request instanceof IncomingMessage) ||
      !(response instanceof ServerResponse) ||
      !(httpServer instanceof Server)
    ) {
      return;
    }
    const address = httpServer.address();
    if (
      address === null ||
      typeof address === "string" ||
      address.port !== server.port ||
      request.url !== path ||
      outgoing?.socket?.localPort === undefined ||
      request.socket.remotePort !== outgoing.socket.localPort
    ) {
      return;
    }
    matched = true;
    unsubscribe("http.server.request.start", onStart);
    if (response.closed || response.destroyed) {
      closed.resolve(true);
    } else {
      response.once("close", () => closed.resolve(true));
    }
  };
  subscribe("http.server.request.start", onStart);
  outgoing = httpRequest(`${server.url}${path}`, {
    agent: false,
    headers: aliceHeaders,
  });
  const answered = new Promise<number | undefined>((resolve) => {
    const onEnd = () => {
      if (!matched) {
        unsubscribe("http.server.request.start", onStart);
        closed.resolve(false);
      }
      resolve(undefined);
    };
    outgoing.on("response", (incoming) => {
      incoming.resume();
      resolve(incoming.statusCode);
    });
    outgoing.on("error", onEnd);
    outgoing.on("close", onEnd);
  });
  outgoing.end();
  return {
    answered,
    closed: closed.promise,
    leave: () => outgoing.destroy(),
  };
};

/** Stores Alice's first send to `conversationId`, settled, through a server of its own, closed after. */
const stored = (conversationId: string) =>
  withServer(async (setup) => {
    const answer = await settleAs(setup, aliceIn(conversationId), "first");
    expect(answer.body.settlement).toEqual({ outcome: "completed" });
  });

test("an unpublished conversation is one absent frame that writes nothing; a send whose answer was lost is recovered by reconnecting", async () => {
  const alice = aliceIn("absent-first");
  const key = keyOf("absent-first");
  await withServer(async (server) => {
    const absent = await observe(server, alice);
    expect(absent.status).toBe(200);
    expect(absent.headers["content-type"]).toBe(
      "text/event-stream; charset=utf-8",
    );
    await absent.ended;
    expect(absent.frames.map(({ record }) => record)).toEqual([
      {
        conversationId: "absent-first",
        state: "absent",
        window: { olderRowsOmitted: false },
        messages: [],
        sendReceipts: {},
        settlements: [],
      },
    ]);
    expect(await storageRow(key)).toBeUndefined();

    // A storage without a root conversation is unpublished too, and observing it claims nothing.
    const unrootedKey = keyOf("absent-unrooted");
    await claimElsewhere(unrootedKey);
    const token = (await storageRow(unrootedKey))?.owner_token;
    const unrooted = await observe(server, aliceIn("absent-unrooted"));
    await unrooted.ended;
    expect(unrooted.frames.map(({ record }) => record.state)).toEqual([
      "absent",
    ]);
    expect((await storageRow(unrootedKey))?.owner_token).toBe(token);

    // The first send's answer never reaches its client: it left once the send was stored.
    const lost = httpRequest(
      `${server.url}/conversations/absent-first/submit`,
      {
        method: "POST",
        agent: false,
        headers: { ...aliceHeaders, "content-type": "application/json" },
      },
    );
    lost.on("error", () => {});
    lost.end(JSON.stringify(send("first")));
    await waitFor(async () => (await submissionCount(key)) === 1);
    lost.destroy();
    expect(await submissionCount(key)).toBe(1);

    // Reconnecting shows the send's receipt under its key; sending the key again answers the same submission.
    const reconnected = await observe(server, alice);
    const shown = await reconnected.frameWhen(
      ({ sendReceipts }) => sendReceipts.first !== undefined,
      0,
    );
    reconnected.leave();
    const again = await sendAs(server, alice, "first");
    expect(again.status).toBe(200);
    expect(shown.record.sendReceipts.first?.submissionId).toBe(
      again.body.submissionId,
    );
    expect(await submissionCount(key)).toBe(1);
  });
});

test("an observer the binding refuses is answered 403 before any byte of the stream, and nothing is claimed or sent", async () => {
  const alice = aliceIn("refused");
  const key = keyOf("refused");
  await withServer(async (server) => {
    expect((await sendAs(server, alice, "first")).status).toBe(200);
    const token = (await storageRow(key))?.owner_token;

    const otherWeb = await observe(server, { ...alice, webId: "web-other" });
    expect(otherWeb.status).toBe(403);
    expect(otherWeb.headers["content-type"]).toContain("application/json");
    expect(otherWeb.received()).not.toContain("data:");
    expect(otherWeb.body).toEqual({ error: "forbidden" });
    expect((await storageRow(key))?.owner_token).toBe(token);
    expect(await submissionCount(key)).toBe(1);

    // Another actor's same conversation ID is another conversation: unpublished, not Alice's.
    const bob = await observe(server, { ...alice, session: "bob-session" });
    await bob.ended;
    expect(bob.frames.map(({ record }) => record.state)).toEqual(["absent"]);
    expect(bob.received()).not.toContain("Text of first");

    // A root stored without a binding is never observed, and never repaired.
    const unboundKey = keyOf("refused-unbound");
    const outside = await Harness.open(
      await openPostgresStorage({
        pool: runtimePool(),
        schema,
        key: unboundKey,
      }),
      { models: provider.models, registry: createRegistry() },
      context,
    );
    await outside.root(context, {
      agent: { model: provider.model, extensions: [hashAgent] },
    });
    await outside.close(context);
    const unboundToken = (await storageRow(unboundKey))?.owner_token;
    const unbound = await observe(server, aliceIn("refused-unbound"));
    expect(unbound.status).toBe(403);
    expect(unbound.received()).not.toContain("data:");
    expect((await storageRow(unboundKey))?.owner_token).toBe(unboundToken);

    // Without a session, or without a web: refused before the binding is read.
    expect(
      (await observe(server, { ...alice, session: undefined })).status,
    ).toBe(401);
    expect((await observe(server, { ...alice, webId: undefined })).status).toBe(
      400,
    );
  });
});

test("an observer of a quiet stored conversation claims nothing, and sees the writer a later send opens", async () => {
  const alice = aliceIn("cold");
  const key = keyOf("cold");
  await stored("cold");
  const token = (await storageRow(key))?.owner_token;

  await withServer(async (server) => {
    const watching = await observe(server, alice);
    const quiet = await watching.frameWhen(() => true, 0);
    expect(quiet.record.state).toBe("idle");
    expect(quiet.record.settlements).toEqual([
      {
        submissionId: quiet.record.sendReceipts.first?.submissionId,
        outcome: "completed",
      },
    ]);
    expect((await storageRow(key))?.owner_token).toBe(token);

    const second = await sendAs(server, alice, "second");
    expect(second.status).toBe(200);
    expect((await storageRow(key))?.owner_token).not.toBe(token);
    const shown = await watching.frameWhen(
      ({ sendReceipts }) => sendReceipts.second !== undefined,
    );
    expect(shown.record.sendReceipts.second?.submissionId).toBe(
      second.body.submissionId,
    );
    watching.leave();
  });
});

test("a commit stored while a snapshot is read is not lost, whether its writer was open or opens for it", async () => {
  const gated = gatedPool();
  for (const writer of ["cold", "open"] as const) {
    const conversationId = `racing-${writer}`;
    const alice = aliceIn(conversationId);
    // oxlint-disable-next-line eslint/no-await-in-loop -- One case after the other, on the same pool.
    await stored(conversationId);
    // oxlint-disable-next-line eslint/no-await-in-loop -- One case after the other.
    await withServer(
      async (server) => {
        try {
          if (writer === "open") {
            await settleAs(server, alice, "opener");
          }
          const holding = gated.hold();
          const observing = observe(server, alice);
          await holding;
          const racing = await sendAs(server, alice, "racing");
          expect(racing.status).toBe(200);
          gated.release();
          const watching = await observing;
          const before = await watching.frameWhen(() => true, 0);
          expect(before.record.sendReceipts.racing).toBeUndefined();
          const after = await watching.frameWhen(
            ({ sendReceipts }) => sendReceipts.racing !== undefined,
          );
          expect(after.record.sendReceipts.racing?.submissionId).toBe(
            racing.body.submissionId,
          );
          watching.leave();
        } finally {
          gated.release();
        }
      },
      { pool: gated.pool },
    );
  }
});

test("a consumer that stops reading stops its observation's reads, and is sent the latest frame once it reads again, not every frame it missed", async () => {
  // 8 completed 32 KiB answers fill the 256 KiB frame budget right up to its limit.
  const answering = scriptedProvider();
  answering.script([
    ...Array.from({ length: 8 }, () => answering.step("a".repeat(32_000))),
    ...Array.from({ length: 120 }, () =>
      answering.step("Answered.", { held: true }),
    ),
  ]);
  const gated = gatedPool();
  const alice = aliceIn("slow-reader");
  const server = await startServer(answering, {
    pool: gated.pool,
    sendBudgetClock: minuteEachSend(),
  });
  let sent = 0;
  /** Sends until the observations' reads stall over 10 commits in a row; whether they did, and the keys sent. */
  const sendUntilReadsStall = async () => {
    const keys: string[] = [];
    let readsBefore = gated.reads("status = ANY(");
    let quietCommits = 0;
    while (quietCommits < 10 && keys.length < 50) {
      const clientDeliveryKey = `commit-${sent}`;
      sent += 1;
      // oxlint-disable-next-line eslint/no-await-in-loop -- One commit after another, each a new frame's worth.
      const admitted = await sendAs(server, alice, clientDeliveryKey);
      expect(admitted.status).toBe(200);
      // Settle each send via idempotent retry (no snapshot reads on gated.pool).
      // oxlint-disable-next-line eslint/no-await-in-loop -- Wait for held generation, release, then wait for settlement.
      await waitFor(() => answering.waiting > 0);
      // oxlint-disable-next-line eslint/no-await-in-loop -- Release held generation.
      await answering.release();
      // oxlint-disable-next-line eslint/no-await-in-loop -- Confirm settlement without triggering snapshot reads.
      await waitFor(
        async () =>
          (await sendAs(server, alice, clientDeliveryKey)).body.settlement !==
          undefined,
      );
      keys.push(clientDeliveryKey);
      // oxlint-disable-next-line eslint/no-await-in-loop -- Lets a woken observation start its read.
      await delay(20);
      const reads = gated.reads("status = ANY(");
      quietCommits = reads === readsBefore ? quietCommits + 1 : 0;
      readsBefore = reads;
    }
    return { stalled: quietCommits >= 10, keys };
  };
  const clock = spyClock();
  try {
    for (let turn = 0; turn < 8; turn += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Fill 8 x 32 KiB turns to reach ~256 KiB per frame.
      const completed = await settleAs(server, alice, `ask-${turn}`);
      expect(completed.body.settlement).toEqual({ outcome: "completed" });
    }

    const watching = await observe(server, alice);
    const full = await watching.frameWhen(
      ({ sendReceipts }) => sendReceipts["ask-7"] !== undefined,
      0,
    );
    // Every frame of this conversation is about as large as a frame can be.
    expect(full.bytes).toBeGreaterThan(frameBudgetBytes - 4096);
    expect(full.bytes).toBeLessThanOrEqual(frameBudgetBytes);

    // Once what it was sent fills the connection, the observation reads no more, however many commits follow.
    watching.pause();
    const { stalled, keys } = await sendUntilReadsStall();
    expect(stalled).toBe(true);
    const receivedBefore = watching.frames.length;
    watching.resume();
    const caughtUp = await watching.frameWhen(({ sendReceipts }) =>
      keys.every(
        (clientDeliveryKey) => sendReceipts[clientDeliveryKey] !== undefined,
      ),
    );
    // Frames the connection had taken before it filled, then the latest: fewer than the commits.
    expect(watching.frames.length - receivedBefore).toBeLessThan(keys.length);
    expect(caughtUp.frame).toBe((await observedFrame(server, alice)).frame);

    // A settlement reaches it, and a receipt that only changed status.
    const busy = await sendAs(server, alice, "busy");
    expect(busy.status).toBe(200);
    await watching.frameWhen(
      ({ sendReceipts }) => sendReceipts.busy !== undefined,
    );
    const queued = await sendAs(server, alice, "queued-0");
    expect(queued.body.status).toBe("queued");
    await watching.frameWhen(
      ({ sendReceipts }) => sendReceipts["queued-0"]?.status === "queued",
    );
    await waitFor(() => answering.waiting > 0);
    await answering.release();
    const settledBusy = await watching.frameWhen(({ settlements }) =>
      settlements.some(
        ({ submissionId }) => submissionId === busy.body.submissionId,
      ),
    );
    expect(settledBusy.record.sendReceipts.busy?.status).toBe("placed");
    await watching.frameWhen(
      ({ sendReceipts }) => sendReceipts["queued-0"]?.status === "placed",
    );
    await waitFor(() => answering.waiting > 0);
    await answering.release();
    await waitFor(
      async () => (await observedFrame(server, alice)).record.state === "idle",
    );

    // Three consumers stall: one leaves, one's session expires before drain, then the server closes on the third.
    setSessionWebId("drain", "web-alice");
    const leaving = await observe(server, alice);
    const revoked = await observe(server, { ...alice, session: "drain" });
    await leaving.frameWhen(() => true, 0);
    await revoked.frameWhen(() => true, 0);
    leaving.pause();
    revoked.pause();
    watching.pause();
    expect((await sendUntilReadsStall()).stalled).toBe(true);
    expect(server.observing).toBe(3);
    leaving.leave();
    await waitFor(() => server.observing === 2);
    setSessionWebId("drain");
    clock.advance(31_000);
    const readsBefore = gated.reads("status = ANY(");
    revoked.resume();
    await revoked.ended;
    await waitFor(() => server.observing === 1);
    expect(gated.reads("status = ANY(")).toBe(readsBefore);
    answering.unblock();
    await server.close();
    expect(server.observing).toBe(0);
    watching.resume();
    await watching.ended;
  } finally {
    clock.restore();
    setSessionWebId("drain");
    answering.unblock();
    await server.close();
  }
  expectClean();
});

test("sends withdrawn by an abort are shown settled, newest first among settled sends, and their rows after the transcript", async () => {
  const alice = aliceIn("withdrawn");
  const sent: Awaited<ReturnType<typeof submit>>[] = [];
  const startedBefore = provider.started;
  await withServer(async (server) => {
    sent.push(await settleAs(server, alice, "answered"));
    sent.push(await sendAs(server, alice, "running"));
    await waitFor(() => provider.started > startedBefore);
    sent.push(await sendAs(server, alice, "w-1", "First"));
    sent.push(await sendAs(server, alice, "w-2", "Second"));
    expect(sent.slice(2).map(({ body }) => body.status)).toEqual([
      "queued",
      "queued",
    ]);
    expect((await abort(server, alice)).status).toBe(200);
    provider.release();
    await settledFrame(server, alice, 4);
  });

  await withServer(async (reader) => {
    const shown = (await observedFrame(reader, alice)).record;
    const [answered, running, first, second] = sent.map(
      ({ body }) => body.submissionId,
    );
    expect(shown.state).toBe("idle");
    expect(shown.sendReceipts["w-1"]).toMatchObject({
      submissionId: first,
      status: "withdrawn",
    });
    expect(
      shown.settlements.map(({ submissionId, outcome }) => [
        submissionId,
        outcome,
      ]),
    ).toEqual([
      [second, "aborted"],
      [first, "aborted"],
      [running, "aborted"],
      [answered, "completed"],
    ]);
    expect(shown.messages.slice(-2)).toEqual([
      {
        id: `send:${String(first)}`,
        role: "user",
        submissionId: first,
        parts: [{ type: "text", text: "First", partial: false }],
      },
      {
        id: `send:${String(second)}`,
        role: "user",
        submissionId: second,
        parts: [{ type: "text", text: "Second", partial: false }],
      },
    ]);
  });
});

test("a stale writer is refused before the stream and ends a stream after it, for the client to reconnect", async () => {
  const alice = aliceIn("stale");
  const key = keyOf("stale");
  await withServer(async (server) => {
    expect((await sendAs(server, alice, "first")).status).toBe(200);
    const watching = await observe(server, alice);
    await watching.frameWhen(() => true, 0);

    // Another process claims the storage: the writer here is stale.
    await claimElsewhere(key);
    const token = (await storageRow(key))?.owner_token;
    const refused = await observe(server, alice);
    expect(refused.status).toBe(503);
    expect(refused.headers["retry-after"]).toBe("1");
    expect(refused.received()).not.toContain("data:");
    expect((await storageRow(key))?.owner_token).toBe(token);

    // The stale writer was retired: the open stream ends, and a reconnect reads the conversation as stored.
    await watching.ended;
    const reconnected = await observedFrame(server, alice);
    expect(reconnected.record.sendReceipts.first).toBeDefined();
    expect((await storageRow(key))?.owner_token).toBe(token);
  });
});

test("an observation ends when its client leaves, before its first frame, while it waits, or when the server closes, and heartbeats only while it waits", async () => {
  const alice = aliceIn("ending");
  const gated = gatedPool();
  const server = await startServer(provider, {
    pool: gated.pool,
    observeHeartbeatMs: 50,
  });
  let closed = false;
  try {
    const startedBefore = provider.started;
    expect((await sendAs(server, alice, "first")).status).toBe(200);
    // Let the background turn's own snapshot reads finish and park in the provider before arming `gated.hold()`.
    await waitFor(() => provider.started > startedBefore);
    await waitFor(poolIsIdle);

    // Before its first frame: the client leaves while the snapshot is read.
    const holding = gated.hold();
    const early = pendingObserve(server, "ending");
    await holding;
    expect(server.observing).toBe(1);
    expect(poolIsIdle()).toBe(false);
    early.leave();
    expect(await early.closed).toBe(true);
    // The observation stays tracked until the statement in flight finishes and releases its client.
    expect(server.observing).toBe(1);
    expect(poolIsIdle()).toBe(false);
    gated.release();
    await waitFor(() => server.observing === 0);
    await waitFor(poolIsIdle);

    // While it waits: heartbeats keep the connection, until the client leaves.
    const waiting = await observe(server, alice);
    await waitFor(() => waiting.heartbeats() >= 2);
    expect(waiting.frames).toHaveLength(1);
    waiting.leave();
    await waitFor(() => server.observing === 0);

    // The server's close ends a waiting stream, and one whose client stopped reading (for one whose writes backed up,
    // see the slow consumer's test).
    const idle = await observe(server, alice);
    const paused = await observe(server, alice);
    paused.pause();
    for (const clientDeliveryKey of ["c-1", "c-2", "c-3"]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Commits the paused consumer does not read.
      await sendAs(server, alice, clientDeliveryKey);
    }
    expect(server.observing).toBe(2);
    provider.release();
    await server.close();
    closed = true;
    await idle.ended;
    // Its end is behind the frames it did not read.
    paused.resume();
    await paused.ended;
    expect(server.observing).toBe(0);
  } finally {
    gated.release();
    provider.release();
    if (!closed) {
      await server.close();
    }
  }
  expectClean();
});

test("an observation left, or whose server closes, while its session is checked starts nothing after the check, and leaves the check to the requests that share it", async () => {
  const alice = aliceIn("held-session");
  await stored("held-session");
  const gated = gatedPool();
  // A new server knows no session yet: its check goes to hash-api.
  await withServer(
    async (server) => {
      const checks = holdSessionChecks();
      try {
        const readsBefore = gated.reads();
        const leaving = pendingObserve(server, "held-session");
        await checks.held;
        await waitFor(() => server.observing === 1);
        leaving.leave();
        await waitFor(() => server.observing === 0);

        // Another observer of the same session shares the check in flight, which the one that left did not cancel.
        const checksBefore = sessionCheckCount();
        const staying = observe(server, alice);
        await waitFor(() => server.observing === 1);
        await delay(100);
        expect(sessionCheckCount()).toBe(checksBefore);
        checks.release();
        const stayed = await staying;
        expect(stayed.status).toBe(200);
        expect(
          (await stayed.frameWhen(() => true, 0)).record.sendReceipts.first,
        ).toBeDefined();
        stayed.leave();
        await waitFor(() => server.observing === 0);
        // Only the observer that stayed read a snapshot.
        expect(gated.reads()).toBe(readsBefore + 1);
      } finally {
        checks.release();
      }
    },
    { pool: gated.pool },
  );

  const closingServer = await startServer(provider, { pool: gated.pool });
  const closingChecks = holdSessionChecks();
  try {
    const waiting = pendingObserve(closingServer, "held-session");
    await closingChecks.held;
    await waitFor(() => closingServer.observing === 1);
    const readsBefore = gated.reads();
    // The close does not wait for the check.
    expect(await settlesWithin(closingServer.close(), 2_000)).toBe(true);
    expect(closingServer.observing).toBe(0);
    expect(await waiting.answered).toBe(503);
    closingChecks.release();
    await delay(100);
    expect(gated.reads()).toBe(readsBefore);
  } finally {
    closingChecks.release();
    await closingServer.close();
  }
  expectClean();
});

test("an observation left during a statement of its snapshot starts no statement after it but the rollback, and releases its client", async () => {
  const alice = aliceIn("held-history");
  const gated = gatedPool();
  await withServer(
    async (server) => {
      try {
        for (const clientDeliveryKey of ["first", "second"]) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- Each send settles before the next.
          await settleAs(server, alice, clientDeliveryKey);
        }
        // Held once its scan of settled sends returns, with the rows' reads still to come.
        const holding = gated.hold("ORDER BY id DESC LIMIT");
        const leaving = pendingObserve(server, "held-history");
        const checkout = await holding;
        const issued = gated.statementsOf(checkout).length;
        leaving.leave();
        expect(await leaving.closed).toBe(true);
        gated.release();
        await waitFor(() => server.observing === 0);
        await waitFor(poolIsIdle);
        expect(gated.statementsOf(checkout).slice(issued)).toEqual([
          "ROLLBACK",
        ]);
      } finally {
        gated.release();
      }
    },
    { pool: gated.pool },
  );
});

// `pg` cannot withdraw a checkout it queued: the observation leaves it, and the client it hands over later is released
// unused, unawaited by the server's close.
test("an observation waiting for a client of a saturated pool ends when its client leaves or its server closes, and a client handed to it late is released unused", async () => {
  await stored("saturated");
  const gated = gatedPool();
  const server = await startServer(provider, { pool: gated.pool });
  const pool = runtimePool();
  const taken: PoolClient[] = [];
  try {
    await waitFor(poolIsIdle);
    taken.push(
      ...(await Promise.all(
        Array.from({ length: pool.options.max }, () => pool.connect()),
      )),
    );
    const leaving = pendingObserve(server, "saturated");
    await waitFor(() => pool.waitingCount === 1);
    expect(server.observing).toBe(1);
    leaving.leave();
    await waitFor(() => server.observing === 0);

    const waiting = pendingObserve(server, "saturated");
    await waitFor(() => pool.waitingCount === 2);
    expect(await settlesWithin(server.close(), 2_000)).toBe(true);
    expect(server.observing).toBe(0);
    expect(await waiting.answered).toBe(503);

    const statementsBefore = gated.statementCount();
    for (const client of taken.splice(0)) {
      client.release();
    }
    await waitFor(poolIsIdle);
    expect(gated.statementCount()).toBe(statementsBefore);
  } finally {
    for (const client of taken) {
      client.release();
    }
    await server.close();
  }
  expectClean();
});

test("a writer retired while an observation's first snapshot is read is refused 503 before the stream, though the snapshot still names it", async () => {
  const alice = aliceIn("retired-early");
  const key = keyOf("retired-early");
  const gated = gatedPool();
  await withServer(
    async (server) => {
      try {
        expect((await sendAs(server, alice, "first")).status).toBe(200);
        const holding = gated.hold("status = ANY(");
        const observing = observe(server, alice);
        await holding;

        // Another process claims the storage. The writer here is retired: by another observation, which finds it fenced
        // (503), unless the writer's own next commit found it first (then that observation reads the storage as stored).
        await claimElsewhere(key);
        const token = (await storageRow(key))?.owner_token;
        const retiring = await observe(server, alice);
        retiring.leave();
        await retiring.ended;
        gated.release();

        const refused = await observing;
        expect(refused.status).toBe(503);
        expect(refused.headers["retry-after"]).toBe("1");
        expect(refused.received()).not.toContain("data:");
        expect((await storageRow(key))?.owner_token).toBe(token);
      } finally {
        gated.release();
      }
    },
    { pool: gated.pool },
  );
});

test("a send whose body ends after the server began to close is refused and opens no writer, while an observation holds the close open", async () => {
  const alice = aliceIn("sealing");
  const lateKey = keyOf("sealing-late");
  const gated = gatedPool();
  const server = await startServer(provider, { pool: gated.pool });
  let closing: Promise<void> | undefined;
  try {
    await settleAs(server, alice, "first");
    // The observation's first snapshot is held: the close waits for it.
    const holding = gated.hold();
    const observing = observe(server, alice);
    await holding;

    // A send to a new conversation is inside its body when the close begins.
    const body = JSON.stringify(send("late"));
    const late = httpRequest(
      `${server.url}/conversations/sealing-late/submit`,
      {
        method: "POST",
        agent: false,
        headers: {
          ...aliceHeaders,
          "content-type": "application/json",
          "content-length": String(Buffer.byteLength(body)),
        },
      },
    );
    const lateStatus = new Promise<number | undefined>((resolve) => {
      late.on("response", (incoming) => {
        incoming.resume();
        resolve(incoming.statusCode);
      });
      late.on("error", () => {
        resolve(undefined);
      });
    });
    late.write(body.slice(0, 10));
    await delay(100);
    closing = server.close();
    late.end(body.slice(10));
    expect(await lateStatus).toBe(503);
    expect(await storageRow(lateKey)).toBeUndefined();

    // The observation ends before its first frame, and the close with it.
    gated.release();
    expect((await observing).status).toBe(503);
    await closing;
  } finally {
    gated.release();
    provider.release();
    await (closing ?? server.close());
  }
  expect(server.observing).toBe(0);
  expect(await storageRow(lateKey)).toBeUndefined();
  expectClean();
});

test("GET /observe keyset-pages >32 committed tool calls in bounded PG queries, pins latest answer with 64 pairs, excludes gap tools, and recovers excluded sends by key", async () => {
  const gated = gatedPool();
  const scripted = scriptedProvider(2_000_000);
  scripted.script([
    // Turn 1 (pinned): 36 activate_skill calls on one shared assistant_id (>32 keyset page), then endTurn ledger_commit.
    scripted.step(
      Array.from({ length: 36 }, (_unused, index) =>
        fauxToolCall(
          "activate_skill",
          { name: "eliciting" },
          { id: `p-${index}` },
        ),
      ),
      { tools: true },
    ),
    scripted.step(
      [
        fauxText("Pinned answer."),
        fauxToolCall(
          "ledger_commit",
          {
            entries: [["entity/create", { name: "Pinned", kind: "resource" }]],
            endTurn: true,
          },
          { id: "p-36" },
        ),
      ],
      { tools: true },
    ),
    // Turn 2 (excluded gap): 3 tool rounds that exhaust maxTurns: 3 -> failed.
    ...Array.from({ length: 3 }, (_unused, index) =>
      scripted.step(
        [
          fauxToolCall(
            "activate_skill",
            { name: "modelling" },
            { id: `g-${index + 1}` },
          ),
        ],
        { tools: true },
      ),
    ),
    ...Array.from({ length: 8 }, () => scripted.step("Held.", { held: true })),
  ]);

  const alice = aliceIn("observe-keyset-pinned-gap");
  const expectOrderedUniqueTools = (
    rows: ReturnType<typeof toolRows>,
    expectedNames: readonly string[],
  ) => {
    const taskIds = rows.map(({ id }) => Number(id.replace("tool:", "")));
    expect(new Set(taskIds).size).toBe(taskIds.length);
    expect(taskIds).toEqual(taskIds.toSorted((left, right) => left - right));
    expect(
      rows.map((row) => {
        const part = row.parts[0];
        return part?.type === "toolCall"
          ? (part.input.name ?? part.toolName)
          : undefined;
      }),
    ).toEqual(expectedNames);
  };

  const expectSqlCounts = (
    checks: readonly (readonly [parts: readonly string[], count: number])[],
  ) => {
    const statements = gated.lastRead().map(({ text }) => text);
    expect(
      checks.map(([parts]) => [
        parts,
        statements.filter((sql) => parts.every((part) => sql.includes(part)))
          .length,
      ]),
    ).toEqual(checks);
  };

  const { pinnedId, excludedId, abortedIds } = await withServer(
    async (server) => {
      const first = await sendAs(server, alice, "pinned", "First");
      expect(first.status).toBe(200);
      await settledFrame(server, alice, 1);

      const second = await sendAs(server, alice, "excluded-failed", "Second");
      expect(second.status).toBe(200);
      await settledFrame(server, alice, 2);

      // Normal observation before aborts: 40 calls across 2 keyset pages on 1 shared assistant_id + gap turn.
      const normal = await observedFrame(server, alice);
      expectOrderedUniqueTools(toolRows(normal.record), [
        ...Array.from({ length: 36 }, () => "eliciting"),
        "ledger_commit",
        "modelling",
        "modelling",
        "modelling",
      ]);
      expectSqlCounts([
        [["entries WHERE storage_id"], 1],
        [["WITH targets(answer_id)"], 1],
        [["JOIN", "tasks t"], 2],
        [["(t.assistant_id, e.by_task_id) <"], 1],
        [["tasks WHERE storage_id"], 0],
        [["status = ANY"], 1],
      ]);

      // 64 aborts + 1 failed gap = 65 unanswered sends -> triggers LIMIT 1 done fallback to pin Turn 1.
      const ids = await seedAbortedSends(server, alice, scripted, 64, "u");
      return {
        pinnedId: String(first.body.submissionId),
        excludedId: String(second.body.submissionId),
        abortedIds: ids,
      };
    },
    {
      provider: scripted,
      pool: gated.pool,
      maxTurns: 3,
      sendBudgetClock: minuteEachSend(),
    },
  );

  // Writerless cold reopen: 64 retained pairs (newest 63 aborts + pinned), 36 pinned calls across 2 keyset pages,
  // gap turn + its 2 modelling calls omitted, and excluded send still recoverable by its delivery key.
  await withServer(
    async (server) => {
      const cold = await observedFrame(server, alice);
      expect(cold.bytes).toBeLessThanOrEqual(frameBudgetBytes);
      expect(cold.record.window.olderRowsOmitted).toBe(true);
      expect(Object.keys(cold.record.sendReceipts)).toHaveLength(64);
      expect(cold.record.sendReceipts.pinned).toEqual({
        submissionId: pinnedId,
        status: "placed",
      });
      expect(cold.record.sendReceipts["excluded-failed"]).toBeUndefined();
      expect(
        cold.record.settlements.map(({ submissionId }) => submissionId),
      ).toEqual([
        ...abortedIds
          .slice(1)
          .toSorted((left, right) => Number(right) - Number(left)),
        pinnedId,
      ]);
      expect(
        cold.record.messages.some(
          (message) =>
            message.role === "user" &&
            message.parts[0]?.type === "text" &&
            message.parts[0].text === "Second",
        ),
      ).toBe(false);
      expectOrderedUniqueTools(toolRows(cold.record), [
        ...Array.from({ length: 36 }, () => "eliciting"),
        "ledger_commit",
      ]);

      expectSqlCounts([
        [["status = ANY"], 2],
        [["JOIN", "tasks t"], 3],
        [["(t.assistant_id, e.by_task_id) <"], 1],
        [["SELECT MIN(u.id)"], 2],
        [["tasks WHERE storage_id"], 0],
        [["WITH targets(answer_id)"], 1],
      ]);

      expect(
        await sendAs(server, alice, "excluded-failed", "Second"),
      ).toMatchObject({
        status: 200,
        body: { submissionId: excludedId, settlement: { outcome: "failed" } },
      });
    },
    { provider: scriptedProvider(2_000_000), pool: gated.pool },
  );
});

test("an observation reuses the 30s session cache, then ends cleanly before subsequent frames or heartbeats when revoked or actor changes", async () => {
  const alice = aliceIn("recheck");
  const observer = { ...alice, session: "recheck" };
  const clock = spyClock();
  setSessionWebId("recheck", "web-alice");
  const server = await startServer(provider, { observeHeartbeatMs: 150 });
  const put = (key: string) => settleAs(server, alice, key);
  try {
    await put("first");
    const watching = await observe(server, observer);
    await watching.frameWhen(({ sendReceipts }) => "first" in sendReceipts, 0);
    clock.advance(10_000);
    const checks = sessionCheckCount();
    await put("cached");
    await watching.frameWhen(({ sendReceipts }) => "cached" in sendReceipts);
    expect(sessionCheckCount()).toBe(checks);
    setSessionWebId("recheck");
    clock.advance(31_000);
    await put("revoked");
    await watching.ended;
    expect(watching.received()).not.toContain('"revoked"');
    await waitFor(() => server.observing === 0);
    setSessionWebId("recheck", "web-alice");
    const hb = await observe(server, observer);
    await waitFor(() => hb.heartbeats() >= 1);
    setSessionWebId("recheck", "web-bob");
    clock.advance(31_000);
    const hbBefore = hb.heartbeats();
    await hb.ended;
    expect(hb.heartbeats()).toBe(hbBefore);
    await waitFor(() => server.observing === 0);
  } finally {
    clock.restore();
    setSessionWebId("recheck");
    await server.close();
  }
  expectClean();
});

test("a session that ended, changed actor or cannot be checked while the first frame was prepared is refused with nothing of the conversation, and one still valid gets the frame", async () => {
  await stored("first-frame");
  const observer = { ...aliceIn("first-frame"), session: "first-frame" };
  const gated = gatedPool();
  const clock = spyClock();
  /**
   * An observation whose first snapshot is read before `meanwhile`, and answered after it. A writer opened while it
   * waits closes only once the observation no longer follows the conversation.
   */
  const observeAcross = async (meanwhile: () => void) => {
    setSessionWebId("first-frame", "web-alice");
    // A new server knows no session yet, so the first check is the admission's.
    return withServer(
      async (server) => {
        try {
          const holding = gated.hold();
          const observing = observe(server, observer);
          await holding;
          expect(
            (await settleAs(server, aliceIn("first-frame"), randomUUID()))
              .status,
          ).toBe(200);
          expect(server.writers).toBe(1);
          const admittedAt = sessionCheckCount();
          meanwhile();
          gated.release();
          const answered = await observing;
          const rechecks = sessionCheckCount() - admittedAt;
          if (answered.status === 200) {
            await answered.frameWhen(() => true, 0);
          }
          answered.leave();
          await answered.ended;
          await waitFor(() => server.observing === 0);
          await waitFor(() => server.writers === 0);
          return { answered, rechecks };
        } finally {
          gated.release();
        }
      },
      { pool: gated.pool, idleSweepMs: 20 },
    );
  };
  try {
    for (const { end, status, error, retryAfter } of [
      {
        end: () => setSessionWebId("first-frame"),
        status: 401,
        error: "unauthorized",
      },
      {
        end: () => setSessionWebId("first-frame", "web-bob"),
        status: 403,
        error: "forbidden",
      },
      {
        end: () => setHashApiStatus(500),
        status: 503,
        error: "unavailable",
        retryAfter: "1",
      },
    ]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Each case changes the one session and clock.
      const { answered, rechecks } = await observeAcross(() => {
        end();
        clock.advance(31_000);
      });
      setHashApiStatus(200);
      expect(answered.status).toBe(status);
      expect(answered.headers["content-type"]).toBe("application/json");
      expect(answered.headers["retry-after"]).toBe(retryAfter);
      // The whole answer, so nothing of the conversation is in it.
      expect(answered.received()).toBe(JSON.stringify({ error }));
      expect(rechecks).toBe(1);
    }

    for (const { elapsed, checks } of [
      { elapsed: 31_000, checks: 1 },
      { elapsed: 10_000, checks: 0 },
    ]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Each case moves the one clock.
      const { answered, rechecks } = await observeAcross(() =>
        clock.advance(elapsed),
      );
      expect(answered.status).toBe(200);
      expect(answered.frames[0]?.record.sendReceipts.first).toBeDefined();
      expect(rechecks).toBe(checks);
    }
  } finally {
    clock.restore();
    setHashApiStatus(200);
    setSessionWebId("first-frame");
  }
  expectClean();
});

test("an observation left, or whose server closes, while its session is checked again before its first frame sends no frame and leaves nothing running", async () => {
  await stored("held-recheck");
  const gated = gatedPool();
  const clock = spyClock();
  /** Runs `end` once an observation's first frame is ready and the check that follows it is held at hash-api. */
  const duringRecheck = async (
    server: RunningServer,
    end: (observing: ReturnType<typeof pendingObserve>) => Promise<void>,
  ) => {
    const holding = gated.hold();
    const observing = pendingObserve(server, "held-recheck");
    await holding;
    clock.advance(31_000);
    const checks = holdSessionChecks();
    try {
      gated.release();
      expect(await settlesWithin(checks.held, 5_000)).toBe(true);
      expect(server.observing).toBe(1);
      const statements = gated.statementCount();
      // The check is still held when the observation ends.
      await end(observing);
      expect(server.observing).toBe(0);
      expect(poolIsIdle()).toBe(true);
      expect(gated.statementCount()).toBe(statements);
    } finally {
      gated.release();
      checks.release();
    }
  };
  const server = await startServer(provider, { pool: gated.pool });
  try {
    await duringRecheck(server, async (observing) => {
      observing.leave();
      expect(await observing.closed).toBe(true);
      await waitFor(() => server.observing === 0);
      expect(await observing.answered).toBeUndefined();
    });
    await duringRecheck(server, async (observing) => {
      expect(await settlesWithin(server.close(), 2_000)).toBe(true);
      expect(await observing.answered).toBe(503);
    });
  } finally {
    clock.restore();
    await server.close();
  }
  expectClean();
});
