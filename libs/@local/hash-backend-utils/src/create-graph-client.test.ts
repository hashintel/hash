import { once } from "node:events";
import { createServer, request as httpRequest } from "node:http";

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  createGraphClient,
  forwardClientToGraph,
} from "./create-graph-client.js";
import { Logger } from "./logger.js";

import type { GraphApi } from "@local/hash-graph-client";
import type { IncomingHttpHeaders, IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";

const listen = async (server: Server) => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
};

describe("createGraphClient", () => {
  let graphRequests: IncomingHttpHeaders[] = [];
  const graph = createServer((request, response) => {
    graphRequests.push(request.headers);
    response.writeHead(204).end();
  });

  let graphApi: GraphApi;

  /** Serves each request by calling the Graph, as the Node API does. */
  const api = createServer((request, response) => {
    void forwardClientToGraph(request, "request-1", () =>
      graphApi.seedSystemPolicies(),
    )
      .then(() => response.writeHead(204).end())
      .catch(() => response.writeHead(500).end());
  });
  let apiPort: number;

  beforeAll(async () => {
    vi.stubEnv("HASH_GRAPH_SERVICE_SECRET", "test-secret");
    graphApi = createGraphClient(
      new Logger({ environment: "test", serviceName: "test" }),
      { host: "127.0.0.1", port: await listen(graph) },
    );
    apiPort = await listen(api);
  });

  afterAll(() => {
    graph.close();
    api.close();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    graphRequests = [];
  });

  /** Sends exactly `headers`, unlike `fetch`, which adds a `User-Agent` of its own. */
  const callApi = async (headers: Record<string, string>) => {
    const request = httpRequest({ host: "127.0.0.1", port: apiPort, headers });
    request.end();
    const [response] = (await once(request, "response")) as [IncomingMessage];
    response.resume();
    expect(response.statusCode).toBe(204);
    expect(graphRequests).toHaveLength(1);
    return graphRequests[0] ?? {};
  };

  it("forwards the client headers of the request it serves", async () => {
    const headers = await callApi({
      "cf-connecting-ip": "203.0.113.9",
      "user-agent": "test-browser",
      "x-forwarded-for": "198.51.100.7",
    });

    expect(headers["cf-connecting-ip"]).toBe("203.0.113.9");
    expect(headers["user-agent"]).toBe("test-browser");
    expect(headers["x-forwarded-for"]).toBe("198.51.100.7, 127.0.0.1");
    expect(headers["request-id"]).toBe("request-1");
    expect(headers.authorization).toBe("HASH-Service test-secret");
  });

  it("forwards a request without client headers", async () => {
    const headers = await callApi({});

    expect(headers["x-forwarded-for"]).toBe("127.0.0.1");
    expect(headers["user-agent"]).toBe("");
    expect(headers["cf-connecting-ip"]).toBeUndefined();
  });

  it("forwards nothing outside of a request", async () => {
    await graphApi.seedSystemPolicies();

    expect(graphRequests).toHaveLength(1);
    expect(graphRequests[0]?.["x-forwarded-for"]).toBeUndefined();
    expect(graphRequests[0]?.["cf-connecting-ip"]).toBeUndefined();
    expect(graphRequests[0]?.["request-id"]).toBeUndefined();
  });
});
