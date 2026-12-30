/**
 * Whose conversation a storage holds, as its `storages` row records it: written with the root conversation and its
 * actor document or not at all, never changed afterwards, and found by conversation ID or by actor and web. Sends go
 * through the real server entry (`hash-agent-fixture.ts`), on Postgres as a role granted only row access.
 */
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import {
  type ConversationId,
  createRegistry,
  Harness,
  ROOT_CONVERSATION_ID,
  type StorageWrite,
} from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { expect, test } from "vitest";

import { hashAgent } from "../../src/agent/hash-agent.ts";
import { createConversationRegistry } from "../../src/server/conversation-registry.ts";
import { conversationStorageKey } from "../../src/server/hash-entry.ts";
import { submitToConversation } from "../../src/server/submit.ts";
import { hashTextKey } from "../../src/storage/postgres/postgres-migrations.ts";
import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage.ts";
import {
  actorKeyOf,
  aliceIn,
  claimElsewhere,
  context,
  keyOf,
  provider,
  runtimePool,
  schema,
  send,
  serveErrors,
  setUpHashAgentFixture,
  snapshotStart,
  storedDocuments,
  submissionCount,
  submit,
  withServer,
} from "./hash-agent-fixture.ts";
import { interceptPool } from "./postgres-test-database.ts";

setUpHashAgentFixture();

type StoredIdentity = {
  conversation_id: string | null;
  actor_key: string | null;
  web_id: string | null;
};

const noIdentity: StoredIdentity = {
  conversation_id: null,
  actor_key: null,
  web_id: null,
};

const identityOf = async (key: string) =>
  (
    await runtimePool().query<StoredIdentity>(
      `SELECT conversation_id, actor_key, web_id FROM "${schema}".storages WHERE storage_key = $1`,
      [key],
    )
  ).rows[0];

const keysOf = async (where: string, params: string[]) =>
  (
    await runtimePool().query<{ storage_key: string }>(
      `SELECT storage_key FROM "${schema}".storages WHERE ${where} ORDER BY storage_key`,
      params,
    )
  ).rows.map(({ storage_key }) => storage_key);

const keysOfConversation = (conversationId: string) =>
  keysOf(
    `${hashTextKey("conversation_id")} = ${hashTextKey("$1::text")} AND conversation_id = $1`,
    [conversationId],
  );

const keysOfActorWeb = (actorKey: string, webId: string) =>
  keysOf(
    `${hashTextKey("actor_key")} = ${hashTextKey("$1::text")} AND actor_key = $1
      AND ${hashTextKey("web_id")} = ${hashTextKey("$2::text")} AND web_id = $2`,
    [actorKey, webId],
  );

test("the first send records whose conversation its storage holds; later sends, a takeover and a restart leave it", async () => {
  const alice = aliceIn("named", "web-named");
  const key = keyOf("named");
  const actorKey = actorKeyOf("alice-session");
  const identity = {
    conversation_id: "named",
    actor_key: actorKey,
    web_id: "web-named",
  };
  await withServer(async (server) => {
    expect(
      (await submit(server, { ...alice, body: send("first") })).status,
    ).toBe(200);
    expect(await identityOf(key)).toEqual(identity);

    // Another conversation of the actor in the web, one in another web, and another actor's of the same name.
    const others = [
      { ...alice, conversationId: "named-too" },
      { ...alice, conversationId: "named-elsewhere", webId: "web-elsewhere" },
      { ...alice, session: "bob-session" },
    ];
    for (const other of others) {
      expect(
        // oxlint-disable-next-line eslint/no-await-in-loop -- One conversation is created after the other.
        (await submit(server, { ...other, body: send("first") })).status,
      ).toBe(200);
    }
    expect(await keysOfConversation("named")).toEqual(
      [key, keyOf("named", "bob-session")].toSorted(),
    );
    expect(await keysOfActorWeb(actorKey, "web-named")).toEqual(
      [key, keyOf("named-too")].toSorted(),
    );

    expect(
      (await submit(server, { ...alice, body: send("second") })).status,
    ).toBe(200);
    expect(
      (
        await submit(server, {
          ...alice,
          webId: "web-other",
          body: send("refused"),
        })
      ).status,
    ).toBe(403);
    await claimElsewhere(key);
    expect(await identityOf(key)).toEqual(identity);
    // The first finds its writer fenced, the retry takes the storage back.
    expect(
      (await submit(server, { ...alice, body: send("third") })).status,
    ).toBe(503);
    expect(
      (await submit(server, { ...alice, body: send("third") })).status,
    ).toBe(200);
    expect(await identityOf(key)).toEqual(identity);
  });
  await withServer(async (server) => {
    expect(
      (await submit(server, { ...alice, body: send("restarted") })).status,
    ).toBe(200);
    expect(await submissionCount(key)).toBe(4);
    expect(await identityOf(key)).toEqual(identity);
  });
});

test("a root creation that rolls back records nothing, and the retry records its own web", async () => {
  const { pool, setAround } = interceptPool(runtimePool());
  const key = keyOf("rolled-back");
  await withServer(
    async (server) => {
      let creating: unknown;
      let written: unknown;
      let failed = false;
      setAround(async (sql, run, client) => {
        if (sql.includes("INSERT INTO") && sql.includes(".conversations ")) {
          creating = client;
        }
        if (client !== creating || sql !== "COMMIT" || failed) {
          return run();
        }
        failed = true;
        written = (
          (await client.query(
            `SELECT conversation_id, actor_key, web_id FROM "${schema}".storages WHERE storage_key = $1`,
            [key],
          )) as { rows: unknown[] }
        ).rows[0];
        return client.query("SELECT 1 / 0");
      });
      const refused = await submit(server, {
        ...aliceIn("rolled-back", "web-first"),
        body: send("first"),
      });
      setAround((_sql, run) => run());
      expect(failed).toBe(true);
      expect([500, 503]).toContain(refused.status);
      serveErrors.splice(0);
      // The transaction had written it; it went with the root.
      expect(written).toMatchObject({ web_id: "web-first" });
      expect(await storedDocuments(key)).toEqual({ root: false });
      expect(await identityOf(key)).toEqual(noIdentity);

      const retried = await submit(server, {
        ...aliceIn("rolled-back", "web-second"),
        body: send("first"),
      });
      expect(retried.status).toBe(200);
      expect(await identityOf(key)).toEqual({
        conversation_id: "rolled-back",
        actor_key: actorKeyOf("alice-session"),
        web_id: "web-second",
      });
      expect(await storedDocuments(key)).toMatchObject({
        actor: { webId: "web-second" },
      });
    },
    { pool },
  );
});

test("of two sends racing to create one conversation in different webs, the columns and the document hold the creator's", async () => {
  const { pool, setAround } = interceptPool(runtimePool());
  const key = keyOf("raced");
  await withServer(
    async (server) => {
      const bothCold = Promise.withResolvers<void>();
      let coldReads = 0;
      let creating = false;
      setAround(async (sql, run) => {
        // Neither send goes on to the writer until both found no conversation, so both ask it to create the root.
        if (sql.includes(snapshotStart) && coldReads < 2) {
          coldReads++;
          if (coldReads === 2) {
            bothCold.resolve();
          }
          await bothCold.promise;
        }
        // The first commit, held before it writes anything until the other send is waiting for it.
        if (sql.includes("FOR UPDATE") && !creating) {
          creating = true;
          await sleep(200);
        }
        return run();
      });
      const webs = ["web-left", "web-right"] as const;
      const answers = await Promise.all(
        webs.map((webId) =>
          submit(server, { ...aliceIn("raced", webId), body: send(webId) }),
        ),
      );
      setAround((_sql, run) => run());
      expect(creating).toBe(true);
      expect(coldReads).toBe(2);
      expect(
        answers.map(({ status }) => status).toSorted((a, b) => a - b),
      ).toEqual([200, 403]);
      const webId = webs[answers.findIndex(({ status }) => status === 200)];
      expect(await submissionCount(key)).toBe(1);
      expect(await identityOf(key)).toEqual({
        conversation_id: "raced",
        actor_key: actorKeyOf("alice-session"),
        web_id: webId,
      });
      expect(await storedDocuments(key)).toMatchObject({
        actor: { actorKey: actorKeyOf("alice-session"), webId },
      });
    },
    { pool },
  );
});

test("only the commit that stores the root records an identity, and only when its batch is stored", async () => {
  const storage = await openPostgresStorage({
    pool: runtimePool(),
    schema,
    key: "root-commit",
  });
  const identity = { conversationId: "c", actorKey: "a", webId: "w" };
  const conversation = (id: number): StorageWrite => ({
    type: "conversation",
    value: { id: id as ConversationId },
  });
  const root = conversation(ROOT_CONVERSATION_ID);
  storage.identifyRoot(identity);
  await commitWrites(storage, [conversation(2)], context);
  expect(await identityOf("root-commit")).toEqual(noIdentity);
  // Refused as a whole for the ID it claims twice, after a batch that is stored.
  expect(
    await storage.commit([[conversation(3)], [root, root]], () => {}, context),
  ).toMatchObject({ kind: "refused", stored: 1 });
  expect(await identityOf("root-commit")).toEqual(noIdentity);

  await commitWrites(storage, [root], context);
  const stored = { conversation_id: "c", actor_key: "a", web_id: "w" };
  expect(await identityOf("root-commit")).toEqual(stored);
  storage.identifyRoot({ ...identity, webId: "other" });
  await commitWrites(storage, [conversation(4)], context);
  expect(await identityOf("root-commit")).toEqual(stored);
  await storage.close(context);
});

test("a storage without a HASH root has no identity, and a partly filled one is refused", async () => {
  const open = (key: string) =>
    openPostgresStorage({ pool: runtimePool(), schema, key });
  await (await open("rootless")).close(context);
  expect(await identityOf("rootless")).toEqual(noIdentity);

  const outside = await Harness.open(
    await open("outside"),
    { models: provider.models, registry: createRegistry() },
    context,
  );
  await outside.root(context, {
    agent: { model: provider.model, extensions: [hashAgent] },
  });
  await outside.close(context);
  expect(await storedDocuments("outside")).toMatchObject({ root: true });
  expect(await identityOf("outside")).toEqual(noIdentity);

  const outcomeOf = (values: (string | null)[]) =>
    runtimePool()
      .query(
        `UPDATE "${schema}".storages SET conversation_id = $1, actor_key = $2, web_id = $3
          WHERE storage_key = 'rootless'`,
        values,
      )
      .then(
        () => "stored",
        (error: unknown) => (error as { code?: string }).code,
      );
  const partial = [
    ["c", null, null],
    [null, "a", null],
    [null, null, "w"],
    ["c", "a", null],
    ["c", null, "w"],
    [null, "a", "w"],
  ];
  expect(await Promise.all(partial.map(outcomeOf))).toEqual(
    partial.map(() => "23514"),
  );
  expect(await identityOf("rootless")).toEqual(noIdentity);
  expect(await outcomeOf(["c", "a", "w"])).toBe("stored");
  expect(await outcomeOf([null, null, null])).toBe("stored");
});

test("a conversation ID, actor key and web ID far longer than an index entry are stored and found", async () => {
  // Past what an HTTP request's headers hold together, so this admits the send as the server's route does.
  const wide = () => randomBytes(9_000).toString("base64url");
  const conversationId = wide();
  const binding = { actorKey: `hash:${wide()}`, webId: wide() };
  const storageKey = conversationStorageKey(binding.actorKey, conversationId);
  const conversations = createConversationRegistry({
    pool: runtimePool(),
    schema,
    models: provider.models,
    onReport: () => {},
    onCloseError: () => {},
  });
  try {
    const outcome = await submitToConversation(
      {
        pool: runtimePool(),
        schema,
        conversations,
        model: provider.model,
        maxTurns: 1,
        reserveSend: () => ({ allowed: true, refund: () => {} }),
      },
      { storageKey, conversationId, binding },
      {
        clientDeliveryKey: "wide",
        input: { kind: "text", text: "Hello" },
        tooLarge: false,
      },
    );
    expect(outcome.kind).toBe("stored");
    expect(await identityOf(storageKey)).toEqual({
      conversation_id: conversationId,
      actor_key: binding.actorKey,
      web_id: binding.webId,
    });
    expect(await keysOfConversation(conversationId)).toEqual([storageKey]);
    expect(await keysOfActorWeb(binding.actorKey, binding.webId)).toEqual([
      storageKey,
    ]);
    expect(await keysOfActorWeb(binding.actorKey, wide())).toEqual([]);
  } finally {
    provider.release();
    await conversations.close();
  }
});
