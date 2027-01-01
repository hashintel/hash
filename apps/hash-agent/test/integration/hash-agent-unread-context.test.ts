/** What the model is sent, over HTTP and Postgres, when a turn's context cannot be read. */
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import {
  AssistantEntry,
  type EntryId,
  LiveDoc,
} from "@earendil-works/pi-durable";
import { expect, test } from "vitest";

import { versionLoadNote } from "@hashintel/brunch-agent";

import {
  abort,
  aliceIn,
  keyOf,
  observe,
  observedFrame,
  readStored,
  replaySectionsOf,
  reports,
  runtimePool,
  schema,
  scriptedProvider,
  setUpHashAgentFixture,
  submit,
  testDatabase,
  waitFor,
  withServer,
} from "./hash-agent-fixture.ts";
import { interceptPool } from "./postgres-test-database.ts";

import type { HashAgentServer } from "../../src/server/server.ts";
import type { Message } from "@earendil-works/pi-ai";

setUpHashAgentFixture();

/** The statement that finds the send a turn's sections come from: first as they render, then again for the request. */
const turnRead = "AND is_send";
/** The statement that finds the user entries whose version loads a request's notes come from. */
const versionLoadRead = "AND id >= $4 AND id <= $5";

const refusal =
  "The conversation's context could not be read, so nothing was sent to the model. Please retry your request.";
const secret = "SELECT secret FROM private at 10.0.0.1";

/**
 * A pool of its own, whose context reads can be failed or held: `on(fragment, around)` runs `around` in place of each
 * statement containing `fragment` in a transaction that has looked for a turn's send, told how many came before it.
 * No turn here calls a tool, so only the agent's context reads look for one and nothing else can take the fault.
 */
const faultyPool = () => {
  const { pool, setAround } = interceptPool(testDatabase().runtimePool());
  const readingTurn = new WeakSet<object>();
  return {
    pool,
    on: (
      fragment: string,
      around: (index: number, run: () => Promise<unknown>) => Promise<unknown>,
    ) => {
      let hits = 0;
      setAround((sql, run, client) => {
        if (sql.startsWith("BEGIN")) {
          readingTurn.delete(client);
        } else if (sql.includes(turnRead)) {
          readingTurn.add(client);
        }
        if (!sql.includes(fragment) || !readingTurn.has(client)) {
          return run();
        }
        hits += 1;
        return around(hits - 1, run);
      });
      return { hits: () => hits };
    },
  };
};

const firstContext = {
  words: ["Stale Word"],
  selection: [{ type: "place", id: "stale-place" }],
  interviewBudget: { level: "quick", questionCap: 4, asked: 1, remaining: 3 },
} as const;

const turnSectionsOf = (messages: readonly Message[] | undefined) => {
  const shown = replaySectionsOf(messages);
  return ["allowance", "words", "selection"].filter((key) => shown.has(key));
};

const sendTurn = async (
  server: HashAgentServer,
  conversationId: string,
  key: string,
  turnContext?: Record<string, unknown>,
) => {
  const response = await submit(server, {
    ...aliceIn(conversationId),
    body: {
      clientDeliveryKey: key,
      input: {
        text: `Text of ${key}`,
        ...(turnContext === undefined ? {} : { context: turnContext }),
      },
    },
  });
  expect(response.status).toBe(200);
  return String(response.body.submissionId);
};

/** The outcome `submissionId` settled with, once it has, waiting out Pi's retries. */
const outcomeOf = async (
  server: HashAgentServer,
  conversationId: string,
  submissionId: string,
) => {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Polls until the send settles.
    const { record } = await observedFrame(server, aliceIn(conversationId));
    const settlement = record.settlements.find(
      (settled) => settled.submissionId === submissionId,
    );
    if (settlement !== undefined) {
      return settlement.outcome;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- Paces the poll.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
  throw new Error(`Send ${submissionId} never settled.`);
};

/** The error of each failed attempt stored in the conversation, in order. */
const storedErrors = (conversationId: string) =>
  readStored(keyOf(conversationId), async (snapshot, rootId) =>
    (
      await snapshot.entriesByKinds(
        rootId,
        [AssistantEntry.kind],
        undefined,
        Number.MAX_SAFE_INTEGER as EntryId,
      )
    ).flatMap(({ model }) =>
      (model ?? []).flatMap((message) =>
        message.role === "assistant" && message.errorMessage !== undefined
          ? [message.errorMessage]
          : [],
      ),
    ),
  );

const reportsOf = (conversationId: string) =>
  reports.flatMap(({ storageKey, report }) =>
    storageKey === keyOf(conversationId) ? [report] : [],
  );

/** The status and phase the conversation's latest generation is stored at. */
const storedGenerationOf = async (conversationId: string) =>
  (
    await runtimePool().query<{ status: string; record: string }>(
      `SELECT t.status, t.record FROM "${schema}".tasks t JOIN "${schema}".storages USING (storage_id)
        WHERE storage_key = $1 AND t.kind = 'pi.generation' ORDER BY t.id DESC LIMIT 1`,
      [keyOf(conversationId)],
    )
  ).rows.map(({ status, record }) => ({
    status,
    phase: (
      JSON.parse(record) as { state: { checkpoint?: { phase?: string } } }
    ).state.checkpoint?.phase,
  }))[0];

const failRead = () => Promise.reject(new Error(secret));

test.concurrent.each([
  // A turn's sections share one read, and its request reads again: the first and second are one attempt's.
  { unread: "as its sections render", failing: 0, name: "render" },
  { unread: "as its request is sent", failing: 1, name: "request" },
])(
  "a turn whose context could not be read once, $unread, is asked again with its own sections and never with the last turn's",
  async ({ failing, name }) => {
    const id = `unread-once-${name}`;
    const faulty = faultyPool();
    const scripted = scriptedProvider();
    scripted.script([scripted.step("One."), scripted.step("Two.")]);
    await withServer(
      async (server) => {
        const first = await sendTurn(server, id, "first", firstContext);
        expect(await outcomeOf(server, id, first)).toBe("completed");
        expect(turnSectionsOf(scripted.requests[0])).toEqual([
          "allowance",
          "words",
          "selection",
        ]);

        const reads = faulty.on(turnRead, (index, run) =>
          index === failing ? failRead() : run(),
        );
        const second = await sendTurn(server, id, "second");
        expect(await outcomeOf(server, id, second)).toBe("completed");
        // Two attempts, each reading for its sections and again for its request.
        expect(reads.hits()).toBe(4);
      },
      { provider: scripted, pool: faulty.pool, checkIdle: false },
    );
    expect(scripted.requests).toHaveLength(2);
    expect(turnSectionsOf(scripted.requests[1])).toEqual([]);
    expect(JSON.stringify(scripted.requests[1])).not.toContain(refusal);
    expect(await storedErrors(id)).toEqual([refusal]);
    expect(reportsOf(id).map(({ error }) => String(error))).toContain(
      `Error: ${secret}`,
    );
  },
);

test.concurrent("a turn whose context can never be read fails unsent, telling its observers no more, and the next send is answered alone with its own sections", async () => {
  const id = "unread-always";
  const faulty = faultyPool();
  const scripted = scriptedProvider();
  scripted.script(["One.", "Third."].map((answer) => scripted.step(answer)));
  await withServer(
    async (server) => {
      const first = await sendTurn(server, id, "first", firstContext);
      expect(await outcomeOf(server, id, first)).toBe("completed");

      faulty.on(turnRead, failRead);
      const second = await sendTurn(server, id, "second");
      const observation = await observe(server, aliceIn(id));
      const behind = await sendTurn(server, id, "behind", {
        words: ["Behind Word"],
      });
      expect(await outcomeOf(server, id, second)).toBe("failed");
      expect(
        await readStored(
          keyOf(id),
          async (snapshot, rootId) =>
            (await snapshot.doc(LiveDoc, rootId)).runFailure,
        ),
      ).toMatchObject({ reason: "model_error", detail: refusal });
      expect(scripted.requests).toHaveLength(1);
      const { record } = await observation.frameWhen(
        ({ settlements }) => settlements.length === 3,
      );
      observation.leave();
      await observation.ended;
      // The failed turn has no answer row, and the send behind it is withdrawn with it.
      expect(record.state).toBe("idle");
      expect(record.sendReceipts.behind?.status).toBe("withdrawn");
      expect(record.settlements).toContainEqual({
        submissionId: behind,
        outcome: "failed",
      });
      expect(record.messages.map((message) => message.id)).toEqual([
        `send:${first}`,
        `answer:${first}`,
        `send:${second}`,
        `send:${behind}`,
      ]);
      expect(observation.received()).not.toContain("could not be read");
      expect(observation.received()).not.toContain(secret);

      faulty.on(turnRead, (_index, run) => run());
      const third = await sendTurn(server, id, "third", {
        words: ["Third Word"],
      });
      expect(await outcomeOf(server, id, third)).toBe("completed");
      expect(await outcomeOf(server, id, behind)).toBe("failed");
    },
    { provider: scripted, pool: faulty.pool, checkIdle: false },
  );
  expect(scripted.requests).toHaveLength(2);
  const answered = scripted.requests[1];
  expect(turnSectionsOf(answered)).toEqual(["words"]);
  expect(replaySectionsOf(answered).get("words")?.split("\n").at(-2)).toBe(
    '["Third Word"]',
  );
  expect(JSON.stringify(answered)).not.toContain("Text of behind");
  // Pi's three retries follow the first attempt.
  expect(await storedErrors(id)).toEqual(
    Array.from({ length: 4 }, () => refusal),
  );
});

test.concurrent("a request whose sections failed to render is refused when a reopened server resumes it, not sent with the last turn's", async () => {
  const id = "unread-resumed";
  const faulty = faultyPool();
  const scripted = scriptedProvider();
  scripted.script([scripted.step("One."), scripted.step("Never.")]);
  await withServer(
    async (server) => {
      const first = await sendTurn(server, id, "first", firstContext);
      await outcomeOf(server, id, first);
      const held = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const reads = faulty.on(turnRead, async (index, run) => {
        if (index === 0) {
          return failRead();
        }
        held.resolve();
        await release.promise;
        return run();
      });
      await sendTurn(server, id, "second");
      await held.promise;
      const closing = server.close();
      // The close has stopped the request once its task is stored as pending, so the read cannot reach a decision.
      await waitFor(
        async () => (await storedGenerationOf(id))?.status === "pending",
      );
      release.resolve();
      await closing;
      expect(reads.hits()).toBe(2);
    },
    { provider: scripted, pool: faulty.pool, checkIdle: false },
  );
  expect(scripted.requests).toHaveLength(1);
  expect((await storedGenerationOf(id))?.phase).toBe("request");
  expect(await storedErrors(id)).toEqual([]);

  const reopened = scriptedProvider();
  reopened.script([reopened.step("Two.")]);
  await withServer(
    async (server) => {
      const second = await sendTurn(server, id, "second");
      expect(await outcomeOf(server, id, second)).toBe("completed");
    },
    { provider: reopened, checkIdle: false },
  );
  expect(reopened.requests).toHaveLength(1);
  expect(turnSectionsOf(reopened.requests[0])).toEqual([]);
  expect(await storedErrors(id)).toEqual([refusal]);
});

test.concurrent("a request whose version loads could not be read is not sent without the note it owes", async () => {
  const id = "unread-version-load";
  const versionLoad = { id: "v1", decisionTime: "2026-01-01T00:00:00.000Z" };
  const faulty = faultyPool();
  const scripted = scriptedProvider();
  scripted.script([scripted.step("One.")]);
  await withServer(
    async (server) => {
      const reads = faulty.on(versionLoadRead, (index, run) =>
        index === 0 ? failRead() : run(),
      );
      const first = await sendTurn(server, id, "first", { versionLoad });
      expect(await outcomeOf(server, id, first)).toBe("completed");
      expect(reads.hits()).toBe(2);
    },
    { provider: scripted, pool: faulty.pool, checkIdle: false },
  );
  expect(scripted.requests.map((sent) => sent.at(-1))).toMatchObject([
    {
      role: "user",
      content: `${versionLoadNote(versionLoad)}\n\nText of first`,
    },
  ]);
  expect(await storedErrors(id)).toEqual([refusal]);
});

test.concurrent("a compaction is sent while its conversation's turn cannot read its context", async () => {
  const id = "unread-compaction";
  const faulty = faultyPool();
  let compacting = false;
  let answers = 0;
  // The window and the first two answers make the third turn start a background compaction.
  const scripted = scriptedProvider(75_000);
  scripted.script(
    Array.from({ length: 8 }, () => (ctx) => {
      if (JSON.stringify(ctx.messages).includes("<conversation>")) {
        compacting = true;
        return fauxAssistantMessage("Summary.");
      }
      answers += 1;
      return fauxAssistantMessage(
        "a".repeat([25_000, 78_000][answers - 1] ?? 1),
      );
    }),
  );
  await withServer(
    async (server) => {
      for (const key of ["first", "second"]) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each turn answers before the next.
        const turn = await sendTurn(server, id, key);
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each turn answers before the next.
        expect(await outcomeOf(server, id, turn)).toBe("completed");
      }
      expect(compacting).toBe(false);
      // The third turn can be answered only once a compaction has reached the provider during the fault.
      faulty.on(turnRead, (index, run) =>
        index < 2 || !compacting ? failRead() : run(),
      );
      const third = await sendTurn(server, id, "third");
      expect(await outcomeOf(server, id, third)).toBe("completed");
    },
    { provider: scripted, pool: faulty.pool, checkIdle: false },
  );
  expect(answers).toBe(3);
  expect(new Set(await storedErrors(id))).toEqual(new Set([refusal]));
});

test.concurrent("an abort while a request's context is read is an abort, not a refusal", async () => {
  const id = "unread-aborted";
  const faulty = faultyPool();
  const scripted = scriptedProvider();
  scripted.script([scripted.step("Never.")]);
  await withServer(
    async (server) => {
      const held = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      faulty.on(turnRead, async (index, run) => {
        if (index === 1) {
          held.resolve();
          await release.promise;
        }
        return run();
      });
      const first = await sendTurn(server, id, "first");
      await held.promise;
      expect((await abort(server, aliceIn(id))).status).toBe(200);
      // The stop settles the send while the read is still held.
      expect(await outcomeOf(server, id, first)).toBe("aborted");
      release.resolve();
    },
    { provider: scripted, pool: faulty.pool, checkIdle: false },
  );
  expect(scripted.requests).toEqual([]);
  expect(await storedErrors(id)).toEqual([]);
  expect(reportsOf(id)).toEqual([]);
});
