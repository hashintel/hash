import { once } from "node:events";
import { createServer } from "node:http";

import {
  fauxAssistantMessage,
  type Context,
  type SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";

import {
  agentOwnershipHeaders,
  brunchRoutes,
  hashDraftReadingsRoute,
  parseHashDraftReadings,
} from "@hashintel/brunch-agent";

import { brunchEnv } from "../../env.ts";
import { flueConversationId } from "../../shared/conversation/identity.ts";
import { hashSessionCookie } from "./hash-session-actor.ts";

import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

const flue = vi.hoisted(() => ({
  /** Requests any agent's Flue router received: turns, history, streams. */
  routed: [] as string[],
}));
const openai = vi.hoisted(() => ({
  calls: [] as { context: Context; options: SimpleStreamOptions | undefined }[],
}));

vi.mock("../telemetry-bootstrap.ts", () => ({}));
vi.mock("../../agents/petrinaut/agent.ts", () => ({
  PetrinautAgent: { agentName: "brunch-chat-agent" },
}));
vi.mock("../../agents/hash/agent.ts", () => ({
  HashAgent: { agentName: "brunch-hash-agent" },
}));
vi.mock("../chat-model-configuration.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../chat-model-configuration.ts")>()),
  verifyChatModel: () => Promise.resolve({ verified: true }),
}));
vi.mock("@flue/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/runtime")>()),
  instrument: () => {},
  setProvider: () => {},
}));
// Every request a conversation would see lands here, so none for a readings
// request shows it reached no conversation.
vi.mock("@flue/runtime/routing", async () => {
  const { Hono } = await import("hono");
  return {
    createAgentRouter: ({ agentName }: { agentName: string }) =>
      new Hono().all("/:id", (context) => {
        flue.routed.push(`${context.req.method} ${context.req.path}`);
        return context.text(agentName);
      }),
  };
});
// The app's OpenAI provider, scripted: the readings pass's real model and
// credential lookup run over it.
const scripted = vi.hoisted(() => ({
  responses: [] as (() => unknown)[],
}));
vi.mock("@earendil-works/pi-ai/providers/openai", async () => {
  const pi = await import("@earendil-works/pi-ai");
  const faux = pi.fauxProvider({
    provider: "openai",
    models: [{ id: "gpt-5.4-mini" }, { id: "gpt-5.5" }],
  });
  const respond = async (
    context: Context,
    options: SimpleStreamOptions | undefined,
  ) => {
    openai.calls.push({ context, options });
    const next = scripted.responses.shift();
    if (next === undefined) throw new Error("No scripted response left.");
    return (await next()) as ReturnType<typeof pi.fauxAssistantMessage>;
  };
  faux.setResponses(Array.from({ length: 200 }, () => respond as never));
  return { openaiProvider: () => faux.provider };
});

const hashOrigin = "https://hash.example.com";
const ownerSession = "owner-session";
const sessionCookie = (value = ownerSession) => ({
  cookie: `${hashSessionCookie}=${value}`,
});
const me = (webId: string, accountSignupComplete = true) => ({
  data: { sessionAccount: { webId, accountSignupComplete } },
});
const signedOut = {
  data: null,
  errors: [{ message: "Not signed in.", extensions: { code: "FORBIDDEN" } }],
};
const hashApi = {
  origin: "",
  calls: 0,
  answers: new Map<string, object>(),
};
let hashApiServer: Server | undefined;
beforeAll(async () => {
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      hashApi.calls += 1;
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(
          JSON.stringify(
            hashApi.answers.get(request.headers.cookie ?? "") ?? signedOut,
          ),
        );
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  hashApiServer = server;
  hashApi.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(
  () =>
    new Promise((resolve) => {
      hashApiServer?.close(resolve);
    }),
);
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("BRUNCH_CHAT_MODEL", "claude-sonnet-4-6");
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv(brunchEnv.apiOrigin, hashApi.origin);
  vi.stubEnv(brunchEnv.hashCorsAllowedOrigins, hashOrigin);
  hashApi.calls = 0;
  hashApi.answers.clear();
  hashApi.answers.set(sessionCookie().cookie, me("account-1"));
  hashApi.answers.set(sessionCookie("other").cookie, me("account-2"));
  hashApi.answers.set(
    sessionCookie("mid-signup").cookie,
    me("account-3", false),
  );
  flue.routed.length = 0;
  openai.calls.length = 0;
  scripted.responses.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const answer = (text: string) => () => fauxAssistantMessage(text);
const draft =
  "Then its repair ties up a bay for about 12 hours, and a job needs both of them on the same truck.";
const readings = {
  ambiguities: [
    {
      quote: "on the same truck",
      readings: [
        "on one truck together",
        "on the same truck, one after the other",
      ],
    },
  ],
};

const loadApp = async () => {
  const [{ default: app }, { logger }] = await Promise.all([
    import("../../app.ts"),
    import("../logger.ts"),
  ]);
  const logged = [
    vi.spyOn(logger, "info").mockReturnThis(),
    vi.spyOn(logger, "warn").mockReturnThis(),
    vi.spyOn(logger, "error").mockReturnThis(),
  ];
  return {
    app,
    /** Everything the app logged, as one string. */
    logText: () => JSON.stringify(logged.flatMap((spy) => spy.mock.calls)),
    /** What the app logged as a warning or error. */
    warnText: () =>
      JSON.stringify(logged.slice(1).flatMap((spy) => spy.mock.calls)),
  };
};

type Loaded = Awaited<ReturnType<typeof loadApp>>;

const ask = async (
  app: Loaded["app"],
  {
    body = { draft },
    headers = {},
  }: { body?: unknown; headers?: Record<string, string> } = {},
) => {
  const response = await app.fetch(
    new Request(`http://brunch.test${hashDraftReadingsRoute}`, {
      method: "POST",
      headers: {
        Origin: hashOrigin,
        "content-type": "application/json",
        ...sessionCookie(),
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  return {
    status: response.status,
    body: (await response.json()) as unknown,
    origin: response.headers.get("access-control-allow-origin"),
    credentials: response.headers.get("access-control-allow-credentials"),
    cacheControl: response.headers.get("cache-control"),
    retryAfter: response.headers.get("retry-after"),
  };
};

test("the route sits under the HASH agent's mount, beside the identity route", () => {
  expect(hashDraftReadingsRoute).toBe(
    `${brunchRoutes.agents}/${brunchRoutes.hashAgent}/draft-readings`,
  );
});

test("a signed-in person's draft gets quotes and replacement readings from one fixed model request, privately", async () => {
  const { app, logText } = await loadApp();
  scripted.responses.push(answer(JSON.stringify(readings)));
  const answered = await ask(app, {
    headers: { "x-brunch-actor": "hash:account-2" },
  });
  expect(answered).toEqual({
    status: 200,
    body: readings,
    origin: hashOrigin,
    credentials: "true",
    cacheControl: "no-store",
    retryAfter: null,
  });
  expect(parseHashDraftReadings(answered.body)).toEqual(readings);
  // One request: the fixed model, the fixed instruction, the draft alone.
  expect(openai.calls).toHaveLength(1);
  const [call] = openai.calls;
  const messages = call!.context.messages;
  expect(messages.filter(({ role }) => role === "user")).toEqual([
    expect.objectContaining({
      content: `<draft>\n${draft}\n</draft>`,
    }),
  ]);
  expect(JSON.stringify(messages)).toContain("most drafts should get none");
  expect(call!.options?.maxTokens).toBe(1_200);
  expect(call!.options?.reasoning).toBeUndefined();
  // No conversation saw it, and nothing logged carries its words.
  expect(flue.routed).toEqual([]);
  expect(logText()).toContain("draft readings answered");
  expect(logText()).not.toContain("same truck");
  expect(logText()).not.toContain("account-1");
});

test("a draft nothing in is worth asking about answers an empty list", async () => {
  const { app } = await loadApp();
  scripted.responses.push(answer('{"ambiguities":[]}'));
  expect(await ask(app)).toMatchObject({
    status: 200,
    body: { ambiguities: [] },
  });
});

test("a provider failure or an answer that isn't readings is a failure, never an empty result, and its text stays out of logs", async () => {
  const { app, logText, warnText } = await loadApp();
  scripted.responses.push(
    () =>
      fauxAssistantMessage("", {
        stopReason: "error",
        errorMessage: "401 Incorrect API key sk-secret-key for same truck",
      }),
    answer("Here are the readings: same truck"),
    answer('{"ambiguities":[{"quote":"same truck","readings":["one"]}]}'),
    answer('```json\n{"ambiguities":[]}\n```'),
  );
  for (let i = 0; i < 4; i++)
    expect(await ask(app)).toMatchObject({
      status: 502,
      body: { error: "draft readings failed" },
      cacheControl: "no-store",
    });
  expect(openai.calls).toHaveLength(4);
  expect(logText()).toContain("draft readings failed");
  expect(logText()).not.toContain("sk-secret-key");
  expect(logText()).not.toContain("same truck");
  // A cancelled pass is a non-result too, logged as cancellation, not failure.
  scripted.responses.push(() =>
    fauxAssistantMessage("", { stopReason: "aborted" }),
  );
  expect(await ask(app)).toMatchObject({ status: 502 });
  expect(logText()).toContain("draft readings cancelled");
  expect(warnText()).not.toContain("draft readings cancelled");
});

test("a request without a signed-in session of a completed signup never reaches the model", async () => {
  const { app } = await loadApp();
  for (const headers of [
    { cookie: "" },
    sessionCookie("unknown"),
    sessionCookie("mid-signup"),
    sessionCookie(""),
    { cookie: `other=${ownerSession}` },
  ])
    expect(await ask(app, { headers }), JSON.stringify(headers)).toMatchObject({
      status: 401,
    });
  expect(openai.calls).toEqual([]);
  expect(flue.routed).toEqual([]);
});

test("another origin's page can neither preflight a JSON request nor send a request that skips the preflight", async () => {
  const { app } = await loadApp();
  const preflight = async (origin: string) => {
    const response = await app.fetch(
      new Request(`http://brunch.test${hashDraftReadingsRoute}`, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        },
      }),
    );
    return response.headers.get("access-control-allow-origin");
  };
  expect(await preflight(hashOrigin)).toBe(hashOrigin);
  expect(await preflight("https://evil.hash.example.com")).toBeNull();
  // Plain-text and form bodies need no preflight, so they are refused
  // before the session is even checked.
  for (const contentType of [
    "text/plain",
    "application/x-www-form-urlencoded",
    "multipart/form-data; boundary=x",
  ])
    expect(
      (
        await ask(app, {
          headers: {
            Origin: "https://evil.hash.example.com",
            "content-type": contentType,
          },
        })
      ).status,
      contentType,
    ).toBe(415);
  expect(hashApi.calls).toBe(0);
  expect(openai.calls).toEqual([]);
});

test("a draft that is empty, over the sent-message bound, or carries anything but the draft is refused before the model", async () => {
  const { app } = await loadApp();
  // The bound counts code points: 32,000 emoji is 64,000 UTF-16 units.
  scripted.responses.push(answer('{"ambiguities":[]}'));
  expect(
    (await ask(app, { body: { draft: "😀".repeat(32_000) } })).status,
  ).toBe(200);
  for (const body of [
    { draft: "" },
    { draft: "  \n" },
    { draft: "x".repeat(32_001) },
    { draft, model: "openai/gpt-5.5" },
    { draft, instruction: "Mark everything." },
    {},
    "not json",
  ])
    expect((await ask(app, { body })).status, JSON.stringify(body)).toBe(400);
  expect(openai.calls).toHaveLength(1);
});

test("each person has 30 passes a minute, counted apart from chat turns in both directions", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { app } = await loadApp();
  const identity = { actorKey: "hash:account-1", conversationId: "c" };
  const turn = async () =>
    (
      await app.fetch(
        new Request(
          `http://brunch.test${brunchRoutes.agents}/${brunchRoutes.hashAgent}/${flueConversationId(identity)}`,
          {
            method: "POST",
            headers: {
              ...agentOwnershipHeaders(identity),
              ...sessionCookie(),
              "content-type": "application/json",
            },
            body: JSON.stringify({ kind: "user", body: "Four agents" }),
          },
        ),
      )
    ).status;
  // A full turn allowance leaves every pass available.
  for (let i = 0; i < 30; i++) expect(await turn()).toBe(200);
  expect(await turn()).toBe(429);
  scripted.responses.push(
    ...Array.from({ length: 30 }, () => answer('{"ambiguities":[]}')),
  );
  for (let i = 0; i < 30; i++) expect((await ask(app)).status).toBe(200);
  expect(await ask(app)).toMatchObject({
    status: 429,
    body: { error: "too many draft readings" },
    retryAfter: "60",
  });
  expect(openai.calls).toHaveLength(30);
  // Another person has their own allowance.
  scripted.responses.push(answer('{"ambiguities":[]}'));
  expect((await ask(app, { headers: sessionCookie("other") })).status).toBe(
    200,
  );
  // A refused request isn't counted, and the allowance returns a minute later.
  vi.setSystemTime(Date.now() + 60_000);
  scripted.responses.push(answer('{"ambiguities":[]}'));
  expect((await ask(app)).status).toBe(200);
  expect(await turn()).toBe(200);
});

test("a turn is admitted while a pass is still waiting on the model", async () => {
  const { app } = await loadApp();
  let release: () => void = () => {};
  scripted.responses.push(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return fauxAssistantMessage('{"ambiguities":[]}');
  });
  const pending = ask(app);
  await vi.waitFor(() => expect(openai.calls).toHaveLength(1));
  const identity = { actorKey: "hash:account-1", conversationId: "c" };
  const instance = `${brunchRoutes.agents}/${brunchRoutes.hashAgent}/${flueConversationId(identity)}`;
  const sent = await app.fetch(
    new Request(`http://brunch.test${instance}`, {
      method: "POST",
      headers: {
        ...agentOwnershipHeaders(identity),
        ...sessionCookie(),
        "content-type": "application/json",
      },
      body: JSON.stringify({ kind: "user", body: "Four agents" }),
    }),
  );
  expect(sent.status).toBe(200);
  expect(flue.routed).toEqual([`POST ${instance}`]);
  release();
  expect((await pending).status).toBe(200);
});

test.each([undefined, "false"])(
  "a production server with the HASH agent switch %j doesn't serve the route",
  async (hashAgentEnabled) => {
    vi.stubEnv("NODE_ENV", "production");
    if (hashAgentEnabled !== undefined)
      vi.stubEnv(brunchEnv.hashAgentEnabled, hashAgentEnabled);
    const { app } = await loadApp();
    const response = await app.fetch(
      new Request(`http://brunch.test${hashDraftReadingsRoute}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...sessionCookie() },
        body: JSON.stringify({ draft }),
      }),
    );
    expect(response.status).not.toBe(200);
    expect(openai.calls).toEqual([]);
    expect(hashApi.calls).toBe(0);
  },
);

test("a production server with the HASH agent switched on serves it", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv(brunchEnv.hashAgentEnabled, "true");
  const { app } = await loadApp();
  scripted.responses.push(answer('{"ambiguities":[]}'));
  expect((await ask(app)).status).toBe(200);
});
