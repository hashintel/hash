/**
 * HASH's entry on the real wiring (`startDurableAgentsServer` over HTTP, on
 * the compose Postgres, with a stand-in hash-api answering sessions): a
 * conversation is the instance of its creator's actor, records that actor
 * and the creating request's web, and refuses every other session, web or
 * binding on each route, the browser-call routes included; a refused request
 * creates nothing. `/health` alone answers without a session.
 */
import { randomUUID } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createRegistry,
  Harness,
  ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-durable";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";

import {
  brunchHeaders,
  brunchRoutes,
  flueConversationIdWeb,
} from "@hashintel/brunch-agent";
import { hashSessionCookie } from "@hashintel/brunch-agent/server";

import { createHashAgent } from "../../src/agent/hash-agent";
import { createHostBinding } from "../../src/agent/host-binding";
import {
  conversationsSchema,
  postgresConversationStorage,
} from "../../src/server/conversation-storage";
import {
  browserCallsPrefix,
  startDurableAgentsServer,
} from "../../src/server/start-durable-agents-server";
import { ConversationActorDoc } from "../../src/server/start-durable-agents-server/hash-entry/conversation-actor-doc";
import { defaultMaxBodyBytes } from "../../src/server/start-durable-agents-server/serve-node";
import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import { createPostgresTables } from "../../src/storage/postgres/postgres-migrations";
import { revisionOf } from "../document-revision";
import { deleteStorage, storageExists } from "../postgres-storages";
import { fauxAssistantMessage, scriptedModel } from "../scripted-model";

import type { AddressInfo } from "node:net";

const context = BACKGROUND_CONTEXT;
const poolConfig = postgresConfigFromEnvironment();
const admin = new Pool({ ...poolConfig, max: 1 });
const pageOrigin = "http://hash.test:3000";
const accounts = new Map([
  ["alice-session", "web-alice"],
  ["bob-session", "web-bob"],
]);

/** hash-api's `sessionAccount`, answering a known session cookie with its account. */
const hashApi = createServer((request, response) => {
  const session = request.headers.cookie?.split("=")[1] ?? "";
  const webId = accounts.get(session);
  response.setHeader("content-type", "application/json");
  response.end(
    JSON.stringify(
      webId === undefined
        ? { data: null, errors: [{ extensions: { code: "FORBIDDEN" } }] }
        : { data: { sessionAccount: { webId, accountSignupComplete: true } } },
    ),
  );
});
beforeAll(
  () =>
    new Promise<void>((resolve) => {
      hashApi.listen(0, "127.0.0.1", resolve);
    }),
);
afterAll(async () => {
  await new Promise((resolve) => {
    hashApi.close(resolve);
  });
  await admin.end();
});

const hashEntry = () => ({
  apiOrigin: `http://127.0.0.1:${(hashApi.address() as AddressInfo).port}`,
  allowedOrigins: [pageOrigin],
  logWarning: () => {},
});

test("the health route answers without a session, ahead of HASH's entry", async () => {
  const pool = new Pool(poolConfig);
  const { models, model } = scriptedModel([]);
  const server = await startDurableAgentsServer({
    port: 0,
    hostname: "127.0.0.1",
    hashEntry: {
      apiOrigin: `http://127.0.0.1:${(hashApi.address() as AddressInfo).port}`,
      allowedOrigins: [pageOrigin],
      logWarning: () => {},
    },
    sweep: null,
    pool,
    models,
    model,
  });
  try {
    const origin = `http://127.0.0.1:${server.port}`;
    const health = await fetch(`${origin}${brunchRoutes.health}`);
    expect(health.status).toBe(200);
    expect(health.headers.get("cache-control")).toBe("no-store");
    expect(await health.json()).toEqual({ status: "pass" });
    expect(
      (await fetch(`${origin}${brunchRoutes.health}`, { method: "HEAD" }))
        .status,
    ).toBe(200);
    expect(
      (await fetch(`${origin}${brunchRoutes.health}`, { method: "POST" }))
        .status,
    ).not.toBe(200);
    expect((await fetch(`${origin}${brunchRoutes.hashIdentity}`)).status).toBe(
      401,
    );
  } finally {
    await server.close();
    await pool.end();
  }
});

test("a body over the byte limit is answered 413 with HASH's CORS headers, before the session check", async () => {
  const pool = new Pool(poolConfig);
  const { models, model } = scriptedModel([]);
  const server = await startDurableAgentsServer({
    port: 0,
    hostname: "127.0.0.1",
    hashEntry: hashEntry(),
    sweep: null,
    pool,
    models,
    model,
  });
  try {
    const response = await new Promise<{
      status: number | undefined;
      headers: Record<string, unknown>;
    }>((resolve, reject) => {
      const request = httpRequest(
        {
          host: "127.0.0.1",
          port: server.port,
          path: "/chat",
          method: "POST",
          headers: {
            origin: pageOrigin,
            "content-type": "application/json",
            "content-length": String(defaultMaxBodyBytes + 1),
          },
        },
        (answer) => {
          answer.resume();
          resolve({ status: answer.statusCode, headers: answer.headers });
          request.destroy();
        },
      ).on("error", reject);
      // The declared length is refused before a byte of the body is sent.
      request.flushHeaders();
    });
    expect(response.status).toBe(413);
    expect(response.headers).toMatchObject({
      "access-control-allow-origin": pageOrigin,
      "access-control-allow-credentials": "true",
      "access-control-expose-headers": "Retry-After",
    });
  } finally {
    await server.close();
    await pool.end();
  }
});

type Caller = {
  readonly session: string;
  readonly conversation: string;
  readonly web: string;
};

/** Requests from HASH's page to the server at `origin`, about Alice's conversation `conversationId`. */
const pageRequests = async (origin: string, conversationId: string) => {
  const instanceId = await flueConversationIdWeb({
    actorKey: "hash:web-alice",
    conversationId,
  });
  const request = (
    path: string,
    caller: Caller,
    body?: Record<string, unknown>,
    init: RequestInit = {},
  ) =>
    fetch(`${origin}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        origin: pageOrigin,
        "content-type": "application/json",
        cookie: `${hashSessionCookie}=${caller.session}`,
        [brunchHeaders.conversation]: caller.conversation,
        [brunchHeaders.web]: caller.web,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...init,
    });
  const chat = (
    caller: Caller,
    conversationOfBinding = conversationId,
    init: RequestInit = {},
  ) =>
    request(
      "/chat",
      caller,
      {
        id: instanceId,
        trigger: "submit-message",
        messages: [
          {
            id: `user-${randomUUID()}`,
            role: "user",
            parts: [{ type: "text", text: "Hello." }],
          },
        ],
        binding: { conversationId: conversationOfBinding, documentId: "net-1" },
      },
      init,
    );
  const calls = `${browserCallsPrefix}/${instanceId}/${brunchRoutes.browserCalls}`;
  /** Each route's status for `caller`, the chat's last. */
  const statuses = async (caller: Caller) => {
    const reads = await Promise.all(
      [`/chat/${instanceId}/stream`, `/chat/${instanceId}/messages`, calls].map(
        async (path) => (await request(path, caller)).status,
      ),
    );
    const handEdit = await request(
      `${calls}/${brunchRoutes.handEdits}`,
      caller,
      {
        binding: "{}",
        episode: "episode-1",
        seq: 0,
        revision: revisionOf("revision-1"),
      },
    );
    const chatted = await chat(caller);
    await chatted.text();
    return [...reads, handEdit.status, chatted.status];
  };
  return { instanceId, request, chat, calls, statuses };
};

test("a conversation admits only its creator's session and web, on every route", async () => {
  const pool = new Pool(poolConfig);
  const { models, model, state } = scriptedModel([
    () => fauxAssistantMessage("Hello."),
  ]);
  const server = await startDurableAgentsServer({
    port: 0,
    hostname: "127.0.0.1",
    hashEntry: hashEntry(),
    sweep: null,
    pool,
    models,
    model,
  });
  const origin = `http://127.0.0.1:${server.port}`;
  const conversationId = randomUUID();
  const alice: Caller = {
    session: "alice-session",
    conversation: conversationId,
    web: "web-1",
  };
  const { instanceId, request, chat, calls, statuses } = await pageRequests(
    origin,
    conversationId,
  );
  try {
    // Refused before anything is created: no session, and a binding of another conversation.
    const signedOut = await chat({ ...alice, session: "unknown" });
    expect(signedOut.status).toBe(401);
    expect(signedOut.headers.get("access-control-allow-origin")).toBe(
      pageOrigin,
    );
    expect((await chat(alice, randomUUID())).status).toBe(403);
    expect(await storageExists(admin, instanceId)).toBe(false);

    const created = await chat(alice);
    expect(created.status).toBe(200);
    await created.text();
    expect(state.callCount).toBe(1);

    // Another web, and Bob's session naming Alice's conversation, reach nothing.
    expect(await statuses({ ...alice, web: "web-2" })).toEqual(
      Array(5).fill(403),
    );
    expect(await statuses({ ...alice, session: "bob-session" })).toEqual(
      Array(5).fill(403),
    );
    expect(state.callCount).toBe(1);

    const own = await Promise.all(
      [`/chat/${instanceId}/stream`, `/chat/${instanceId}/messages`, calls].map(
        async (path) => (await request(path, alice)).status,
      ),
    );
    expect(own).toEqual([204, 200, 200]);
  } finally {
    await server.close();
  }
  try {
    // The creating request's actor and web, as the conversation recorded them.
    const { extensions } = createHashAgent();
    const registry = createRegistry();
    for (const extension of extensions(createHostBinding()))
      registry.install(extension);
    const harness = await Harness.open(
      await postgresConversationStorage(pool)(instanceId),
      { models, registry },
      context,
    );
    try {
      expect(
        await harness.snapshot(
          ConversationActorDoc,
          ROOT_CONVERSATION_ID,
          context,
        ),
      ).toEqual({ actorKey: "hash:web-alice", webId: "web-1" });
    } finally {
      await harness.close(context);
    }
  } finally {
    await pool.end();
    await deleteStorage(admin, instanceId);
  }
});

test("a wrong-web request to a conversation with pending work, not open here, opens and resumes nothing", async () => {
  const conversationId = randomUUID();
  const alice: Caller = {
    session: "alice-session",
    conversation: conversationId,
    web: "web-1",
  };
  const instance = async (responses: Parameters<typeof scriptedModel>[0]) => {
    const pool = new Pool(poolConfig);
    const { models, model, state } = scriptedModel(responses);
    const server = await startDurableAgentsServer({
      port: 0,
      hostname: "127.0.0.1",
      hashEntry: hashEntry(),
      sweep: null,
      pool,
      models,
      model,
    });
    return {
      state,
      page: await pageRequests(
        `http://127.0.0.1:${server.port}`,
        conversationId,
      ),
      close: async () => {
        await server.close();
        await pool.end();
      },
    };
  };
  const { instanceId } = await pageRequests("", conversationId);
  const { durableStorages } = createPostgresTables(conversationsSchema);
  const ownerToken = async () =>
    (
      await admin.query<{ owner_token: string | null }>(
        `SELECT owner_token FROM ${durableStorages} WHERE storage_key = $1`,
        [instanceId],
      )
    ).rows[0]?.owner_token;
  try {
    // The first process dies with the turn's model request in flight.
    const requested = Promise.withResolvers<void>();
    const first = await instance([
      (_context, options) => {
        requested.resolve();
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(new Error("The process closed.")),
            { once: true },
          );
        });
      },
    ]);
    const client = new AbortController();
    // A quiet stream sends its headers with its first byte, so the request is not awaited.
    const created = first.page
      .chat(alice, conversationId, { signal: client.signal })
      .catch(() => undefined);
    await requested.promise;
    client.abort();
    await created;
    await first.close();
    const owner = await ownerToken();
    expect(owner).toEqual(expect.any(String));

    const second = await instance([() => fauxAssistantMessage("Hello.")]);
    try {
      const wrongWeb = { ...alice, web: "web-2" };
      const { page } = second;
      expect(await page.statuses(wrongWeb)).toEqual(Array(5).fill(403));
      const aborted = await page.request(
        `/chat/${instanceId}/abort`,
        wrongWeb,
        {},
      );
      expect(aborted.status).toBe(403);
      // Long enough for a resumed turn to ask the model.
      await sleep(300);
      expect(second.state.callCount).toBe(0);
      // Nothing took the storage row's ownership, so nothing recovered or resumed it.
      expect(await ownerToken()).toBe(owner);

      // The work was pending: the owner's own reconnect resumes it.
      const resumed = await page.request(`/chat/${instanceId}/stream`, alice);
      expect(resumed.status).toBe(200);
      expect(await resumed.text()).toContain("Hello.");
      expect(second.state.callCount).toBe(1);
      expect(await ownerToken()).not.toBe(owner);
    } finally {
      await second.close();
    }
  } finally {
    await deleteStorage(admin, instanceId);
  }
});
