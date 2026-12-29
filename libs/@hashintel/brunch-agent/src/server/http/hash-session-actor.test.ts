import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";

import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import {
  hashSessionActorResolver,
  hashSessionCookie,
  type SessionActorCache,
} from "./hash-session-actor";

import type { AddressInfo } from "node:net";

/** What hash-api answers each session cookie pair; unknown sessions are refused as hash-api refuses them. */
const answers = new Map<
  string,
  { status: number; body?: string; location?: string; endless?: boolean }
>();
const calls: { cookie: string | undefined; path: string | undefined }[] = [];
/** While set, hash-api holds every answer until it settles. */
let held: Promise<void> | undefined;
/** Sessions whose endless answer the caller stopped reading. */
const released: string[] = [];
let hashApi: Server;
let apiOrigin: string;

const account = (webId: string, accountSignupComplete = true) =>
  JSON.stringify({
    data: { sessionAccount: { webId, accountSignupComplete } },
  });

/** The resolver sends a flat selection; GraphQL ignores comments and commas. */
const selectsAccount = (body: string): boolean => {
  const { query } = JSON.parse(body) as { query?: unknown };
  if (typeof query !== "string") return false;
  const selection = /\bsessionAccount\s*\{([\w\s]*)\}/u.exec(
    query.replace(/#[^\r\n]*|,/gu, " "),
  );
  const fields = selection?.[1]?.trim().split(/\s+/u) ?? [];
  return fields.includes("webId") && fields.includes("accountSignupComplete");
};

beforeAll(async () => {
  hashApi = createServer((request, response) => {
    calls.push({ cookie: request.headers.cookie, path: request.url });
    const cookie = request.headers.cookie ?? "";
    const requested: Buffer[] = [];
    request.on("data", (chunk: Buffer) => requested.push(chunk));
    const answer = answers.get(cookie) ?? {
      status: 200,
      body: JSON.stringify({
        data: null,
        errors: [{ message: "no", extensions: { code: "FORBIDDEN" } }],
      }),
    };
    void Promise.all([once(request, "end"), held]).then(() => {
      if (!selectsAccount(Buffer.concat(requested).toString())) {
        response
          .writeHead(400, { "content-type": "application/json" })
          .end(JSON.stringify({ errors: [{ message: "unselected field" }] }));
        return;
      }
      response.writeHead(answer.status, {
        "content-type": "application/json",
        ...(answer.location ? { location: answer.location } : {}),
      });
      if (answer.endless) {
        // A body that never ends: only the caller letting it go closes it.
        response.on("close", () => released.push(cookie));
        response.write("<html>");
        return;
      }
      response.end(answer.body);
    });
  });
  hashApi.listen(0, "127.0.0.1");
  await once(hashApi, "listening");
  apiOrigin = `http://127.0.0.1:${(hashApi.address() as AddressInfo).port}/`;
});

afterAll(async () => {
  hashApi.closeAllConnections();
  hashApi.close();
  await once(hashApi, "close");
});

afterEach(() => {
  answers.clear();
  calls.length = 0;
  released.length = 0;
  held = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const session = (value: string) => `${hashSessionCookie}=${value}`;
const requestWith = (cookie?: string) =>
  new Request("http://agent.test/conversations/c", {
    headers: cookie === undefined ? {} : { cookie },
  });

test("a complete account's session names its actor and web, from a Request or bare Headers, and only its cookie reaches hash-api", async () => {
  answers.set(session("owner"), { status: 200, body: account("web-1") });
  const warnings: unknown[] = [];
  const resolve = hashSessionActorResolver({
    apiOrigin,
    logWarning: (...warning) => warnings.push(warning),
  });

  expect(await resolve(requestWith(`a=1; ${session("owner")}; b=2`))).toEqual({
    kind: "actor",
    actorKey: "hash:web-1",
    webId: "web-1",
  });
  expect(calls).toEqual([{ cookie: session("owner"), path: "/graphql" }]);
  // Cached: the same answer without asking again.
  expect(
    await resolve({ headers: new Headers({ cookie: session("owner") }) }),
  ).toEqual({ kind: "actor", actorKey: "hash:web-1", webId: "web-1" });
  expect(calls).toHaveLength(1);
  expect(warnings).toEqual([]);
});

test("no cookie, no hash-api, a signed-out session or one mid-signup is refused, and no refusal is reused", async () => {
  answers.set(session("mid-signup"), {
    status: 200,
    body: account("web-2", false),
  });
  const cache: SessionActorCache = new Map();
  const resolve = hashSessionActorResolver({
    apiOrigin,
    cache,
    logWarning: () => {},
  });
  const refused = { kind: "refused" };

  expect(await resolve(requestWith())).toEqual(refused);
  expect(await resolve(requestWith(`${hashSessionCookie}=`))).toEqual(refused);
  expect(
    await hashSessionActorResolver({
      apiOrigin: "",
      logWarning: () => {},
    })(requestWith(session("owner"))),
  ).toEqual(refused);
  expect(calls).toEqual([]);

  for (const value of ["signed-out", "mid-signup", "signed-out", "mid-signup"])
    expect(await resolve(requestWith(session(value)))).toEqual(refused);
  expect(calls).toHaveLength(4);
  expect(cache.size).toBe(0);
});

test("hash-api's GraphQL endpoint sits under its configured path, however many slashes end it", async () => {
  answers.set(session("owner"), { status: 200, body: account("web-1") });
  const bareOrigin = apiOrigin.slice(0, -1);
  for (const configured of [
    bareOrigin,
    `${bareOrigin}/`,
    `${bareOrigin}///`,
    `${bareOrigin}/api`,
    `${bareOrigin}/api//`,
  ])
    expect(
      await hashSessionActorResolver({
        apiOrigin: configured,
        logWarning: () => {},
      })(requestWith(session("owner"))),
      configured,
    ).toEqual({ kind: "actor", actorKey: "hash:web-1", webId: "web-1" });
  expect(calls.map(({ path }) => path)).toEqual([
    "/graphql",
    "/graphql",
    "/graphql",
    "/api/graphql",
    "/api/graphql",
  ]);
});

test("an answer is reused for 30 seconds under a digest of the session, then asked again", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  answers.set(session("owner"), { status: 200, body: account("web-1") });
  const cache: SessionActorCache = new Map();
  const resolve = hashSessionActorResolver({
    apiOrigin,
    cache,
    logWarning: () => {},
  });
  await resolve(requestWith(session("owner")));
  vi.setSystemTime(Date.now() + 29_999);
  await resolve(requestWith(session("owner")));
  expect(calls).toHaveLength(1);
  expect([...cache.keys()]).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/u)]);
  expect(JSON.stringify([...cache])).not.toContain("owner");

  vi.setSystemTime(Date.now() + 1);
  await resolve(requestWith(session("owner")));
  expect(calls).toHaveLength(2);
});

test("hash-api failing to answer is unavailable, not a refusal, and the warning names no session", async () => {
  answers.set(session("fault"), { status: 502 });
  answers.set(session("not-json"), { status: 200, body: "<html>" });
  answers.set(session("no-account"), {
    status: 200,
    body: JSON.stringify({ data: { me: null } }),
  });
  // A redirect is not followed, so the session never reaches its target.
  answers.set(session("redirect"), {
    status: 302,
    location: `${apiOrigin}elsewhere`,
  });
  const warnings: unknown[][] = [];
  const resolve = hashSessionActorResolver({
    apiOrigin,
    logWarning: (...warning) => warnings.push(warning),
  });

  for (const value of ["fault", "not-json", "no-account", "redirect"])
    expect(await resolve(requestWith(session(value))), value).toEqual({
      kind: "unavailable",
    });
  expect(calls.map(({ path }) => path)).toEqual([
    "/graphql",
    "/graphql",
    "/graphql",
    "/graphql",
  ]);

  const closed = createServer();
  closed.listen(0, "127.0.0.1");
  await once(closed, "listening");
  const closedOrigin = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
  closed.close();
  await once(closed, "close");
  expect(
    await hashSessionActorResolver({
      apiOrigin: closedOrigin,
      logWarning: (...warning) => warnings.push(warning),
    })(requestWith(session("owner"))),
  ).toEqual({ kind: "unavailable" });

  expect(warnings).toEqual([
    ["HASH session check answered unexpectedly", { status: 502 }],
    ["HASH session check answered unexpectedly", { status: 200 }],
    ["HASH session check named no account"],
    ["HASH session check answered unexpectedly", { status: 302 }],
    ["HASH session check failed", { error: "TypeError" }],
  ]);
  expect(JSON.stringify(warnings)).not.toContain(hashSessionCookie);
});

/** Holds hash-api's answers until the returned release is called. */
const holdAnswers = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  held = promise;
  return resolve;
};

const digestOf = (cookiePair: string) =>
  createHash("sha256").update(cookiePair).digest("hex");

test("concurrent cold lookups of one session share one hash-api call; other sessions and other resolvers ask on their own", async () => {
  answers.set(session("owner"), { status: 200, body: account("web-1") });
  answers.set(session("other"), { status: 200, body: account("web-2") });
  const cache: SessionActorCache = new Map();
  const resolve = hashSessionActorResolver({
    apiOrigin,
    cache,
    logWarning: () => {},
  });
  // A second resolver, even one sharing the cache, is never joined in flight.
  const resolveElsewhere = hashSessionActorResolver({
    apiOrigin,
    cache,
    logWarning: () => {},
  });
  const release = holdAnswers();

  const pending = Promise.all([
    resolve(requestWith(session("owner"))),
    resolve(requestWith(`a=1; ${session("owner")}`)),
    resolve(requestWith(session("owner"))),
    resolve(requestWith(session("other"))),
    resolveElsewhere(requestWith(session("owner"))),
  ]);
  await vi.waitFor(() => expect(calls).toHaveLength(3));
  release();
  const owner = { kind: "actor", actorKey: "hash:web-1", webId: "web-1" };
  expect(await pending).toEqual([
    owner,
    owner,
    owner,
    { kind: "actor", actorKey: "hash:web-2", webId: "web-2" },
    owner,
  ]);
  const askedFor = (value: string) =>
    calls.filter(({ cookie }) => cookie === session(value)).length;
  expect([askedFor("owner"), askedFor("other")]).toEqual([2, 1]);

  // Answered, the session is cached rather than asked again.
  expect(await resolve(requestWith(session("owner")))).toEqual(owner);
  expect(calls).toHaveLength(3);
});

test("a refusal or an unavailable answer is shared only while in flight, and asked again afterwards", async () => {
  answers.set(session("fault"), { status: 502 });
  const cache: SessionActorCache = new Map();
  const resolve = hashSessionActorResolver({
    apiOrigin,
    cache,
    logWarning: () => {},
  });

  const sharedOnlyInFlight = async (
    value: string,
    kind: "refused" | "unavailable",
  ) => {
    calls.length = 0;
    const release = holdAnswers();
    const pending = Promise.all([
      resolve(requestWith(session(value))),
      resolve(requestWith(session(value))),
    ]);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    release();
    expect(await pending, value).toEqual([{ kind }, { kind }]);
    expect(calls, value).toHaveLength(1);

    expect(await resolve(requestWith(session(value))), value).toEqual({
      kind,
    });
    expect(calls, value).toHaveLength(2);
  };
  await sharedOnlyInFlight("signed-out", "refused");
  await sharedOnlyInFlight("fault", "unavailable");
  expect(cache.size).toBe(0);
});

test("the cache keeps at most 1,024 sessions: expired ones go first, then the oldest, which is asked again when it returns", async () => {
  answers.set(session("owner"), { status: 200, body: account("web-1") });
  answers.set(session("oldest"), { status: 200, body: account("web-0") });
  const fresh = Date.now() + 60_000;
  const cache: SessionActorCache = new Map([
    [digestOf(session("oldest")), { actorKey: "hash:web-0", expiresAt: fresh }],
  ]);
  for (let i = 1; i < 1_024; i++)
    cache.set(`filler-${i}`, {
      actorKey: `hash:filler-${i}`,
      expiresAt: fresh,
    });
  const resolve = hashSessionActorResolver({
    apiOrigin,
    cache,
    logWarning: () => {},
  });

  await resolve(requestWith(session("owner")));
  expect(cache.size).toBe(1_024);
  expect(cache.has(digestOf(session("oldest")))).toBe(false);
  expect([...cache.keys()].at(0)).toBe("filler-1");
  expect([...cache.keys()].at(-1)).toBe(digestOf(session("owner")));
  expect(calls).toHaveLength(1);

  // Evicted, the session is checked with hash-api again, not refused.
  expect(await resolve(requestWith(session("oldest")))).toEqual({
    kind: "actor",
    actorKey: "hash:web-0",
    webId: "web-0",
  });
  expect(calls).toHaveLength(2);
  expect(cache.size).toBe(1_024);
  expect(cache.has("filler-1")).toBe(false);

  // An expired entry makes room before any fresh one is evicted.
  cache.set("filler-5", { actorKey: "hash:filler-5", expiresAt: 0 });
  cache.delete(digestOf(session("owner")));
  await resolve(requestWith(session("owner")));
  expect(cache.size).toBe(1_023);
  expect(cache.has("filler-2")).toBe(true);
  expect(cache.has("filler-5")).toBe(false);

  // Expiry is judged when the answer lands, while the new answer's 30 seconds
  // run from when its lookup began.
  vi.useFakeTimers({ toFake: ["Date"] });
  answers.set(session("late"), { status: 200, body: account("web-3") });
  const startedAt = Date.now();
  cache.clear();
  cache.set("oldest-fresh", {
    actorKey: "hash:oldest-fresh",
    expiresAt: startedAt + 60_000,
  });
  cache.set("lapses-in-flight", {
    actorKey: "hash:lapses-in-flight",
    expiresAt: startedAt + 1_000,
  });
  for (let i = 2; i < 1_024; i++)
    cache.set(`filler-${i}`, {
      actorKey: `hash:filler-${i}`,
      expiresAt: startedAt + 60_000,
    });
  calls.length = 0;
  const release = holdAnswers();
  const asked = once(hashApi, "request");
  const pending = resolve(requestWith(session("late")));
  await asked;
  vi.setSystemTime(startedAt + 2_000);
  release();
  await pending;
  expect(calls).toHaveLength(1);
  expect(cache.size).toBe(1_024);
  expect(cache.has("lapses-in-flight")).toBe(false);
  expect(cache.has("oldest-fresh")).toBe(true);
  expect(cache.get(digestOf(session("late")))?.expiresAt).toBe(
    startedAt + 30_000,
  );
});

test("an answer other than 200 is let go unread, even when cancelling it fails", async () => {
  answers.set(session("endless"), { status: 502, endless: true });
  const warnings: unknown[][] = [];
  const resolve = hashSessionActorResolver({
    apiOrigin,
    logWarning: (...warning) => warnings.push(warning),
  });

  expect(await resolve(requestWith(session("endless")))).toEqual({
    kind: "unavailable",
  });
  await vi.waitFor(() => expect(released).toEqual([session("endless")]));

  const cancelled: unknown[] = [];
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        new ReadableStream({
          pull: (controller) => controller.enqueue(new Uint8Array([60])),
          cancel: (reason) => {
            cancelled.push(reason);
            throw new Error("cancel failed");
          },
        }),
        { status: 503 },
      ),
    );
    expect(await resolve(requestWith(session("controlled")))).toEqual({
      kind: "unavailable",
    });
    await new Promise((resolveTick) => {
      setImmediate(resolveTick);
    });
    expect(cancelled).toHaveLength(1);
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
  expect(warnings).toEqual([
    ["HASH session check answered unexpectedly", { status: 502 }],
    ["HASH session check answered unexpectedly", { status: 503 }],
  ]);
});
