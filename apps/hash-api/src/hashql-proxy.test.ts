import { createServer } from "node:http";

import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  hashqlMountPath,
  hashqlRateLimitHeaders,
  setupHashqlProxy,
} from "./hashql-proxy";

import type { Logger } from "@local/hash-backend-utils/logger";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

const actorIdHeader = "X-Authenticated-User-Actor-Id";
const spoofedActor = "22222222-2222-4222-8222-222222222222";
const sessionToken = "stand-in-kratos-session-token";
const sessionCookie = "other=1; ory_kratos_session=stand-in-session-cookie";

/**
 * A HashQL request body carrying four constructs that `express.json()` + `JSON.stringify` corrupts:
 * - a 128-bit integer literal past `Number.MAX_SAFE_INTEGER` (`18446744073709551617`)
 * - an explicit floating-point literal (`1.0`, which `JSON.stringify` collapses to integer `1`)
 * - a `\u0041` escape sequence
 * - non-ascending integer-like object keys (`"10"` before `"2"`)
 */
const noncanonicalHashqlRequest = `{
  "inputs" : {
    "largeInt": { "#literal": 18446744073709551617 },
    "ratio": { "#literal": 1.0 },
    "label": { "#literal": "\\u0041lpha" }
  },
  "query": { "#struct": { "10": { "#literal": 1.0 }, "2": { "#literal": 3 } } }
}`;

const silentLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
} as unknown as Logger;

const receivedRequests: {
  actor: string | string[] | undefined;
  cfConnectingIp: string | string[] | undefined;
  cookie: string | undefined;
  jsonCompat: string | string[] | undefined;
  requestId: string | string[] | undefined;
  sessionToken: string | string[] | undefined;
  userAgent: string | string[] | undefined;
  xForwardedFor: string | string[] | undefined;
  body: string;
  method: string | undefined;
  path: string | undefined;
}[] = [];

const listen = (server: Server) =>
  new Promise<Server>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(server);
    });
  });

const close = (server: Server) =>
  new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });

const portOf = (server: Server) => (server.address() as AddressInfo).port;

const startApi = async ({
  parserAboveProxy = false,
  requestId,
}: { parserAboveProxy?: boolean; requestId?: string } = {}) => {
  const app = express();
  if (requestId !== undefined) {
    app.use((_req, res, next) => {
      res.set("x-hash-request-id", requestId);
      next();
    });
  }
  const jsonParser = express.json();
  if (parserAboveProxy) {
    app.use(jsonParser);
  }
  setupHashqlProxy(app, silentLogger);
  app.use(jsonParser);

  const server = await listen(createServer(app));

  return { server, url: `http://127.0.0.1:${portOf(server)}` };
};

let upstream: Server;

beforeAll(async () => {
  upstream = await listen(
    createServer((req, res) => {
      let body = "";
      req.on("data", (chunk: Buffer) => {
        body += chunk.toString();
      });
      req.on("end", () => {
        receivedRequests.push({
          actor: req.headers[actorIdHeader.toLowerCase()],
          cfConnectingIp: req.headers["cf-connecting-ip"],
          cookie: req.headers.cookie,
          jsonCompat: req.headers["json-compat"],
          requestId: req.headers["request-id"],
          sessionToken: req.headers["x-session-token"],
          userAgent: req.headers["user-agent"],
          xForwardedFor: req.headers["x-forwarded-for"],
          body,
          method: req.method,
          path: req.url,
        });

        res
          .writeHead(200, {
            "content-type": "application/json",
            "ratelimit-policy": "100;w=60",
            ratelimit: "limit=100, remaining=99, reset=60",
          })
          .end(
            JSON.stringify({
              value: { String: "ok" },
              advisories: [],
            }),
          );
      });
    }),
  );

  process.env.HASH_GRAPH_HTTP_HOST = "127.0.0.1";
  process.env.HASH_GRAPH_HTTP_PORT = String(portOf(upstream));
});

afterAll(async () => {
  await close(upstream);
});

const exposedHeaders = (response: globalThis.Response) =>
  (response.headers.get("access-control-expose-headers") ?? "")
    .split(",")
    .map((headerName) => headerName.trim());

describe("the caller's identity and protocol headers", () => {
  it("passes X-Session-Token and Json-Compat through untouched", async () => {
    const api = await startApi();
    receivedRequests.length = 0;

    const response = await fetch(`${api.url}${hashqlMountPath}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "Json-Compat": "false",
        "X-Session-Token": sessionToken,
      },
      body: JSON.stringify({ inputs: {}, query: { "#literal": "hello" } }),
    });

    expect(response.status).toBe(200);
    expect(receivedRequests).toHaveLength(1);
    expect(receivedRequests[0]?.sessionToken).toBe(sessionToken);
    expect(receivedRequests[0]?.jsonCompat).toBe("false");

    await close(api.server);
  });

  it("passes the session cookie through untouched, neighbours included", async () => {
    const api = await startApi();
    receivedRequests.length = 0;

    const response = await fetch(`${api.url}${hashqlMountPath}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: sessionCookie,
      },
      body: JSON.stringify({ inputs: {}, query: { "#literal": "hello" } }),
    });

    expect(response.status).toBe(200);
    expect(
      receivedRequests.map((receivedRequest) => receivedRequest.cookie),
    ).toEqual([sessionCookie]);

    await close(api.server);
  });

  it("states no actor header of its own", async () => {
    const api = await startApi();
    receivedRequests.length = 0;

    const response = await fetch(`${api.url}${hashqlMountPath}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inputs: {}, query: { "#literal": "hello" } }),
    });

    expect(response.status).toBe(200);
    expect(
      receivedRequests.map((receivedRequest) => receivedRequest.actor),
    ).toEqual([undefined]);

    await close(api.server);
  });

  it("passes a caller's actor header through without service delegation", async () => {
    const api = await startApi();
    receivedRequests.length = 0;

    const response = await fetch(`${api.url}${hashqlMountPath}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [actorIdHeader]: spoofedActor,
      },
      body: JSON.stringify({ inputs: {}, query: { "#literal": "hello" } }),
    });

    expect(response.status).toBe(200);
    expect(
      receivedRequests.map((receivedRequest) => receivedRequest.actor),
    ).toEqual([spoofedActor]);

    await close(api.server);
  });

  it("forwards client headers and overwrites Request-Id with x-hash-request-id", async () => {
    const api = await startApi({ requestId: "api-request-1" });
    receivedRequests.length = 0;

    const response = await fetch(`${api.url}${hashqlMountPath}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.9",
        "request-id": "spoofed-request-id",
        "user-agent": "test-browser",
        "x-forwarded-for": "198.51.100.7",
      },
      body: JSON.stringify({ inputs: {}, query: { "#literal": "hello" } }),
    });

    expect(response.status).toBe(200);
    expect(receivedRequests).toHaveLength(1);
    expect(receivedRequests[0]?.cfConnectingIp).toBe("203.0.113.9");
    expect(receivedRequests[0]?.userAgent).toBe("test-browser");
    expect(receivedRequests[0]?.xForwardedFor).toBe("198.51.100.7,127.0.0.1");
    expect(receivedRequests[0]?.requestId).toBe("api-request-1");

    await close(api.server);
  });

  it("strips a caller-supplied Request-Id when x-hash-request-id is absent", async () => {
    const api = await startApi();
    receivedRequests.length = 0;

    const response = await fetch(`${api.url}${hashqlMountPath}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "request-id": "spoofed-request-id",
      },
      body: JSON.stringify({ inputs: {}, query: { "#literal": "hello" } }),
    });

    expect(response.status).toBe(200);
    expect(receivedRequests).toHaveLength(1);
    expect(receivedRequests[0]?.requestId).toBeUndefined();

    await close(api.server);
  });
});

describe("raw HashQL J-Expr request bodies", () => {
  it("arrives byte for byte, preserving 128-bit integers and 1.0 floats", async () => {
    const api = await startApi();
    receivedRequests.length = 0;

    const response = await fetch(`${api.url}${hashqlMountPath}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: noncanonicalHashqlRequest,
    });

    expect(response.status).toBe(200);
    expect(receivedRequests).toHaveLength(1);
    expect(receivedRequests[0]?.body).toBe(noncanonicalHashqlRequest);

    await close(api.server);
  });

  it("loses 128-bit integer precision and float spelling when a parser runs above the proxy", async () => {
    const api = await startApi({ parserAboveProxy: true });
    receivedRequests.length = 0;

    const response = await fetch(`${api.url}${hashqlMountPath}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: noncanonicalHashqlRequest,
    });

    expect(response.status).toBe(200);
    expect(receivedRequests).toHaveLength(1);
    expect(receivedRequests[0]?.body).not.toBe(noncanonicalHashqlRequest);

    await close(api.server);
  });
});

describe("CORS rate-limit exposure, mount boundaries, and upstream failure", () => {
  it("exposes rate-limit headers to cross-origin browser scripts", async () => {
    const api = await startApi();
    receivedRequests.length = 0;

    const response = await fetch(`${api.url}${hashqlMountPath}`, {
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(exposedHeaders(response)).toEqual(
      expect.arrayContaining([...hashqlRateLimitHeaders]),
    );

    await close(api.server);
  });

  it("forwards the exact /_api/hashql path and preserves query parameters without adding a trailing slash", async () => {
    const api = await startApi();
    receivedRequests.length = 0;

    const exactResponse = await fetch(`${api.url}${hashqlMountPath}`, {
      method: "POST",
    });
    const queryResponse = await fetch(`${api.url}${hashqlMountPath}?trace=1`, {
      method: "POST",
    });

    expect(exactResponse.status).toBe(200);
    expect(queryResponse.status).toBe(200);
    expect(
      receivedRequests.map((receivedRequest) => receivedRequest.path),
    ).toEqual(["/_api/hashql", "/_api/hashql?trace=1"]);

    await close(api.server);
  });

  it("stops at neighboring path boundaries and rejects subpaths under /_api/hashql/*", async () => {
    const api = await startApi();
    receivedRequests.length = 0;

    const neighborResponse = await fetch(`${api.url}/_api/hashql-two`, {
      method: "POST",
    });
    const subpathResponse = await fetch(`${api.url}/_api/hashql/other`, {
      method: "POST",
    });

    expect(neighborResponse.status).toBe(404);
    expect(subpathResponse.status).toBe(404);
    expect(receivedRequests).toHaveLength(0);

    await close(api.server);
  });

  it("answers an unreachable Graph HTTP server with RFC 9457 502 problem details", async () => {
    const closedServer = await listen(createServer());
    const closedPort = portOf(closedServer);
    await close(closedServer);

    const savedPort = process.env.HASH_GRAPH_HTTP_PORT;
    process.env.HASH_GRAPH_HTTP_PORT = String(closedPort);
    try {
      const api = await startApi();
      const response = await fetch(`${api.url}${hashqlMountPath}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ inputs: {}, query: { "#literal": "hello" } }),
      });

      expect(response.status).toBe(502);
      expect(response.headers.get("content-type")).toContain(
        "application/problem+json",
      );
      expect(await response.json()).toEqual({
        type: "about:blank",
        title: "Graph HashQL server unreachable",
        status: 502,
      });

      await close(api.server);
    } finally {
      process.env.HASH_GRAPH_HTTP_PORT = savedPort;
    }
  });
});
