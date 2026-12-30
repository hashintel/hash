/**
 * The flag columns the storage derives as it writes an entry (`postgres-entry-flags.ts`), on a throwaway database the
 * real `migrate` script created. The storage writes as a role granted only row access.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type EntryId,
  type EntryRecord,
  ROOT_CONVERSATION_ID,
  type StorageWrite,
  type TaskId,
} from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { expect, test } from "vitest";

import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage.ts";
import { useTestDatabase } from "./postgres-test-database.ts";

const context = BACKGROUND_CONTEXT;
const schema = "hash_agent";
const root = ROOT_CONVERSATION_ID;
const { ownerClient, runtimePool } = useTestDatabase({
  migrate: true,
  owner: true,
});

const flagColumns = {
  send: "is_send",
  comment: "is_comment",
  load: "has_version_load",
  commit: "is_ledger_commit",
} as const;
type Flag = keyof typeof flagColumns;

/** Commits `entries` and returns the flags stored with each, by its position. */
const storedFlags = async (
  key: string,
  entries: readonly Record<string, unknown>[],
): Promise<Flag[][]> => {
  const storage = await openPostgresStorage({
    pool: runtimePool(),
    schema,
    key,
  });
  const records = entries.map(
    (fields, index) =>
      ({
        id: (index + 2) as EntryId,
        conversationId: root,
        ...fields,
      }) as unknown as EntryRecord,
  );
  await commitWrites(
    storage,
    [
      { type: "conversation", value: { id: root } },
      ...records.map((value): StorageWrite => ({ type: "entry", value })),
    ],
    context,
  );
  const { rows } = await ownerClient().query<
    Record<(typeof flagColumns)[Flag], boolean> & { record: string }
  >(
    `SELECT ${Object.values(flagColumns).join(", ")}, record
      FROM "${schema}".entries JOIN "${schema}".storages USING (storage_id) WHERE storage_key = $1 ORDER BY id`,
    [key],
  );
  expect(rows.map(({ record }) => record)).toEqual(
    records.map((record) => JSON.stringify(record)),
  );
  await storage.close(context);
  const flags = Object.keys(flagColumns) as Flag[];
  return rows.map((row) => flags.filter((flag) => row[flagColumns[flag]]));
};

const sendWith = (data: unknown) => ({
  kind: "hash-agent.user",
  data,
  model: [{ role: "user", content: "Hello", timestamp: 0 }],
});

const resultWith = (message: unknown) => ({
  kind: "pi.tool-result",
  byTaskId: 900 as TaskId,
  model: [message],
});

const commitMessage = {
  role: "toolResult",
  toolCallId: "call",
  toolName: "ledger_commit",
  content: [],
  details: { input: {}, output: { status: "recorded" } },
  isError: false,
};

const versionLoad = { id: "load-1" };
/** Escaped NUL and lone surrogates, which PostgreSQL's JSON functions refuse to decode. */
const odd = "nul \u0000, lone \ud800 and \udfff";

test("a placed send is flagged spoken or comments, with or without a version load", async () => {
  const clientDeliveryKey = "k";
  const comments = [{ body: "c" }];
  const cases: [Record<string, unknown>, Flag[]][] = [
    [sendWith({ clientDeliveryKey }), ["send"]],
    [sendWith({ clientDeliveryKey, context: { words: ["w"] } }), ["send"]],
    [
      sendWith({ clientDeliveryKey, context: { versionLoad } }),
      ["send", "load"],
    ],
    [sendWith({ clientDeliveryKey, comments }), ["send", "comment"]],
    [
      sendWith({ clientDeliveryKey, comments, context: { versionLoad } }),
      ["send", "comment", "load"],
    ],
    // The text and other fields naming the keys do not count.
    [
      sendWith({
        clientDeliveryKey: '"comments":"versionLoad":',
        context: { words: ["comments", "versionLoad"] },
        versionLoad,
      }),
      ["send"],
    ],
    // Escapes PostgreSQL could not decode.
    [
      sendWith({
        clientDeliveryKey: odd,
        [odd]: odd,
        comments: [{ body: odd }],
        context: { versionLoad: { id: odd } },
      }),
      ["send", "comment", "load"],
    ],
    // The same data under another kind.
    [
      { ...sendWith({ comments, context: { versionLoad } }), kind: "pi.user" },
      [],
    ],
  ];
  expect(
    await storedFlags(
      "sends",
      cases.map(([entry]) => entry),
    ),
  ).toEqual(cases.map(([, flags]) => flags));
});

test("only a task's non-error ledger_commit result is flagged a commit, whatever its tool name or details hold", async () => {
  const cases: [Record<string, unknown>, Flag[]][] = [
    [resultWith(commitMessage), ["commit"]],
    // A refusal is a result like any other, and a result without the mark is no error.
    [
      resultWith({
        ...commitMessage,
        isError: undefined,
        details: { input: { text: odd }, output: { status: "refused" } },
      }),
      ["commit"],
    ],
    [resultWith({ ...commitMessage, details: null }), ["commit"]],
    [resultWith({ ...commitMessage, isError: true }), []],
    [resultWith({ ...commitMessage, toolName: "ledger_query" }), []],
    [resultWith({ ...commitMessage, toolName: "x".repeat(100_000) }), []],
    [resultWith({ ...commitMessage, toolName: "ledger_commit\u0000" }), []],
    [resultWith({ ...commitMessage, toolName: "ledger_commit\ud800" }), []],
    [resultWith({ ...commitMessage, toolName: ["ledger_commit"] }), []],
    // A result committed outside any task has no task ID.
    [
      {
        kind: "pi.tool-result",
        model: [commitMessage],
      },
      [],
    ],
    [{ ...resultWith(commitMessage), kind: "pi.assistant" }, []],
    [
      { ...resultWith(commitMessage), kind: "hash-agent.user", data: {} },
      ["send"],
    ],
  ];
  expect(
    await storedFlags(
      "results",
      cases.map(([entry]) => entry),
    ),
  ).toEqual(cases.map(([, flags]) => flags));
});

test("records of any other shape are stored, flagged for nothing they do not hold", async () => {
  const wrong = [null, 7, "text", true, [], [[]], {}];
  const sends = [
    ...wrong.map((data) => sendWith(data)),
    ...wrong.map((context) => sendWith({ context })),
    ...[null, 7, "text", true, [], [versionLoad]].map((load) =>
      sendWith({ context: { versionLoad: load } }),
    ),
    ...[null, 7, "text", true, {}].map((comments) => sendWith({ comments })),
    sendWith([{ comments: [] }]),
    { kind: "hash-agent.user" },
  ];
  const results = [
    ...wrong.map((message) => resultWith(message)),
    ...wrong.map((model) => ({ kind: "pi.tool-result", byTaskId: 9, model })),
    { kind: "pi.tool-result", byTaskId: 9 },
  ];
  expect(await storedFlags("malformed", [...sends, ...results])).toEqual([
    ...sends.map(() => ["send"]),
    ...results.map(() => []),
  ]);
  // An empty list of comments is still comments.
  expect(
    await storedFlags("empty", [
      sendWith({ comments: [] }),
      sendWith({ context: { versionLoad: {} } }),
    ]),
  ).toEqual([
    ["send", "comment"],
    ["send", "load"],
  ]);
});
