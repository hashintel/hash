import { request as httpRequest, type IncomingMessage } from "node:http";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createRegistry,
  Harness,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  brunchHeaders,
  brunchRoutes,
  flueConversationIdWeb,
} from "@hashintel/brunch-agent";
import {
  hashSessionCookie,
  turnSubmissionsPerMinute,
} from "@hashintel/brunch-agent/server";

import { scriptedModel } from "../../../test/scripted-model";
import {
  createHashEntry,
  handEditReportsPerMinute,
  hashEntryFromEnvironment,
} from "./hash-entry";
import {
  maxFollowersPerActor,
  maxFollowersPerConversation,
} from "./hash-entry/stream-follower-limit";
import { serveNode } from "./serve-node";

const context = BACKGROUND_CONTEXT;
const apiOrigin = "https://hash-api.test";
const pageOrigin = "https://app.hash.test";
const conversationId = "conversation-1";
const webId = "web-alice";
const alice = { actorKey: "hash:web-alice", cookie: "alice-session" };
const bob = { actorKey: "hash:web-bob", cookie: "bob-session" };

/** hash-api's GraphQL endpoint, answering a known session with its account. */
beforeEach(() => {
  const accounts = new Map([
    [`${hashSessionCookie}=${alice.cookie}`, "web-alice"],
    [`${hashSessionCookie}=${bob.cookie}`, "web-bob"],
  ]);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: unknown, init?: RequestInit) => {
      const account = accounts.get(
        new Headers(init?.headers).get("cookie") ?? "",
      );
      return Response.json(
        account === undefined
          ? { data: null, errors: [{ extensions: { code: "FORBIDDEN" } }] }
          : {
              data: {
                sessionAccount: { webId: account, accountSignupComplete: true },
              },
            },
      );
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** The entry in front of routes that answer which one ran, as the server's would. */
const openEntry = () => {
  const reached: string[] = [];
  const entry = createHashEntry({
    apiOrigin,
    allowedOrigins: [pageOrigin],
    browserCallsPrefix: "/conversations",
    logWarning: () => {},
  });
  const app = new Hono();
  entry.mount(app);
  const answer =
    (route: string) => (request: { text: (body: string) => Response }) => {
      reached.push(route);
      return request.text(route);
    };
  app.post("/chat", async (request) => {
    // The ownership check left the body for the route.
    const body = (await request.req.json()) as { id: string };
    reached.push(`chat ${body.id}`);
    return request.text("chat");
  });
  app.get("/chat/:id/stream", answer("stream"));
  app.post("/chat/:id/abort", answer("abort"));
  app.get("/chat/:id/messages", answer("messages"));
  app.get(`/conversations/:id/${brunchRoutes.browserCalls}`, answer("calls"));
  app.post(
    `/conversations/:id/${brunchRoutes.browserCalls}/${brunchRoutes.handEdits}`,
    answer("hand-edits"),
  );
  app.post(
    `/conversations/:id/${brunchRoutes.browserCalls}/:callId`,
    answer("claim"),
  );
  app.post(
    `/conversations/:id/${brunchRoutes.browserCalls}/:callId/start`,
    answer("start"),
  );
  return { app, entry, reached };
};

type Caller = {
  readonly session?: string;
  readonly conversation?: string;
  readonly web?: string;
};

const headersOf = ({
  session = alice.cookie,
  conversation = conversationId,
  web = webId,
}: Caller) => ({
  origin: pageOrigin,
  "content-type": "application/json",
  cookie: `${hashSessionCookie}=${session}`,
  ...(conversation === ""
    ? {}
    : { [brunchHeaders.conversation]: conversation }),
  ...(web === "" ? {} : { [brunchHeaders.web]: web }),
});

const instanceOf = (actorKey: string, id = conversationId) =>
  flueConversationIdWeb({ actorKey, conversationId: id });

/** Each route that names a conversation, as a request for instance `id`. */
const routesFor = (id: string) => [
  {
    name: "chat",
    method: "POST",
    path: "/chat",
    body: { id, messages: [], trigger: "submit-message" },
  },
  { name: "stream", method: "GET", path: `/chat/${id}/stream` },
  { name: "abort", method: "POST", path: `/chat/${id}/abort` },
  { name: "messages", method: "GET", path: `/chat/${id}/messages` },
  {
    name: "calls",
    method: "GET",
    path: `/conversations/${id}/${brunchRoutes.browserCalls}`,
  },
  {
    name: "hand-edits",
    method: "POST",
    path: `/conversations/${id}/${brunchRoutes.browserCalls}/${brunchRoutes.handEdits}`,
    body: {},
  },
  {
    name: "claim",
    method: "POST",
    path: `/conversations/${id}/${brunchRoutes.browserCalls}/call-1`,
    body: {},
  },
  {
    name: "start",
    method: "POST",
    path: `/conversations/${id}/${brunchRoutes.browserCalls}/call-1/start`,
    body: {},
  },
];

const send = (
  app: Hono,
  route: ReturnType<typeof routesFor>[number],
  caller: Caller = {},
) =>
  app.request(route.path, {
    method: route.method,
    headers: headersOf(caller),
    ...("body" in route ? { body: JSON.stringify(route.body) } : {}),
  });

describe("HASH entry", () => {
  test("a preflight from a HASH origin may send the session and the Brunch headers, and is cached", async () => {
    const { app, reached } = openEntry();
    const preflight = (origin: string) =>
      app.request("/chat", {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": `content-type,${brunchHeaders.conversation},${brunchHeaders.web}`,
        },
      });
    const allowed = await preflight(pageOrigin);
    expect(allowed.status).toBe(204);
    expect(Object.fromEntries(allowed.headers)).toMatchObject({
      "access-control-allow-origin": pageOrigin,
      "access-control-allow-credentials": "true",
      "access-control-max-age": "600",
    });
    expect(
      allowed.headers
        .get("access-control-allow-headers")
        ?.toLowerCase()
        .split(","),
    ).toEqual(["content-type", brunchHeaders.conversation, brunchHeaders.web]);
    const elsewhere = await preflight("https://evil.test");
    expect(elsewhere.headers.get("access-control-allow-origin")).toBeNull();
    expect(reached).toEqual([]);
  });

  test("a body over the byte limit is refused over HTTP with a 413 the page can read", async () => {
    const { app, entry, reached } = openEntry();
    const listener = await serveNode(app.fetch, {
      port: 0,
      maxBodyBytes: 1024,
      refuseTooLarge: entry.refuseTooLarge,
    });
    /** The answer to a POST /chat from the page whose body declares or streams more than the limit. */
    const answer = (declared: boolean) =>
      new Promise<IncomingMessage>((resolve, reject) => {
        const request = httpRequest(
          {
            host: "127.0.0.1",
            port: listener.port,
            path: "/chat",
            method: "POST",
            headers: {
              ...headersOf({}),
              ...(declared ? { "content-length": "2048" } : {}),
            },
          },
          (response) => {
            response.resume();
            resolve(response);
          },
        ).on("error", reject);
        request.write(new Uint8Array(declared ? 2048 : 1500));
        request.end();
      });
    try {
      for (const response of [await answer(true), await answer(false)]) {
        expect(response.statusCode).toBe(413);
        expect(response.headers).toMatchObject({
          "access-control-allow-origin": pageOrigin,
          "access-control-allow-credentials": "true",
          "access-control-expose-headers": "Retry-After",
        });
      }
      expect(reached).toEqual([]);
    } finally {
      await listener.close();
    }
  });

  test("a POST that is not JSON is refused over HTTP with a 415 the page can read, before its body is read or the session, the body's ID or the size checked", async () => {
    const { app, entry, reached } = openEntry();
    const sessionChecks = vi.mocked(fetch).mock.calls.length;
    const listener = await serveNode(app.fetch, {
      port: 0,
      maxBodyBytes: 1024,
      refuseTooLarge: entry.refuseTooLarge,
      refuseUnread: entry.refuseUnread,
    });
    const own = await instanceOf(alice.actorKey);
    /** The answer to a plain-text POST from the page, whose JSON body names `id` under `binding`, padded to `size` bytes. */
    const answer = (
      path: string,
      chat: { id: unknown; binding?: string },
      size: number,
    ) =>
      new Promise<{ response: IncomingMessage; body: string }>(
        (resolve, reject) => {
          const json = JSON.stringify({
            ...chat,
            ...(chat.binding === undefined
              ? {}
              : { binding: { conversationId: chat.binding } }),
            messages: [],
          });
          const request = httpRequest(
            {
              host: "127.0.0.1",
              port: listener.port,
              path,
              method: "POST",
              headers: { ...headersOf({}), "content-type": "text/plain" },
            },
            (response) => {
              const chunks: Buffer[] = [];
              response.on("data", (chunk: Buffer) => chunks.push(chunk));
              response.on("end", () =>
                resolve({ response, body: Buffer.concat(chunks).toString() }),
              );
            },
          ).on("error", reject);
          request.write(json.padEnd(size, " "));
          request.end();
        },
      );
    try {
      const refused = [
        // Over the byte limit: 415, not 413.
        await answer("/chat", { id: own }, 4096),
        // A malformed body ID (400) and a binding naming another conversation (403).
        await answer(
          "/chat",
          { id: "not\u0000an-instance", binding: "conversation-2" },
          0,
        ),
        await answer("/chat", { id: "not-an-instance" }, 0),
        await answer(`/chat/${own}/abort`, { id: own }, 4096),
      ];
      for (const { response, body } of refused) {
        expect(response.statusCode).toBe(415);
        expect(body).toBe("A POST must have Content-Type application/json.");
        expect(response.headers).toMatchObject({
          "access-control-allow-origin": pageOrigin,
          "access-control-allow-credentials": "true",
          "access-control-expose-headers": "Retry-After",
          connection: "close",
        });
      }
      expect(reached).toEqual([]);
      expect(vi.mocked(fetch).mock.calls.length).toBe(sessionChecks);
    } finally {
      await listener.close();
    }
  });

  test("a request without a session is refused with 401 the page can read, before any route", async () => {
    const { app, reached } = openEntry();
    const id = await instanceOf(alice.actorKey);
    for (const route of routesFor(id)) {
      const response = await send(app, route, { session: "unknown" });
      expect(response.status, route.name).toBe(401);
      expect(response.headers.get("access-control-allow-origin")).toBe(
        pageOrigin,
      );
      expect(response.headers.get("access-control-allow-credentials")).toBe(
        "true",
      );
      // So the page can read a 429's or a 503's hint.
      expect(response.headers.get("access-control-expose-headers")).toBe(
        "Retry-After",
      );
    }
    expect(reached).toEqual([]);
  });

  test("the identity route names the session's actor, uncached, without a conversation", async () => {
    const { app } = openEntry();
    const identity = await app.request(brunchRoutes.hashIdentity, {
      headers: headersOf({ conversation: "", web: "" }),
    });
    expect(identity.status).toBe(200);
    expect(identity.headers.get("cache-control")).toBe("no-store");
    expect(identity.headers.get("access-control-allow-origin")).toBe(
      pageOrigin,
    );
    expect(await identity.json()).toEqual({ actorKey: alice.actorKey });
    const signedOut = await app.request(brunchRoutes.hashIdentity, {
      headers: headersOf({ session: "unknown" }),
    });
    expect(signedOut.status).toBe(401);
  });

  test("every route that names a conversation admits only the session's own instance of the named conversation", async () => {
    const { app, reached } = openEntry();
    const own = await instanceOf(alice.actorKey);
    for (const route of routesFor(own)) {
      expect((await send(app, route)).status, route.name).toBe(200);
    }
    expect(reached).toEqual([
      `chat ${own}`,
      "stream",
      "abort",
      "messages",
      "calls",
      "hand-edits",
      "claim",
      "start",
    ]);
    reached.length = 0;

    const refusals = [
      // Bob's session on Alice's instance.
      { caller: { session: bob.cookie }, id: own, status: 403 },
      // Alice's session naming another conversation than the instance's.
      { caller: { conversation: "conversation-2" }, id: own, status: 403 },
      { caller: {}, id: "not-an-instance", status: 403 },
      { caller: { conversation: "" }, id: own, status: 401 },
      { caller: { web: "" }, id: own, status: 401 },
      { caller: { web: "w".repeat(257) }, id: own, status: 400 },
      { caller: { conversation: "c".repeat(257) }, id: own, status: 400 },
      // A conversation ID the server's storage would not keep as it is (`parseStoredId`).
      { caller: { conversation: "c\u0001d" }, id: own, status: 400 },
      { caller: { conversation: "c\td" }, id: own, status: 400 },
      { caller: { conversation: "c\u007Fd" }, id: own, status: 400 },
      { caller: { conversation: "c\u0085d" }, id: own, status: 400 },
      // An instance ID the storage would not keep, in the body or the route: checked before it is compared.
      { caller: {}, id: "i".repeat(257), status: 400 },
      { caller: {}, id: "not\u0000an-instance", status: 400 },
      { caller: {}, id: "not\u0085an-instance", status: 400 },
    ];
    for (const { caller, id, status } of refusals)
      for (const route of routesFor(id))
        expect(
          (await send(app, route, caller)).status,
          `${route.name} ${JSON.stringify(caller).slice(0, 80)}`,
        ).toBe(status);
    expect(reached).toEqual([]);
  });

  test("a chat body's ID that is no stored ID is refused with 400 before it is compared", async () => {
    const { app, reached } = openEntry();
    const chat = (id: unknown) =>
      app.request("/chat", {
        method: "POST",
        headers: headersOf({}),
        body: JSON.stringify({ id, messages: [], trigger: "submit-message" }),
      });
    // A lone surrogate, which no URL can carry, and IDs that are not strings.
    for (const id of ["instance-\uD83D", 5, null, undefined])
      // One request after another.
      // eslint-disable-next-line no-await-in-loop
      expect((await chat(id)).status, JSON.stringify(id)).toBe(400);
    // A malformed ID and a binding naming another conversation: the malformed ID is refused first.
    const foreignBinding = await app.request("/chat", {
      method: "POST",
      headers: headersOf({}),
      body: JSON.stringify({
        id: "not\u0000an-instance",
        binding: { conversationId: "conversation-2" },
        messages: [],
        trigger: "submit-message",
      }),
    });
    expect(foreignBinding.status).toBe(400);
    expect(reached).toEqual([]);
  });

  test("a chat request's binding must name the conversation its header names", async () => {
    const { app, reached } = openEntry();
    const id = await instanceOf(alice.actorKey);
    const chat = (binding: unknown) =>
      app.request("/chat", {
        method: "POST",
        headers: headersOf({}),
        body: JSON.stringify({
          id,
          messages: [],
          trigger: "submit-message",
          binding,
        }),
      });
    expect(
      (await chat({ conversationId: "conversation-2", documentId: "net-1" }))
        .status,
    ).toBe(403);
    expect(reached).toEqual([]);
    expect((await chat({ conversationId, documentId: "net-1" })).status).toBe(
      200,
    );
    expect(reached).toEqual([`chat ${id}`]);
  });

  test("only POST /chat counts toward the turn limit, per actor", async () => {
    const { app } = openEntry();
    const own = await instanceOf(alice.actorKey);
    const [chat, stream] = routesFor(own);
    const statuses = [];
    for (let i = 0; i <= turnSubmissionsPerMinute; i++)
      // Each turn waits for the one before, as the limit counts in order.
      // eslint-disable-next-line no-await-in-loop
      statuses.push((await send(app, chat!)).status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(
      turnSubmissionsPerMinute,
    );
    const limited = await send(app, chat!);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).not.toBeNull();
    expect((await send(app, stream!)).status).toBe(200);
    const bobs = routesFor(await instanceOf(bob.actorKey));
    expect((await send(app, bobs[0]!, { session: bob.cookie })).status).toBe(
      200,
    );
  });

  test("hand-edit reports count toward a limit of their own, per actor, apart from turns", async () => {
    const { app, reached } = openEntry();
    const own = routesFor(await instanceOf(alice.actorKey));
    const chat = own.find(({ name }) => name === "chat")!;
    const handEdits = own.find(({ name }) => name === "hand-edits")!;
    const claim = own.find(({ name }) => name === "claim")!;
    const statuses = [];
    for (let i = 0; i < handEditReportsPerMinute; i++)
      // Each report waits for the one before, as the limit counts in order.
      // eslint-disable-next-line no-await-in-loop
      statuses.push((await send(app, handEdits)).status);
    expect(statuses.every((status) => status === 200)).toBe(true);
    const limited = await send(app, handEdits);
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "too many hand-edits" });
    expect(limited.headers.get("retry-after")).not.toBeNull();
    expect(reached.filter((route) => route === "hand-edits")).toHaveLength(
      handEditReportsPerMinute,
    );
    // Turns and browser calls keep their own budgets, and other actors theirs.
    expect((await send(app, chat)).status).toBe(200);
    expect((await send(app, claim)).status).toBe(200);
    const bobs = routesFor(await instanceOf(bob.actorKey));
    expect(
      (
        await send(
          app,
          bobs.find(({ name }) => name === "hand-edits")!,
          { session: bob.cookie },
        )
      ).status,
    ).toBe(200);
  });

  test("an actor's hand-edit reports share one budget across its conversations", async () => {
    const { app, reached } = openEntry();
    const otherConversation = `${conversationId}-other`;
    const first = routesFor(await instanceOf(alice.actorKey)).find(
      ({ name }) => name === "hand-edits",
    )!;
    const second = routesFor(
      await instanceOf(alice.actorKey, otherConversation),
    ).find(({ name }) => name === "hand-edits")!;
    const statuses = [];
    for (let i = 0; i < handEditReportsPerMinute; i++) {
      const sent =
        i % 2 === 0
          ? send(app, first)
          : send(app, second, { conversation: otherConversation });
      // Each report waits for the one before, as the limit counts in order.
      // eslint-disable-next-line no-await-in-loop
      statuses.push((await sent).status);
    }
    expect(statuses.every((status) => status === 200)).toBe(true);
    expect((await send(app, first)).status).toBe(429);
    expect(
      (await send(app, second, { conversation: otherConversation })).status,
    ).toBe(429);
    expect(reached.filter((route) => route === "hand-edits")).toHaveLength(
      handEditReportsPerMinute,
    );
  });

  describe("streams following a turn", () => {
    /**
     * The entry in front of a reconnect route that streams until the test
     * ends it, or answers 204 for an idle conversation `idle` names.
     */
    const openStreams = (idle: ReadonlySet<string> = new Set()) => {
      const entry = createHashEntry({
        apiOrigin,
        allowedOrigins: [pageOrigin],
        browserCallsPrefix: "/conversations",
        logWarning: () => {},
      });
      const app = new Hono();
      entry.mount(app);
      const ends: (() => void)[] = [];
      app.get("/chat/:id/stream", (request) => {
        if (idle.has(request.req.param("id"))) return request.body(null, 204);
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => {
            controller.enqueue(new TextEncoder().encode(": open\n\n"));
            ends.push(() => controller.close());
          },
        });
        return new Response(body, {
          headers: { "content-type": "text/event-stream" },
        });
      });
      const follow = async (
        actor: typeof alice,
        conversation = conversationId,
      ) =>
        app.request(
          `/chat/${await instanceOf(actor.actorKey, conversation)}/stream`,
          {
            headers: headersOf({ session: actor.cookie, conversation }),
          },
        );
      return { follow, ends };
    };

    test("a conversation has at most 8 at once; one more is refused 429 with Retry-After until one ends or its client leaves", async () => {
      const { follow, ends } = openStreams();
      const open = [];
      for (let i = 0; i < maxFollowersPerConversation; i++)
        // eslint-disable-next-line no-await-in-loop -- Each follower is counted in turn.
        open.push(await follow(alice));
      expect(open.map(({ status }) => status)).toEqual(
        Array(maxFollowersPerConversation).fill(200),
      );

      const refused = await follow(alice);
      expect(refused.status).toBe(429);
      expect(await refused.json()).toEqual({ error: "too many streams" });
      expect(refused.headers.get("retry-after")).toBe("5");
      // Another conversation of the same actor has room of its own.
      expect((await follow(alice, "conversation-2")).status).toBe(200);

      // A client leaving frees its place.
      await open[0]!.body?.cancel();
      expect((await follow(alice)).status).toBe(200);
      expect((await follow(alice)).status).toBe(429);

      // So does a stream that ends.
      ends[1]!();
      await open[1]!.text();
      expect((await follow(alice)).status).toBe(200);
    });

    test("an actor has at most 16 at once across conversations, apart from other actors", async () => {
      const { follow } = openStreams();
      const statuses = [];
      for (let i = 0; i < maxFollowersPerActor; i++)
        // eslint-disable-next-line no-await-in-loop -- Each follower is counted in turn.
        statuses.push((await follow(alice, `conversation-${i % 4}`)).status);
      expect(statuses.every((status) => status === 200)).toBe(true);

      expect((await follow(alice, "conversation-9")).status).toBe(429);
      expect((await follow(bob, "conversation-0")).status).toBe(200);
    });

    test("an idle conversation's 204 frees its place at once", async () => {
      const { follow } = openStreams(
        new Set([await instanceOf(alice.actorKey)]),
      );
      for (let i = 0; i <= maxFollowersPerActor; i++)
        // eslint-disable-next-line no-await-in-loop -- Each reconnect is counted in turn.
        expect((await follow(alice)).status).toBe(204);
    });
  });

  test("a conversation admits only the actor and web its creating request recorded", async () => {
    const { app, entry } = openEntry();
    const { models, model } = scriptedModel([]);
    const harness = await Harness.open(
      new MemoryStorage(),
      { models, registry: createRegistry(), now: Date.now },
      context,
    );
    try {
      const root = await harness.root(context, { agent: { model } });
      const conversation = { harness, root };
      app.post("/record/:id", async (request) => {
        await harness.commit(
          (tx) => entry.recordActor(request)(tx, root.id),
          context,
        );
        return request.text("recorded");
      });
      app.get(
        "/admit/:id",
        async (request) =>
          (await entry.admitConversation(conversation, request)) ??
          request.text("admitted"),
      );
      const id = await instanceOf(alice.actorKey);
      const admit = async (caller: Caller, instance = id) =>
        (
          await app.request(`/admit/${instance}`, {
            headers: headersOf(caller),
          })
        ).status;

      // A conversation with no recorded actor is nobody's.
      expect(await admit({})).toBe(403);
      expect(
        (
          await app.request(`/record/${id}`, {
            method: "POST",
            headers: headersOf({}),
          })
        ).status,
      ).toBe(200);
      expect(await admit({})).toBe(200);
      expect(await admit({ web: "web-other" })).toBe(403);
    } finally {
      await harness.close(context);
    }
  });
});

describe("hashEntryFromEnvironment", () => {
  test("reads hash-api's origin and the exact page origins", () => {
    expect(
      hashEntryFromEnvironment({
        API_ORIGIN: "https://api.hash.ai/",
        BRUNCH_HASH_CORS_ALLOWED_ORIGINS:
          " https://app.hash.ai, http://localhost:3000 ",
      }),
    ).toEqual({
      apiOrigin: "https://api.hash.ai",
      allowedOrigins: ["https://app.hash.ai", "http://localhost:3000"],
    });
  });

  test.each([
    [{ BRUNCH_HASH_CORS_ALLOWED_ORIGINS: "https://app.hash.ai" }, "API_ORIGIN"],
    [{ API_ORIGIN: "https://api.hash.ai" }, "BRUNCH_HASH_CORS_ALLOWED_ORIGINS"],
    // Brunch's route reads a blank list as none; this server requires one.
    [
      {
        API_ORIGIN: "https://api.hash.ai",
        BRUNCH_HASH_CORS_ALLOWED_ORIGINS: " ",
      },
      "BRUNCH_HASH_CORS_ALLOWED_ORIGINS",
    ],
    [
      { API_ORIGIN: "not a url", BRUNCH_HASH_CORS_ALLOWED_ORIGINS: pageOrigin },
      "API_ORIGIN",
    ],
    [
      {
        API_ORIGIN: "https://api.hash.ai",
        BRUNCH_HASH_CORS_ALLOWED_ORIGINS: "https://*.hash.ai",
      },
      "BRUNCH_HASH_CORS_ALLOWED_ORIGINS",
    ],
    [
      {
        API_ORIGIN: "https://api.hash.ai",
        BRUNCH_HASH_CORS_ALLOWED_ORIGINS: "https://app.hash.ai/path",
      },
      "BRUNCH_HASH_CORS_ALLOWED_ORIGINS",
    ],
    [
      {
        API_ORIGIN: "https://api.hash.ai",
        BRUNCH_HASH_CORS_ALLOWED_ORIGINS: "https://app.hash.ai,,",
      },
      "BRUNCH_HASH_CORS_ALLOWED_ORIGINS",
    ],
  ])("refuses %j, naming %s", (environment, variable) => {
    expect(() => hashEntryFromEnvironment(environment)).toThrow(variable);
  });
});
