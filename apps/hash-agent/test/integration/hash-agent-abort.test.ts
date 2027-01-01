import { expect, test } from "vitest";

/**
 * The abort route through the real boundaries of `hash-agent-fixture.ts`: what an authenticated stop answers, what it
 * stores, and what it leaves to unwind, over TCP and Postgres. A provider that ignores its cancellation until released
 * (`heldProvider({ ignoresAbort: true })`) holds a stopped run live, so the answer is shown to come from the stop's
 * stored decision, not from the run's end.
 */
import {
  abort,
  aliceIn as aliceFor,
  claimElsewhere,
  gatedPool,
  heldProvider,
  holdSessionChecks,
  keyOf,
  observe,
  pageOrigin,
  poolIsIdle,
  provider,
  send,
  serveErrors,
  settled,
  setUpHashAgentFixture,
  startServer,
  storageState,
  storedTasks,
  submissionCount,
  submit,
  submitReleasing,
  waitFor,
  withServer,
} from "./hash-agent-fixture.ts";

setUpHashAgentFixture();

const aliceIn = (conversationId: string) =>
  aliceFor(conversationId, "web-target");

const stopRequested = { status: 200, body: { status: "stop-requested" } };
const alreadySettled = { status: 200, body: { status: "already-settled" } };

/** Stops until the stop is answered other than 503, which a claim racing another request's may be. */
const abortAnswered = async (
  ...[server, request]: Parameters<typeof abort>
) => {
  let response = await abort(server, request);
  for (let attempt = 0; attempt < 50 && response.status === 503; attempt += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Retries as its client would.
    response = await abort(server, request);
  }
  return response;
};

test("a stop of nothing to stop is already settled and stores or claims nothing; one the entry or binding refuses is refused before any claim", async () => {
  await withServer(async (server) => {
    // Never created: nothing is created for the stop.
    expect(await abort(server, aliceIn("never"))).toMatchObject(alreadySettled);
    expect(await storageState(keyOf("never"))).toBeUndefined();

    // Claimed by a creating request that stopped before its first commit: no root, so nothing to stop or claim.
    await claimElsewhere(keyOf("rootless"));
    const rootless = await storageState(keyOf("rootless"));
    expect(await abort(server, aliceIn("rootless"))).toMatchObject(
      alreadySettled,
    );
    expect(await storageState(keyOf("rootless"))).toEqual(rootless);

    // Idle, its writer open here: its stop commits nothing.
    const idle = aliceIn("idle");
    await submitReleasing(server, { ...idle, body: send("done") }, settled);
    const before = await storageState(keyOf("idle"));
    expect(await abort(server, idle)).toMatchObject(alreadySettled);
    expect(await storageState(keyOf("idle"))).toEqual(before);

    // The answer is the disposition alone.
    expect((await abort(server, idle)).body).toEqual({
      status: "already-settled",
    });

    // The binding refuses another web, through the open writer, and nothing changes.
    expect(await abort(server, { ...idle, webId: "web-other" })).toMatchObject({
      status: 403,
      body: { error: "forbidden" },
    });
    expect(await storageState(keyOf("idle"))).toEqual(before);
  });

  // Cold, with no writer open: an idle conversation is settled from a read that claims nothing, and another web is
  // refused before any claim.
  await withServer(async (cold) => {
    const idle = aliceIn("idle");
    const before = await storageState(keyOf("idle"));
    expect(await abort(cold, idle)).toMatchObject(alreadySettled);
    expect(await abort(cold, { ...idle, webId: "web-other" })).toMatchObject({
      status: 403,
    });
    expect(await storageState(keyOf("idle"))).toEqual(before);

    // Bob names the same conversation ID, which is his own conversation: absent, and Alice's is untouched.
    expect(
      await abort(cold, { ...idle, session: "bob-session" }),
    ).toMatchObject(alreadySettled);
    expect(await storageState(keyOf("idle", "bob-session"))).toBeUndefined();

    // The entry's refusals, before any read of the conversation.
    expect((await abort(cold, { ...idle, session: undefined })).status).toBe(
      401,
    );
    expect((await abort(cold, { ...idle, webId: undefined })).status).toBe(400);
    expect(
      (await abort(cold, { ...idle, origin: "http://elsewhere.test" })).status,
    ).toBe(403);
    expect(
      (await abort(cold, { ...idle, contentType: "text/plain" })).status,
    ).toBe(415);
    expect(
      await abort(cold, { ...idle, body: { submissionId: "1" } }),
    ).toMatchObject({ status: 400, body: { error: "invalid-body" } });
    expect(
      await abort(cold, {
        ...idle,
        rawBody: new TextEncoder().encode('{"__proto__":1}'),
      }),
    ).toMatchObject({ status: 400, body: { error: "invalid-body" } });
    expect(
      (await abort(cold, { ...idle, rawBody: new TextEncoder().encode("{") }))
        .status,
    ).toBe(400);
    const refused = await abort(cold, idle);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(refused.headers.get("access-control-allow-origin")).toBe(pageOrigin);
    expect(await storageState(keyOf("idle"))).toEqual(before);
  });
});

test("a stop is answered once its decision is stored, while the stopped run ignores its cancellation; each later stop decides anew", async () => {
  const ignoring = heldProvider({ ignoresAbort: true });
  const alice = aliceIn("held");
  const key = keyOf("held");
  await withServer(
    async (server) => {
      const running = await submit(server, { ...alice, body: send("running") });
      await waitFor(() => ignoring.started === 1);
      const queued = await submit(server, { ...alice, body: send("queued") });
      expect(queued.body.status).toBe("queued");
      const watching = await observe(server, alice);

      const stopped = await abort(server, alice);
      expect(stopped).toMatchObject(stopRequested);
      expect(Object.keys(stopped.body)).toEqual(["status"]);

      // Stored by then: the run marked, still live, and the queued send withdrawn, with the generation still held.
      const tasks = await storedTasks(key);
      expect(tasks.filter(({ status }) => status !== "terminal")).toEqual([
        expect.objectContaining({ abort_requested: true }),
      ]);
      const shown = await watching.frameWhen(
        ({ sendReceipts }) => sendReceipts.queued?.status === "withdrawn",
      );
      expect(shown.record.state).toBe("running");
      expect(shown.record.settlements).toEqual([
        { submissionId: queued.body.submissionId, outcome: "aborted" },
      ]);
      expect(shown.record.sendReceipts.running).toEqual({
        submissionId: running.body.submissionId,
        status: "placed",
      });
      expect(shown.frame).not.toMatch(/abort_?requested|"task/iu);

      // Again while the run unwinds: it is live and marked, so there is still a stop requested, though nothing is stored.
      const marked = await storageState(key);
      expect(await abort(server, alice)).toMatchObject(stopRequested);
      expect(await storageState(key)).toEqual(marked);

      // A send admitted since is covered by the next stop, though the earlier run still unwinds.
      const late = await submit(server, { ...alice, body: send("late") });
      expect(late.body.status).toBe("queued");
      expect(await abort(server, alice)).toMatchObject(stopRequested);
      expect(
        (await submit(server, { ...alice, body: send("late") })).body,
      ).toEqual({
        submissionId: late.body.submissionId,
        clientDeliveryKey: "late",
        status: "withdrawn",
        settlement: { outcome: "aborted" },
      });
      expect(ignoring.started).toBe(1);

      // Once the run has ended, nothing is left to stop.
      ignoring.release();
      const ended = await watching.frameWhen(
        ({ state, sendReceipts }) =>
          state === "idle" && sendReceipts.running?.status === "placed",
      );
      expect(
        ended.record.settlements.find(
          ({ submissionId }) => submissionId === running.body.submissionId,
        ),
      ).toEqual({
        submissionId: running.body.submissionId,
        outcome: "aborted",
      });
      expect(await abort(server, alice)).toMatchObject(alreadySettled);
      watching.leave();
    },
    { provider: ignoring },
  );
});

test("a server closed after a stop waits for the stopped run to let go, and the next writer finishes the stop it stored", async () => {
  const ignoring = heldProvider({ ignoresAbort: true });
  const alice = aliceIn("drained");
  const key = keyOf("drained");
  const server = await startServer(ignoring);
  let closed = false;
  try {
    const running = await submit(server, { ...alice, body: send("running") });
    await waitFor(() => ignoring.started === 1);
    expect(await abort(server, alice)).toMatchObject(stopRequested);

    const closing = server.close().then(() => {
      closed = true;
    });
    // Sealed at once: no further stop is served, and no writer is opened for it.
    expect(
      (await abort(server, alice).catch(() => undefined))?.status,
    ).not.toBe(200);
    expect(closed).toBe(false);
    ignoring.release();
    await closing;

    // The close ended the run's invocation, not its task: the mark is stored, and the next writer, opened here by a
    // same-key send, honours it.
    expect(
      (await storedTasks(key)).filter(({ status }) => status !== "terminal"),
    ).toEqual([expect.objectContaining({ abort_requested: true })]);
    await withServer(async (reopened) => {
      expect(
        (
          await submitReleasing(
            reopened,
            { ...alice, body: send("running") },
            settled,
          )
        ).body,
      ).toEqual({
        submissionId: running.body.submissionId,
        clientDeliveryKey: "running",
        status: "placed",
        settlement: { outcome: "aborted" },
      });
      expect(await abort(reopened, alice)).toMatchObject(alreadySettled);
    });
  } finally {
    ignoring.release();
    await server.close();
  }
  expect(poolIsIdle()).toBe(true);
  expect(serveErrors).toEqual([]);
});

test("a stop after a restart claims the stored conversation only when it has work, stops what the last process left, and same-key sends recover the outcome", async () => {
  const alice = aliceIn("reopened");
  const key = keyOf("reopened");
  const first = await startServer();
  const startedBefore = provider.started;
  let running;
  let queued;
  try {
    running = await submit(first, { ...alice, body: send("running") });
    await waitFor(() => provider.started > startedBefore);
    queued = await submit(first, { ...alice, body: send("queued") });
    expect(queued.body.status).toBe("queued");
  } finally {
    await first.close();
  }
  const left = await storageState(key);
  expect(
    (await storedTasks(key)).some(({ status }) => status !== "terminal"),
  ).toBe(true);

  await withServer(async (second) => {
    // Two stops at once share one claim of the cold conversation; the first decided withdraws, the other finds the
    // withdrawal done and, depending on whether the stopped run has ended by then, a marked run or nothing.
    const stops = await Promise.all([
      abortAnswered(second, alice),
      abortAnswered(second, alice),
    ]);
    expect(stops.map(({ status }) => status)).toEqual([200, 200]);
    expect(stops.map(({ body }) => body.status)).toContain("stop-requested");
    expect((await storageState(key))?.owner_token).not.toBe(left?.owner_token);
    expect(
      (await submit(second, { ...alice, body: send("queued") })).body,
    ).toEqual({
      submissionId: queued.body.submissionId,
      clientDeliveryKey: "queued",
      status: "withdrawn",
      settlement: { outcome: "aborted" },
    });
    expect(
      (
        await submitReleasing(
          second,
          { ...alice, body: send("running") },
          settled,
        )
      ).body,
    ).toEqual({
      submissionId: running.body.submissionId,
      clientDeliveryKey: "running",
      status: "placed",
      settlement: { outcome: "aborted" },
    });
    expect(await submissionCount(key)).toBe(2);
  });

  // Settled now: a later stop reads that and claims nothing.
  await withServer(async (third) => {
    const idle = await storageState(key);
    expect(await abort(third, alice)).toMatchObject(alreadySettled);
    expect(await storageState(key)).toEqual(idle);
  });
});

test("a writer that lost its storage answers a stop 503 whether or not its stop would store anything, and a retry decides on the storage as stored", async () => {
  await withServer(async (server) => {
    // Idle: the stop would store nothing, but its writer's memory is not the conversation's.
    const idle = aliceIn("fenced-idle");
    await submitReleasing(server, { ...idle, body: send("done") }, settled);
    await claimElsewhere(keyOf("fenced-idle"));
    const claimed = await storageState(keyOf("fenced-idle"));
    const refused = await abort(server, idle);
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("1");
    expect(await storageState(keyOf("fenced-idle"))).toEqual(claimed);
    expect(await abort(server, idle)).toMatchObject(alreadySettled);
    expect(await storageState(keyOf("fenced-idle"))).toEqual(claimed);

    // Running: the stop's marking commit is refused, so nothing is marked or withdrawn.
    const busy = aliceIn("fenced-busy");
    await submit(server, { ...busy, body: send("running") });
    const queued = await submit(server, { ...busy, body: send("queued") });
    expect(queued.body.status).toBe("queued");
    await claimElsewhere(keyOf("fenced-busy"));
    const taken = await storageState(keyOf("fenced-busy"));
    expect((await abort(server, busy)).status).toBe(503);
    expect(await storageState(keyOf("fenced-busy"))).toEqual(taken);
    expect(
      (await storedTasks(keyOf("fenced-busy"))).every(
        ({ abort_requested }) => !abort_requested,
      ),
    ).toBe(true);

    // A retry claims the stored conversation, which still has work, and stops it.
    expect(await abort(server, busy)).toMatchObject(stopRequested);
    expect(
      (await submit(server, { ...busy, body: send("queued") })).body,
    ).toMatchObject({
      status: "withdrawn",
      settlement: { outcome: "aborted" },
    });
  });
});

test("a stop racing a conversation's first send is ordered with it: a stop that found it stops it, one that did not leaves it to answer", async () => {
  await withServer(async (server) => {
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, async (_, index) => {
        const alice = aliceIn(`race-${index}`);
        const [sent, stopped] = await Promise.all([
          submitReleasing(server, { ...alice, body: send("first") }),
          // Staggered, so stops land before, during and after the send's admission; the property holds in each.
          new Promise((resolve) => {
            setTimeout(resolve, index * 10);
          }).then(() => abortAnswered(server, alice)),
        ]);
        expect(sent.status).toBe(200);
        expect(stopped.status).toBe(200);
        const answered = await submitReleasing(
          server,
          { ...alice, body: send("first") },
          settled,
        );
        return [stopped.body.status, answered.body.settlement];
      }),
    );
    for (const [status, settlement] of outcomes) {
      expect(settlement).toEqual({
        outcome: status === "stop-requested" ? "aborted" : "completed",
      });
    }
  });
});

test("a cold stop decides from one snapshot: a run a restart interrupted is work, though a same-key send reopens it while the snapshot is read", async () => {
  const alice = aliceIn("interrupted");
  const key = keyOf("interrupted");
  const startedBefore = provider.started;
  const first = await startServer();
  let running;
  try {
    running = await submit(first, { ...alice, body: send("running") });
    await waitFor(() => provider.started > startedBefore);
  } finally {
    await first.close();
  }
  const left = await storageState(key);
  expect(
    (await storedTasks(key)).filter(({ status }) => status !== "terminal"),
  ).toEqual([expect.objectContaining({ abort_requested: false })]);

  const gated = gatedPool();
  await withServer(
    async (second) => {
      try {
        const holding = gated.hold();
        const stopping = abort(second, alice);
        await holding;
        // The stop's snapshot is fixed; a same-key send now claims the storage and resumes the interrupted run.
        const resent = await submit(second, {
          ...alice,
          body: send("running"),
        });
        expect(resent.body).toEqual(running.body);
        expect((await storageState(key))?.owner_token).not.toBe(
          left?.owner_token,
        );
        gated.release();
        expect(await stopping).toMatchObject(stopRequested);
        expect(
          (
            await submitReleasing(
              second,
              { ...alice, body: send("running") },
              settled,
            )
          ).body.settlement,
        ).toEqual({ outcome: "aborted" });
      } finally {
        gated.release();
      }
    },
    { pool: gated.pool },
  );
});

test("a stop whose writer's close begins while its decision is confirmed is refused 503, not answered from the closing writer", async () => {
  const alice = aliceIn("closing-writer");
  const gated = gatedPool();
  const server = await startServer(provider, { pool: gated.pool });
  try {
    await submitReleasing(server, { ...alice, body: send("done") }, settled);
    const holding = gated.hold("SELECT owner_token FROM");
    const stopping = abort(server, alice);
    await holding;
    // The owner token is unchanged; only the server's close began.
    const closing = server.close();
    gated.release();
    const refused = await stopping;
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("1");
    await closing;
  } finally {
    gated.release();
    await server.close();
  }
  expect(poolIsIdle()).toBe(true);
  expect(serveErrors).toEqual([]);
});

test.each(["stored", "absent"])(
  "a stop whose server begins to close while its session is checked is refused 503, its conversation %s, and reads or claims nothing",
  async (conversation) => {
    const stopped = aliceIn(`closing-${conversation}`);
    if (conversation === "stored") {
      await withServer(async (setup) => {
        await submitReleasing(
          setup,
          { ...stopped, body: send("done") },
          settled,
        );
      });
    }
    const before = await storageState(keyOf(stopped.conversationId));
    expect(before !== undefined).toBe(conversation === "stored");

    const server = await startServer();
    const checks = holdSessionChecks();
    try {
      // The server's one request: the session check held is its own, so it has arrived when the close begins.
      const stopping = abort(server, stopped);
      await checks.held;
      const closing = server.close();
      checks.release();
      const refused = await stopping;
      expect(refused.status).toBe(503);
      expect(refused.headers.get("retry-after")).toBe("1");
      await closing;
    } finally {
      checks.release();
      await server.close();
    }
    expect(await storageState(keyOf(stopped.conversationId))).toEqual(before);
    expect(poolIsIdle()).toBe(true);
    expect(serveErrors).toEqual([]);
  },
);
