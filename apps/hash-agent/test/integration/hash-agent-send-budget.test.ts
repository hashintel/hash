/**
 * The actors' send budget over HTTP and Postgres: what counts as a new send, what a send that was not stored gives
 * back, and what a refused send leaves unopened.
 */
import { expect, test } from "vitest";

import { createConversationRegistry } from "../../src/server/conversation-registry.ts";
import { createSendBudget } from "../../src/server/shared/send-budget.ts";
import {
  ConversationUnavailable,
  submitToConversation,
} from "../../src/server/submit.ts";
import { submitRequestId } from "../../src/shared/send-identity.ts";
import {
  abort,
  actorKeyOf,
  aliceIn,
  claimElsewhere,
  gatedPool,
  heldProvider,
  keyOf,
  observedFrame,
  runtimePool,
  schema,
  scriptedProvider,
  send,
  serveErrors,
  settledFrame,
  setUpHashAgentFixture,
  snapshotStart,
  startServer,
  storageRow,
  storedDocuments,
  submissionCount,
  submit,
  testDatabase,
  withServer,
} from "./hash-agent-fixture.ts";
import { interceptPool } from "./postgres-test-database.ts";

import type { HashAgentServer } from "../../src/server/server.ts";
import type { ReserveSend } from "../../src/server/shared/send-budget.ts";
import type { Pool, PoolClient } from "pg";

setUpHashAgentFixture();

const comment = { id: "n1", records: ["e1"], quote: "Intake", text: "Rename" };
const commentsBody = (clientDeliveryKey: string) => ({
  clientDeliveryKey,
  input: { comments: [comment] },
});

/** A send's status, with its `Retry-After` when it is refused with one. */
const sendTo = async (
  server: HashAgentServer,
  conversationId: string,
  key: string,
  overrides: Partial<Parameters<typeof submit>[1]> = {},
) => {
  const { status, headers } = await submit(server, {
    ...aliceIn(conversationId),
    body: send(key),
    ...overrides,
  });
  const retryAfter = headers.get("retry-after");
  return retryAfter === null ? status : `${status} after ${retryAfter}`;
};

/** Admits 7 new sends to each of 4 new rooms, text and comments in turn: 28 of 30, each room one short of saturation. */
const fillRooms = async (server: HashAgentServer, prefix: string) => {
  const rooms = ["a", "b", "c", "d"].map((room) => `${prefix}-${room}`);
  for (const key of rooms.flatMap((room) =>
    Array.from({ length: 7 }, (_unused, index) => `${room}-${index}`),
  )) {
    const body = Number(key.at(-1)) % 2 === 0 ? send(key) : commentsBody(key);
    // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential sends.
    expect(await sendTo(server, key.slice(0, -2), key, { body })).toBe(200);
  }
  return rooms;
};

test("an actor's new sends share 30 a minute across conversations and body kinds; refusals, retries, stops and observations are free", async () => {
  let now = 0;
  await withServer(
    async (server) => {
      const tooLong = { body: send("long", "x".repeat(32_001)) };
      const expectFree = async (room: string) => {
        expect([
          await sendTo(server, room, "no", { session: undefined }),
          await sendTo(server, room, "no", { webId: "web-other" }),
          await sendTo(server, room, "no", tooLong),
          await sendTo(server, room, `${room}-0`),
          (await abort(server, aliceIn("unopened"))).status,
        ]).toEqual([401, 403, 413, 200, 200]);
        await observedFrame(server, aliceIn(room));
      };
      const rooms = await fillRooms(server, "shared");
      await expectFree("shared-a");

      // Of four concurrent sends to four conversations, two take the last places.
      now = 15_500;
      const raced = await Promise.all(
        rooms.map((room) => sendTo(server, room, "raced")),
      );
      expect(raced.map(String).toSorted()).toEqual([
        "200",
        "200",
        "429 after 45",
        "429 after 45",
      ]);
      const full = rooms[raced.indexOf(200)] ?? "";
      const spare = rooms[raced.indexOf("429 after 45")] ?? "";
      expect(await submissionCount(keyOf(spare))).toBe(7);

      // Out of budget, every earlier answer still comes first, and another actor sends.
      await expectFree(spare);
      expect(await sendTo(server, full, "raced")).toBe(200);
      expect(await sendTo(server, full, "ninth")).toBe("503 after 1");
      const bob = { session: "bob-session", webId: "web-bob" };
      expect(await sendTo(server, spare, "bob", bob)).toBe(200);

      now = 59_999;
      const body = commentsBody("over");
      expect(await sendTo(server, spare, "over", { body })).toBe("429 after 1");
      now = 60_000;
      expect(await sendTo(server, spare, "over", { body })).toBe(200);
    },
    { sendBudgetClock: () => now },
  );
});

test("a send whose commit rolled back or was fenced is given back; one that is or may be stored stays counted", async () => {
  const { pool, setAround } = interceptPool(runtimePool());
  const key = keyOf("faults");
  await withServer(
    async (server) => {
      await fillRooms(server, "failing");
      /**
       * Sends `sendKey`, failing one statement of its own, whatever else runs on the pool: the `INSERT` of its
       * submission, the `COMMIT` on that same client, or the read of its receipt after it, on any client. PostgreSQL
       * refuses the statement, or its reply is lost.
       */
      const failAt = async (
        at: "INSERT" | "COMMIT" | "receipt",
        sendKey: string,
        replyLost = false,
      ) => {
        const requestId = submitRequestId(sendKey);
        let sender: PoolClient | undefined;
        let committing = false;
        let failed = false;
        const stepOf = (
          sql: string,
          client: PoolClient,
          params: readonly unknown[],
        ) => {
          if (sender === undefined) {
            if (
              sql.includes("INSERT INTO") &&
              sql.includes(".submissions") &&
              params.flat().includes(requestId)
            ) {
              sender = client;
              return "INSERT";
            }
          } else if (!committing) {
            if (client === sender && sql === "COMMIT") {
              committing = true;
              return "COMMIT";
            }
          } else if (
            sql.includes("request_id =") &&
            params.includes(requestId)
          ) {
            return "receipt";
          }
          return undefined;
        };
        setAround(async (sql, run, client, params) => {
          if (failed || stepOf(sql, client, params) !== at) {
            return run();
          }
          failed = true;
          if (!replyLost) {
            return client.query("SELECT 1 / 0");
          }
          await run();
          throw Object.assign(new Error("lost"), { code: "ECONNRESET" });
        });
        const answered = await sendTo(server, "faults", sendKey);
        setAround((_sql, run) => run());
        expect(failed).toBe(true);
        expect([500, "503 after 1"]).toContain(answered);
      };

      // The 29th is stored, though its receipt could not be read.
      await failAt("receipt", "unread");
      expect(await submissionCount(key)).toBe(1);

      // None of these is stored, so the 30th place stays free.
      await failAt("INSERT", "last");
      await failAt("COMMIT", "last");
      expect(await sendTo(server, "faults", "unread")).toBe(200);
      await claimElsewhere(key);
      expect(await sendTo(server, "faults", "last")).toBe("503 after 1");
      expect(await submissionCount(key)).toBe(1);

      // The 30th is committed, but the reply was lost.
      await failAt("COMMIT", "last", true);
      expect(await submissionCount(key)).toBe(2);
      expect(await sendTo(server, "faults", "last")).toBe(200);
      expect(await sendTo(server, "faults", "next")).toBe("429 after 60");
      serveErrors.splice(0);
    },
    { pool, sendBudgetClock: () => 0 },
  );
});

/**
 * Sends to new rooms, one after another, until one is refused 429: how many of the minute's places were left. Throws
 * once 35 are stored, more than a minute admits.
 */
const placesLeft = async (server: HashAgentServer, prefix: string) => {
  for (let count = 0; count < 35; count += 1) {
    const room = `${prefix}-${Math.floor(count / 8)}`;
    // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential sends.
    const answered = await sendTo(server, room, `place-${count}`);
    if (answered !== 200) {
      expect(answered).toMatch(/^429 after/u);
      return count;
    }
  }
  throw new Error(`35 sends to ${prefix} were stored and none refused.`);
};

/** Stores `sends` sends in each of `rooms` on a server that closes while its model still holds the first of each. */
const storeInterrupted = async (rooms: Record<string, number>) => {
  const server = await startServer(heldProvider());
  try {
    for (const [room, sends] of Object.entries(rooms)) {
      for (let index = 0; index < sends; index += 1) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential sends.
        expect(await sendTo(server, room, `${room}-${index}`)).toBe(200);
      }
    }
  } finally {
    await server.close();
  }
};

const storageCount = async () =>
  Number(
    (
      await runtimePool().query<{ count: string }>(
        `SELECT count(*) FROM "${schema}".storages`,
      )
    ).rows[0]?.count,
  );

/** `submitToConversation` as the server calls it, on a registry of its own, for Alice's text send `key`. */
const directSubmit = (reserveSend: ReserveSend, pool: Pool = runtimePool()) => {
  const { models, model } = heldProvider();
  const conversations = createConversationRegistry({
    pool,
    schema,
    models,
    onReport: () => {},
    onCloseError: (_storageKey, error) => {
      throw error;
    },
  });
  return {
    conversations,
    submitDirectly: (conversationId: string, key: string) =>
      submitToConversation(
        { pool, schema, conversations, model, maxTurns: 1, reserveSend },
        {
          storageKey: keyOf(conversationId),
          conversationId,
          binding: {
            actorKey: actorKeyOf("alice-session"),
            webId: "web-alice",
          },
        },
        {
          clientDeliveryKey: key,
          input: { kind: "text", text: key },
          tooLarge: false,
        },
      ),
  };
};

test("an actor out of budget stores and opens nothing with conversations never used, and is still answered what does not count", async () => {
  await storeInterrupted({ "cold-room": 2, "cold-full": 8 });
  await withServer(
    async (server) => {
      expect(await placesLeft(server, "spending")).toBe(30);
      const storages = await storageCount();
      const unused = Array.from({ length: 20 }, (_, index) => `new-${index}`);
      expect(
        await Promise.all(unused.map((room) => sendTo(server, room, "first"))),
      ).toEqual(unused.map(() => "429 after 60"));
      // Every other row belongs to a storage.
      expect(await storageCount()).toBe(storages);

      // The stored conversations are not open here: what is refused leaves them to the writer they had.
      const owner = await storageRow(keyOf("cold-room"));
      const body = send("long", "x".repeat(32_001));
      expect(await sendTo(server, "cold-room", "long", { body })).toBe(413);
      expect(await sendTo(server, "cold-room", "k", { webId: "other" })).toBe(
        403,
      );
      expect(await sendTo(server, "cold-room", "k")).toBe("429 after 60");
      expect(await storageRow(keyOf("cold-room"))).toEqual(owner);
      expect(await sendTo(server, "cold-room", "cold-room-1")).toBe(200);
      expect(await sendTo(server, "cold-full", "ninth")).toBe("503 after 1");
    },
    { provider: heldProvider(), sendBudgetClock: () => 0 },
  );
});

test("a send refused for budget opens no writer, and one refused by a full conversation opens it uncounted", async () => {
  await storeInterrupted({ "full-unopened": 8 });
  let asked = 0;
  const { conversations, submitDirectly } = directSubmit(() => {
    asked += 1;
    return { allowed: false, retryAfterSeconds: 7 };
  });
  try {
    expect(await submitDirectly("never-opened", "first")).toEqual({
      kind: "rate-limited",
      retryAfterSeconds: 7,
    });
    expect([conversations.size, asked]).toEqual([0, 1]);
    expect(await submitDirectly("full-unopened", "ninth")).toEqual({
      kind: "saturated",
    });
    expect([conversations.size, asked]).toEqual([1, 1]);
  } finally {
    await conversations.close();
  }
});

test("a full conversation a restart interrupted finishes its work though only a refused send reaches it", async () => {
  await storeInterrupted({ resumed: 8 });
  const scripted = scriptedProvider();
  scripted.script(
    Array.from({ length: 9 }, () => scripted.step("Answered.", { held: true })),
  );
  await withServer(
    async (server) => {
      // Nothing settles before the send is refused: the model is held until then.
      expect(await sendTo(server, "resumed", "ninth")).toBe("503 after 1");
      scripted.unblock();
      const { record } = await settledFrame(server, aliceIn("resumed"), 8);
      expect(new Set(record.settlements.map(({ outcome }) => outcome))).toEqual(
        new Set(["completed"]),
      );
    },
    { provider: scripted },
  );
});

test("a send to a conversation that was full when read and has room when it commits is counted there", async () => {
  await storeInterrupted({ drained: 8 });
  const gated = gatedPool();
  const scripted = scriptedProvider();
  scripted.script(Array.from({ length: 60 }, () => scripted.step("Answered.")));
  await withServer(
    async (server) => {
      const held = gated.hold(snapshotStart);
      const late = sendTo(server, "drained", "late");
      await held;
      // Opens the conversation, which finishes its work while the late send still reads it as it was.
      expect(await sendTo(server, "drained", "drained-0")).toBe(200);
      await settledFrame(server, aliceIn("drained"), 8);
      gated.release();
      expect(await late).toBe(200);
      expect(await placesLeft(server, "after-drained")).toBe(29);
    },
    { provider: scripted, pool: gated.pool, sendBudgetClock: () => 0 },
  );
});

test("concurrent sends to different new conversations are admitted up to the budget, and the rest store nothing", async () => {
  await withServer(
    async (server) => {
      const rooms = Array.from({ length: 40 }, (_, index) => `burst-${index}`);
      const storages = await storageCount();
      const answers = await Promise.all(
        rooms.map((room) => sendTo(server, room, "first")),
      );
      expect(answers.filter((answered) => answered === 200)).toHaveLength(30);
      expect(
        answers.filter((answered) => answered === "429 after 60"),
      ).toHaveLength(10);
      expect(await storageCount()).toBe(storages + 30);
    },
    { provider: heldProvider(), sendBudgetClock: () => 0 },
  );
});

test("a send counted before its conversation opened is given back once when the open, the root's creation or the commit fails", async () => {
  let now = 0;
  const { pool, setAround } = interceptPool(testDatabase().runtimePool());
  await withServer(
    async (server) => {
      /** Runs `fault` in place of the statement `isMeant` picks, once, during a send to `room`; its answer. */
      const sendFailing = async (
        room: string,
        isMeant: (
          sql: string,
          params: readonly unknown[],
          client: PoolClient,
        ) => boolean,
        fault: (
          run: () => Promise<unknown>,
          client: PoolClient,
        ) => Promise<unknown>,
      ) => {
        let hits = 0;
        setAround((sql, run, client, params) => {
          if (hits > 0 || !isMeant(sql, params, client)) {
            return run();
          }
          hits += 1;
          return fault(run, client);
        });
        const answered = await sendTo(server, room, "failing");
        setAround((_sql, run) => run());
        expect(hits).toBe(1);
        serveErrors.splice(0);
        return answered;
      };
      const refuse = (_run: () => Promise<unknown>, client: PoolClient) =>
        client.query("SELECT 1 / 0");
      const isOpenOf =
        (room: string) => (sql: string, params: readonly unknown[]) =>
          sql.includes("ON CONFLICT (storage_key)") &&
          params.includes(keyOf(room));

      expect(await sendFailing("unopened", isOpenOf("unopened"), refuse)).toBe(
        500,
      );
      expect(await storageRow(keyOf("unopened"))).toBeUndefined();
      expect(await placesLeft(server, "after-open")).toBe(30);

      now += 60_000;
      let creating: PoolClient | undefined;
      const answered = await sendFailing(
        "rootless",
        (sql, _params, client) => {
          if (sql.includes("INSERT INTO") && sql.includes(".conversations ")) {
            creating = client;
          }
          return client === creating && sql === "COMMIT";
        },
        refuse,
      );
      expect([500, "503 after 1"]).toContain(answered);
      expect(await storedDocuments(keyOf("rootless"))).toEqual({ root: false });
      expect(await placesLeft(server, "after-root")).toBe(30);

      // Stored by another process, so not open here. Its writer loses the storage as soon as it holds it.
      now += 60_000;
      await storeInterrupted({ fenced: 1 });
      const isOpen = isOpenOf("fenced");
      let opening: PoolClient | undefined;
      expect(
        await sendFailing(
          "fenced",
          (sql, params, client) => {
            if (isOpen(sql, params)) {
              opening = client;
            }
            return client === opening && sql === "COMMIT";
          },
          async (run) => {
            const opened = await run();
            await claimElsewhere(keyOf("fenced"));
            return opened;
          },
        ),
      ).toBe("503 after 1");
      expect(await submissionCount(keyOf("fenced"))).toBe(1);
      expect(await placesLeft(server, "after-fence")).toBe(30);
    },
    { provider: heldProvider(), pool, sendBudgetClock: () => now },
  );
});

test("a send counted before the registry closed under its open is given back once", async () => {
  const { pool, setAround } = interceptPool(testDatabase().runtimePool());
  const reserveSend = createSendBudget(() => 0);
  const { conversations, submitDirectly } = directSubmit(reserveSend, pool);
  const opening = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  setAround(async (sql, run) => {
    if (sql.includes("ON CONFLICT (storage_key)")) {
      opening.resolve();
      await release.promise;
    }
    return run();
  });
  const refused = expect(
    submitDirectly("closed-meanwhile", "first"),
  ).rejects.toBeInstanceOf(ConversationUnavailable);
  await opening.promise;
  const closing = conversations.close();
  release.resolve();
  await refused;
  await closing;
  const actorKey = actorKeyOf("alice-session");
  const places = Array.from({ length: 32 }, () => reserveSend(actorKey));
  expect(places.filter(({ allowed }) => allowed)).toHaveLength(30);
});

test.each([
  { racing: "of one key", webs: ["web-alice", "web-alice"], and: 200 },
  { racing: "from two webs", webs: ["web-alice", "web-other"], and: 403 },
])(
  "of two first sends $racing that both found no conversation, one is counted",
  async ({ webs, and }) => {
    const { pool, setAround } = interceptPool(testDatabase().runtimePool());
    const room = `raced-${and}`;
    await withServer(
      async (server) => {
        const bothCold = Promise.withResolvers<void>();
        let coldReads = 0;
        setAround(async (sql, run, _client, params) => {
          const read = await run();
          if (sql.includes(snapshotStart) && params.includes(keyOf(room))) {
            coldReads += 1;
            if (coldReads === 2) {
              bothCold.resolve();
            }
            await bothCold.promise;
          }
          return read;
        });
        const answers = await Promise.all(
          webs.map((webId) => sendTo(server, room, "first", { webId })),
        );
        setAround((_sql, run) => run());
        expect(coldReads).toBe(2);
        expect(answers.map(String).toSorted()).toEqual(["200", String(and)]);
        expect(await submissionCount(keyOf(room))).toBe(1);
        expect(await placesLeft(server, `after-${room}`)).toBe(29);
      },
      { provider: heldProvider(), pool, sendBudgetClock: () => 0 },
    );
  },
);
