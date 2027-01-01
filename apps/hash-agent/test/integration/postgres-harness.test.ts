/**
 * A Pi Durable Harness on `PostgresStorage`, as the server will run one: a schema the real `migrate` script created,
 * a role granted only row access, and a pool the caller owns. A turn written, the Harness closed and the storage
 * reopened keeps the transcript, the user's text exact (escaped NUL and lone surrogates included), and takes the next
 * turn; a read-only snapshot reads it without claiming the storage.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import {
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai/providers/faux";
import {
  createRegistry,
  Harness,
  type Conversation,
} from "@earendil-works/pi-durable";
import { expect, test } from "vitest";

import { readPostgresSnapshot } from "../../src/storage/postgres/postgres-conversation-reads.ts";
import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage.ts";
import { useTestDatabase } from "./postgres-test-database.ts";

const context = BACKGROUND_CONTEXT;
const schema = "hash_agent";
const { runtimePool } = useTestDatabase({ migrate: true });

/** Every string in `value`, depth first. */
const strings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(strings)
      : [];

const transcript = async (conversation: Conversation) =>
  (await conversation.entries({ order: "ascending" }, 100, undefined, context))
    .items;

const ownerToken = async (key: string) =>
  (
    await runtimePool().query<{ owner_token: string }>(
      `SELECT owner_token FROM "${schema}".storages WHERE storage_key = $1`,
      [key],
    )
  ).rows[0]?.owner_token;

test("a Harness writes a turn, closes, reopens from Postgres and takes the next turn", async () => {
  const faux = fauxProvider();
  faux.setResponses([
    fauxAssistantMessage("First answer."),
    fauxAssistantMessage("Second answer."),
  ]);
  const models = builtinModels();
  models.setProvider(faux.provider);
  const options = { models, registry: createRegistry() };
  const key = "harness";
  const text =
    "Keep this exactly: nul \u0000, lone \ud800 and \udfff, pair \ud83d\ude00.";

  const first = await Harness.open(
    await openPostgresStorage({ pool: runtimePool(), schema, key }),
    options,
    context,
  );
  const root = await first.root(context, {
    agent: {
      model: { provider: faux.provider.id, modelId: faux.getModel().id },
    },
  });
  const submitted = await root.submit(
    { type: "input", content: text },
    context,
  );
  expect(await submitted.wait(context)).toMatchObject({
    status: "done",
    type: "input",
  });
  const written = await transcript(root);
  await first.close(context);

  // The pool is the caller's: closing the Harness leaves it usable.
  expect((await runtimePool().query("SELECT 1 AS one")).rows).toEqual([
    { one: 1 },
  ]);

  const token = await ownerToken(key);
  const viewed = await readPostgresSnapshot(
    { pool: runtimePool(), schema, key },
    async (snapshot) => {
      const conversation = await snapshot.conversation(root.id);
      if (conversation === undefined) {
        return undefined;
      }
      const entries = await snapshot.entries(written.map(({ id }) => id));
      return written.flatMap(({ id }) => {
        const entry = entries.get(id);
        return entry === undefined ? [] : [entry];
      });
    },
  );
  expect(viewed).toEqual({ kind: "present", value: written });
  expect(await ownerToken(key)).toBe(token);

  const second = await Harness.open(
    await openPostgresStorage({ pool: runtimePool(), schema, key }),
    options,
    context,
  );
  const reopened = await second.root(context);
  const stored = await transcript(reopened);
  expect(stored).toEqual(written);
  expect(strings(stored)).toContain(text);
  expect(strings(stored)).toContain("First answer.");

  const next = await reopened.submit(
    { type: "input", content: "And again?" },
    context,
  );
  expect(await next.wait(context)).toMatchObject({ status: "done" });
  expect(strings(await transcript(reopened))).toContain("Second answer.");
  expect(faux.state.callCount).toBe(2);
  await second.close(context);
});
