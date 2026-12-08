import { Hono } from "hono";
import { describe, expect, test } from "vitest";

import {
  agentOwnershipHeaders,
  brunchHeaders,
  brunchRoutes,
} from "@hashintel/brunch-agent";

import { flueConversationId } from "../../shared/conversation/identity.ts";
import { createAgentCors } from "./cors.ts";
import { agentOwnershipGuard } from "./ownership.ts";

const allowedOrigin = "https://app.example.com";
const rejectedOrigin = "https://attacker.example";
const mount = `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}`;
const identity = {
  actorKey: "owner-cors",
  conversationId: "conversation-cors",
};
const instanceId = flueConversationId(identity);
const conversationUrl = `http://brunch.test${mount}/${instanceId}`;

const wildcardOrigin = "https://*.stage.example.com";

const buildCorsTestApp = (
  allowedOrigins: readonly string[] = [allowedOrigin],
) => {
  const app = new Hono();
  app.use("/agents/*", createAgentCors(allowedOrigins));
  app.use(`${mount}/*`, agentOwnershipGuard(`${mount}/`, "test-agent"));
  app.all(`${mount}/*`, (context) => context.text("admitted"));
  app.get(brunchRoutes.health, (context) => context.text("healthy"));
  app.get("/", (context) => context.text("root"));
  app.get("/assets/*", (context) => context.text("asset"));
  return app;
};

test("answers an allowed preflight before ownership", async () => {
  const response = await buildCorsTestApp().fetch(
    new Request(conversationUrl, {
      method: "OPTIONS",
      headers: {
        Origin: allowedOrigin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": [
          "content-type",
          brunchHeaders.actor,
          brunchHeaders.legacyPrincipal,
          brunchHeaders.conversation,
        ].join(","),
      },
    }),
  );

  expect(response.status).toBe(204);
  expect(response.headers.get("access-control-allow-origin")).toBe(
    allowedOrigin,
  );
  expect(response.headers.get("access-control-allow-methods")).toBe(
    "GET,POST,OPTIONS",
  );
  expect(response.headers.get("access-control-allow-headers")).toBe(
    `Content-Type,x-brunch-actor,x-brunch-principal,${brunchHeaders.conversation}`,
  );
  expect(response.headers.get("access-control-max-age")).toBe("600");
  expect(response.headers.get("access-control-allow-credentials")).toBeNull();
  expect(response.headers.get("vary")).toContain("Origin");
  expect(response.headers.get("vary")).toContain(
    "Access-Control-Request-Headers",
  );
});

test.each(["GET", "POST"])(
  "grants an allowed origin access to an owned %s agent response",
  async (method) => {
    const response = await buildCorsTestApp().fetch(
      new Request(conversationUrl, {
        method,
        headers: {
          Origin: allowedOrigin,
          ...agentOwnershipHeaders(identity),
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(
      allowedOrigin,
    );
    expect(response.headers.get("access-control-expose-headers")).toBe(
      [
        "location",
        "stream-next-offset",
        "stream-cursor",
        "stream-up-to-date",
        "stream-closed",
        "stream-sse-data-encoding",
        "flue-error-ref",
      ].join(","),
    );
  },
);

test.each([
  ["bare", {}],
  ["missing-origin", { "Access-Control-Request-Method": "POST" }],
  ["blank-origin", { Origin: "  ", "Access-Control-Request-Method": "POST" }],
  ["missing-request-method", { Origin: allowedOrigin }],
  [
    "blank-request-method",
    { Origin: allowedOrigin, "Access-Control-Request-Method": "  " },
  ],
] satisfies [string, Record<string, string>][])(
  "does not let a %s OPTIONS request bypass ownership",
  async (_kind, headers) => {
    const response = await buildCorsTestApp().fetch(
      new Request(conversationUrl, {
        method: "OPTIONS",
        headers,
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  },
);

test("gives a syntactically valid rejected-origin preflight no CORS grant", async () => {
  const response = await buildCorsTestApp().fetch(
    new Request(conversationUrl, {
      method: "OPTIONS",
      headers: {
        Origin: rejectedOrigin,
        "Access-Control-Request-Method": "POST",
      },
    }),
  );

  expect(response.status).toBe(204);
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
});

test.each(["GET", "POST"])(
  "gives a rejected origin no CORS grant for an owned %s",
  async (method) => {
    const response = await buildCorsTestApp().fetch(
      new Request(conversationUrl, {
        method,
        headers: {
          Origin: rejectedOrigin,
          ...agentOwnershipHeaders(identity),
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  },
);

test.each(["/", brunchRoutes.health, "/assets/app.js"])(
  "does not add CORS headers to unrelated route %s",
  async (path) => {
    const response = await buildCorsTestApp().fetch(
      new Request(`http://brunch.test${path}`, {
        headers: { Origin: allowedOrigin },
      }),
    );

    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  },
);

test.each([
  "https://petrinaut-git-main.stage.example.com",
  "https://x.stage.example.com",
])(
  "grants a wildcard-matched preview origin %s a preflight",
  async (origin) => {
    const response = await buildCorsTestApp([wildcardOrigin]).fetch(
      new Request(conversationUrl, {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "GET" },
      }),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
  },
);

test.each([
  "https://stage.example.com",
  "https://a.b.stage.example.com",
  "https://evil-stage.example.com",
  "https://stage.example.com.attacker.example",
  "http://preview.stage.example.com",
  "https://preview.stage.example.com:8443",
])("gives %s no CORS grant under a one-label wildcard", async (origin) => {
  const response = await buildCorsTestApp([wildcardOrigin]).fetch(
    new Request(conversationUrl, {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "GET" },
    }),
  );

  expect(response.status).toBe(204);
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
});

describe("the HASH route's origins", () => {
  test("may send the session cookie, and never the actor header's former name", async () => {
    const app = new Hono();
    app.use(
      "/agents/*",
      createAgentCors([allowedOrigin], { sessionCredentials: true }),
    );
    app.all("/agents/*", (context) => context.text("admitted"));

    const preflight = await app.fetch(
      new Request(conversationUrl, {
        method: "OPTIONS",
        headers: {
          Origin: allowedOrigin,
          "Access-Control-Request-Method": "POST",
        },
      }),
    );
    expect(preflight.headers.get("access-control-allow-origin")).toBe(
      allowedOrigin,
    );
    expect(preflight.headers.get("access-control-allow-credentials")).toBe(
      "true",
    );
    expect(preflight.headers.get("access-control-allow-headers")).toBe(
      `Content-Type,x-brunch-actor,${brunchHeaders.conversation}`,
    );

    const refused = await app.fetch(
      new Request(conversationUrl, {
        method: "OPTIONS",
        headers: {
          Origin: rejectedOrigin,
          "Access-Control-Request-Method": "POST",
        },
      }),
    );
    expect(refused.headers.get("access-control-allow-origin")).toBeNull();
  });
});
