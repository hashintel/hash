/** The actors' send budget over HTTP and Postgres: what counts as a new send, and what a failed commit gives back. */
import { expect, test } from "vitest";

import { submitRequestId } from "../../src/shared/send-identity.ts";
import {
  abort,
  aliceIn,
  claimElsewhere,
  keyOf,
  observedFrame,
  runtimePool,
  send,
  serveErrors,
  setUpHashAgentFixture,
  submissionCount,
  submit,
  withServer,
} from "./hash-agent-fixture.ts";
import { interceptPool } from "./postgres-test-database.ts";

import type { HashAgentServer } from "../../src/server/server.ts";
import type { PoolClient } from "pg";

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
