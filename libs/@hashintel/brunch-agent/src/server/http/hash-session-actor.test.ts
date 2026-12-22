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
  { status: number; body?: string; location?: string }
>();
const calls: { cookie: string | undefined; path: string | undefined }[] = [];
let hashApi: Server;
let apiOrigin: string;

const account = (webId: string, accountSignupComplete = true) =>
  JSON.stringify({
    data: { sessionAccount: { webId, accountSignupComplete } },
  });

beforeAll(async () => {
  hashApi = createServer((request, response) => {
    calls.push({ cookie: request.headers.cookie, path: request.url });
    const answer = answers.get(request.headers.cookie ?? "") ?? {
      status: 200,
      body: JSON.stringify({
        data: null,
        errors: [{ message: "no", extensions: { code: "FORBIDDEN" } }],
      }),
    };
    response.writeHead(answer.status, {
      "content-type": "application/json",
      ...(answer.location ? { location: answer.location } : {}),
    });
    response.end(answer.body);
  });
  hashApi.listen(0, "127.0.0.1");
  await once(hashApi, "listening");
  apiOrigin = `http://127.0.0.1:${(hashApi.address() as AddressInfo).port}/`;
});

afterAll(async () => {
  hashApi.close();
  await once(hashApi, "close");
});

afterEach(() => {
  answers.clear();
  calls.length = 0;
  vi.useRealTimers();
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
