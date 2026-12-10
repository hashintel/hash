import { once } from "node:events";
import { createServer } from "node:http";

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
import type { IncomingHttpHeaders, Server } from "node:http";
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

  const callApi = async (headers: Record<string, string>) => {
    const response = await fetch(`http://127.0.0.1:${apiPort}`, { headers });
    expect(response.status).toBe(204);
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

  it("starts `X-Forwarded-For` with the connection address", async () => {
    const headers = await callApi({});

    expect(headers["x-forwarded-for"]).toBe("127.0.0.1");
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
