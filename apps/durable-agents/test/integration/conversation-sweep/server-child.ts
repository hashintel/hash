/**
 * One server process of the restart test: the real wiring
 * (`startDurableAgentsServer`) on the compose Postgres, sweeping only the
 * test's conversations. It starts a turn in a new conversation over HTTP,
 * reports `@@{"event":"parked","data":{"processId":…}}` once the model has been
 * asked, and holds the model's answer until the test SIGKILLs it.
 *
 * Usage (spawned by `../conversation-sweep.test.ts`, never run by hand):
 * `node --import tsx server-child.ts <chat id> <key prefix>`.
 */
import { randomUUID } from "node:crypto";

import { DefaultChatTransport, type UIMessage } from "ai";
import { Pool } from "pg";

import { startDurableAgentsServer } from "../../../src/server/start-durable-agents-server";
import { postgresConfigFromEnvironment } from "../../../src/storage/postgres/postgres-config";
import { scriptedModel } from "../../scripted-model";

const [chatId, keyPrefix] = process.argv.slice(2) as [string, string];

const pool = new Pool(postgresConfigFromEnvironment());
let processId: string | undefined;
const { models, model } = scriptedModel([
  () => {
    process.stdout.write(
      `@@${JSON.stringify({ event: "parked", data: { processId } })}\n`,
    );
    return new Promise<never>(() => undefined);
  },
]);
const server = await startDurableAgentsServer({
  port: 0,
  hostname: "127.0.0.1",
  hashEntry: null,
  sweep: { keyPrefix },
  pool,
  models,
  model,
});
processId = server.processId;

const transport = new DefaultChatTransport<UIMessage>({
  api: `http://127.0.0.1:${server.port}/chat`,
  body: {
    binding: { conversationId: chatId, documentId: `net-${randomUUID()}` },
  },
});
const stream = await transport.sendMessages({
  trigger: "submit-message",
  chatId,
  messageId: undefined,
  messages: [
    { id: "user-1", role: "user", parts: [{ type: "text", text: "Hello." }] },
  ],
  abortSignal: undefined,
});
// Follow the turn as a browser would, until the process is killed.
const reader = stream.getReader();
for (;;) {
  // Each read depends on the one before.
  // eslint-disable-next-line no-await-in-loop
  const { done } = await reader.read();
  if (done) break;
}
