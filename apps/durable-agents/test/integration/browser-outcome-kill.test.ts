/**
 * A browser call's committed outcome survives a SIGKILL of its server before
 * the tool collects it: the CI form of the restart-turn proof's kill after
 * the outcome commit (`test:manual:restart-turn`, which stays).
 *
 * Server 1, a child process running the production wiring on the compose
 * Postgres, issues a `petrinaut_create_place` call. The test, as the browser,
 * claims and starts it and posts its outcome over HTTP; server 1 commits it,
 * which signals the parked tool, reports `before-wake` before the woken tool
 * runs, and is SIGKILLed there. Server 2 reopens the conversation through a client
 * reconnect, the only reopen path at this layer, and the turn completes with
 * that outcome, applied once, with no second browser request.
 */
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createRegistry,
  Harness,
  ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-durable";
import { DefaultChatTransport, type UIMessage, type UIMessageChunk } from "ai";
import { Pool } from "pg";
import { afterAll, describe, expect, test } from "vitest";

import {
  type BrowserCallClaim,
  type BrowserContext,
  canonicalContent,
} from "@hashintel/brunch-agent";

import { createHashAgent } from "../../src/agent/hash-agent";
import { createHostBinding } from "../../src/agent/host-binding";
import { BrowserCallsDoc } from "../../src/browser-call/browser-call";
import { conversationSchema } from "../../src/server/conversation-storage";
import { browserCallsPrefix } from "../../src/server/start-durable-agents-server";
import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage";
import {
  answer,
  failedAnswer,
  placeInput,
  readMetadata,
  readOutput,
  readToolName,
  toolName,
} from "../restart-turn/proof/server";
import {
  type ServerProcess,
  spawnServer,
} from "../restart-turn/proof/server-process";
import { scriptedModel } from "../scripted-model";

const context = BACKGROUND_CONTEXT;
const poolConfig = postgresConfigFromEnvironment();
const admin = new Pool({ ...poolConfig, max: 1 });
afterAll(() => admin.end());

const here = dirname(fileURLToPath(import.meta.url));
const serverScript = join(here, "browser-outcome-kill/server.ts");
/** The app's directory, from which `--import tsx` resolves. */
const appDirectory = join(here, "../..");

const browserOutput = { ok: true, placeId: placeInput.id };

/** Read `stream` until `predicate` holds or it ends, keeping every chunk. */
const recorder = (stream: ReadableStream<UIMessageChunk>) => {
  const chunks: UIMessageChunk[] = [];
  const reader = stream.getReader();
  const until = async (predicate: (chunk: UIMessageChunk) => boolean) => {
    for (;;) {
      let next: Awaited<ReturnType<typeof reader.read>>;
      try {
        // eslint-disable-next-line no-await-in-loop -- Each read follows the one before.
        next = await reader.read();
      } catch {
        return undefined;
      }
      if (next.done) return undefined;
      chunks.push(next.value);
      if (predicate(next.value)) return next.value;
    }
  };
  return { chunks, until, drain: () => until(() => false) };
};

/** Reject if `promise` takes longer than `ms`, naming `what`. */
const within = <Value>(promise: Promise<Value>, ms: number, what: string) =>
  Promise.race([
    promise,
    sleep(ms, undefined, { ref: false }).then(() => {
      throw new Error(`Timed out after ${ms} ms waiting for ${what}.`);
    }),
  ]);

/** The stored conversation, read by a read-only Harness once no server holds it. */
const readStored = async (chatId: string) => {
  const registry = createRegistry();
  const host = createHostBinding();
  for (const extension of createHashAgent().extensions(host))
    registry.install(extension);
  const harness = await Harness.open(
    await openPostgresStorage({
      pool: poolConfig,
      schema: conversationSchema(chatId),
      readOnly: true,
    }),
    { models: scriptedModel([]).models, registry, readOnly: true },
    context,
  );
  host.bind(harness);
  try {
    const root = (await harness.conversation(ROOT_CONVERSATION_ID, context))!;
    const entries = (
      await root.entries({ order: "ascending" }, 100, undefined, context)
    ).items;
    const calls =
      (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls ?? {};
    return { entries, calls };
  } finally {
    await harness.close(context);
  }
};

describe.each(["result", "failure"] as const)(
  "a browser %s committed just before its server is SIGKILLed",
  (outcome) => {
    test("is collected once by the server that reopens the conversation on a reconnect, without another browser request", async () => {
      const chatId = `browser-outcome-kill-${randomUUID()}`;
      const binding: BrowserContext["binding"] = {
        conversationId: chatId,
        documentId: `net-${randomUUID()}`,
      };
      const claimBody = {
        claimant: `tab-${randomUUID()}`,
        binding: canonicalContent(binding),
      };
      const servers: ServerProcess[] = [];
      const start = async (role: string) => {
        const server = spawnServer(serverScript, role, [role], {
          nodeArgs: ["--import", "tsx"],
          cwd: appDirectory,
        });
        servers.push(server);
        const { port } = await within(
          server.next<{ port: number }>("listening"),
          30_000,
          `${role} to listen`,
        );
        const origin = `http://127.0.0.1:${port}`;
        const callUrl = (callId: string, step = "") =>
          `${origin}${browserCallsPrefix}/${encodeURIComponent(chatId)}/browser-calls/${encodeURIComponent(callId)}${step}`;
        const post = async (url: string, body: unknown) => {
          const response = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          const json: unknown = await response.json();
          return { status: response.status, body: json };
        };
        const client = new DefaultChatTransport<UIMessage>({
          api: `${origin}/chat`,
          body: { binding },
        });
        return { server, callUrl, post, client };
      };
      /** Claim and start `callId` on `on`, retrying the 404 of a call not yet issued, as the panel does. */
      const claimAndStart = async (
        on: Awaited<ReturnType<typeof start>>,
        callId: string,
      ) => {
        let claimed = await on.post(on.callUrl(callId), claimBody);
        for (let tries = 0; claimed.status === 404 && tries < 200; tries++) {
          // eslint-disable-next-line no-await-in-loop -- Each retry follows the last one's refusal.
          await sleep(25);
          // eslint-disable-next-line no-await-in-loop
          claimed = await on.post(on.callUrl(callId), claimBody);
        }
        expect(claimed.status).toBe(200);
        const claim = claimed.body as BrowserCallClaim;
        const proof = { capability: claim.capability, binding: claim.binding };
        expect(
          (await on.post(on.callUrl(callId, "/start"), proof)).status,
        ).toBe(200);
        return {
          ...proof,
          toolName: claim.toolName,
          canonicalInput: claim.input,
        };
      };

      try {
        const first = await start("issue-at-commit");
        const sent = recorder(
          await first.client.sendMessages({
            trigger: "submit-message",
            chatId,
            messageId: undefined,
            messages: [
              {
                id: `user-${randomUUID()}`,
                role: "user",
                parts: [{ type: "text", text: "Add a Washer place." }],
              },
            ],
            abortSignal: undefined,
          }),
        );
        const isCallOf = (name: string) => (chunk: UIMessageChunk) =>
          chunk.type === "tool-input-available" && chunk.toolName === name;

        // Net freshness admits the change only against a read before it.
        const read = await within(
          sent.until(isCallOf(readToolName)),
          30_000,
          "the net read",
        );
        if (read?.type !== "tool-input-available")
          throw new Error("Server 1's stream ended without the net read.");
        const readProof = await claimAndStart(first, read.toolCallId);
        expect(
          (
            await first.post(first.callUrl(read.toolCallId, "/result"), {
              ...readProof,
              output: readOutput,
              metadata: readMetadata,
            })
          ).status,
        ).toBe(200);

        const issued = await within(
          sent.until(isCallOf(toolName)),
          30_000,
          "the change call",
        );
        if (issued?.type !== "tool-input-available")
          throw new Error("Server 1's stream ended without the change call.");
        const callId = issued.toolCallId;
        const proof = await claimAndStart(first, callId);

        // Server 1 commits the outcome, which signals the parked tool, then stops before the woken tool runs.
        const answered = first
          .post(
            first.callUrl(callId, outcome === "failure" ? "/fail" : "/result"),
            {
              ...proof,
              ...(outcome === "failure"
                ? { disposition: "failed" }
                : { output: browserOutput }),
            },
          )
          .catch(() => undefined);
        // The scheduler may already have reserved the woken run (`running`); either way it committed nothing.
        expect(
          await within(
            first.server.next("before-wake"),
            10_000,
            "the outcome commit",
          ),
        ).toEqual({
          status: outcome === "failure" ? "failed" : "finished",
          task: expect.stringMatching(/^(?:sleeping|running)$/) as unknown,
          marked: false,
        });
        first.server.kill("SIGKILL");
        expect((await first.server.exited).signal).toBe("SIGKILL");
        await Promise.all([answered, sent.drain()]);

        const killed = await readStored(chatId);
        expect(killed.calls[callId]?.status).toBe(
          outcome === "failure" ? "failed" : "finished",
        );
        const resultsOf = (entries: typeof killed.entries) =>
          entries.flatMap(({ kind, model }) => {
            const message = model?.[0];
            return kind === "pi.tool-result" &&
              message?.role === "toolResult" &&
              message.toolCallId === callId
              ? [message]
              : [];
          });
        expect(resultsOf(killed.entries)).toEqual([]);

        // Server 2 reopens the conversation on the client's reconnect; no browser request follows.
        const second = await start(
          outcome === "failure" ? "answer-failure" : "answer",
        );
        const reconnected = await second.client.reconnectToStream({ chatId });
        if (reconnected === null)
          throw new Error("The original input was not reconnectable.");
        const recovered = recorder(reconnected);
        await within(recovered.drain(), 20_000, "the turn to complete");
        second.server.kill("SIGTERM");
        const { requests } = await within(
          second.server.next<{ requests: number }>("stopped"),
          20_000,
          "server 2 to stop",
        );
        await second.server.exited;

        expect(recovered.chunks.at(-1)?.type).toBe("finish");
        const outputs = recovered.chunks.filter(
          (chunk) =>
            (chunk.type === "tool-output-available" ||
              chunk.type === "tool-output-error") &&
            chunk.toolCallId === callId,
        );
        expect(outputs).toHaveLength(1);
        expect(outputs[0]).toMatchObject(
          outcome === "failure"
            ? { type: "tool-output-error" }
            : { type: "tool-output-available", output: browserOutput },
        );
        expect(requests).toBe(1);

        const stored = await readStored(chatId);
        expect(stored.calls[callId]?.status).toBe(
          outcome === "failure" ? "failure-settled" : "settled",
        );
        const results = resultsOf(stored.entries);
        expect(results).toHaveLength(1);
        expect(results[0]?.isError).toBe(outcome === "failure");
        const replies = stored.entries.flatMap(({ kind, model }) =>
          kind === "pi.assistant"
            ? (model ?? []).flatMap((message) =>
                message.role === "assistant"
                  ? message.content.flatMap((part) =>
                      part.type === "text" ? [part.text] : [],
                    )
                  : [],
              )
            : [],
        );
        expect(
          replies.filter(
            (text) => text === (outcome === "failure" ? failedAnswer : answer),
          ),
        ).toHaveLength(1);
        expect(
          stored.entries.filter(({ kind }) => kind === "brunch.user"),
        ).toHaveLength(1);
      } finally {
        for (const server of servers) server.kill("SIGKILL");
        await Promise.allSettled(servers.map(({ exited }) => exited));
        await admin.query(
          `DROP SCHEMA IF EXISTS "${conversationSchema(chatId)}" CASCADE`,
        );
      }
    });
  },
);
