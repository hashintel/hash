import { createServer } from "node:http";

import { expect, test, vi } from "vitest";

import {
  parseZerothHello,
  type ZerothHello,
  type ZerothResponse,
} from "../protocol";
import {
  createBridgeServer,
  respondToBridgeRequest,
  type BridgeServerConfig,
} from "./bridge-server";

import type { AddressInfo } from "node:net";

const hello: ZerothHello = {
  service: "petrinaut-zeroth",
  version: "0.1.0",
  protocol: 1,
  capabilities: [],
};

const compiled: ZerothResponse = {
  ok: true,
  kind: "compile",
  file: { name: "net.py", text: "net = None\n", issues: [] },
};

const config: BridgeServerConfig = {
  port: 4930,
  allowedOrigins: ["https://demo.petrinaut.org"],
  hello,
  answer: () => compiled,
};

/** A compile request as the bridge window posts it. */
const post = (request: Partial<Parameters<typeof respondToBridgeRequest>[0]>) =>
  respondToBridgeRequest(
    {
      method: "POST",
      url: "/v1/compile",
      host: "127.0.0.1:4930",
      origin: "http://127.0.0.1:4930",
      contentType: "application/json",
      body: JSON.stringify({ kind: "compile", net: { places: [] } }),
      ...request,
    },
    config,
  );

const get = (url: string, host: string | undefined = "127.0.0.1:4930") =>
  respondToBridgeRequest({ method: "GET", url, host }, config);

test("the hello route answers with the hello", () => {
  const response = get("/v1/hello");

  expect(response.status).toBe(200);
  expect(parseZerothHello(JSON.parse(response.body))).toEqual(hello);
});

test("the bridge page is served to an allowed page origin, and posts to it alone", () => {
  const response = get("/bridge?origin=https%3A%2F%2Fdemo.petrinaut.org");

  expect(response.status).toBe(200);
  expect(response.contentType).toBe("text/html; charset=utf-8");
  expect(response.body).toContain('"pageOrigin":"https://demo.petrinaut.org"');
});

test.each([
  ["another page origin", "/bridge?origin=https%3A%2F%2Fexample.org"],
  ["no page origin", "/bridge"],
])("the bridge page is refused to %s", (_name, url) => {
  const response = get(url);

  expect(response.status).toBe(403);
  expect(response.body).toContain("--allow-origin");
});

test.each([["evil.example:4930"], ["127.0.0.1:5000"], [undefined]])(
  "a request for host %s is refused",
  (host) => {
    expect(
      respondToBridgeRequest({ method: "GET", url: "/v1/hello", host }, config)
        .status,
    ).toBe(403);
  },
);

test("localhost names the same server", () => {
  expect(get("/v1/hello", "localhost:4930").status).toBe(200);
});

test("other methods and other paths are refused", () => {
  expect(
    respondToBridgeRequest(
      { method: "POST", url: "/v1/hello", host: "127.0.0.1:4930" },
      config,
    ).status,
  ).toBe(405);
  expect(get("/v1/run").status).toBe(404);
});

test("a request the bridge window posts is handed to the CLI, and its answer returned", () => {
  const answer = vi.fn(() => compiled);
  const response = respondToBridgeRequest(
    {
      method: "POST",
      url: "/v1/compile",
      host: "127.0.0.1:4930",
      origin: "http://127.0.0.1:4930",
      contentType: "application/json",
      body: JSON.stringify({ kind: "compile", net: { places: [] }, more: 1 }),
    },
    { ...config, answer },
  );

  expect(answer).toHaveBeenCalledExactlyOnceWith({
    kind: "compile",
    net: { places: [] },
  });
  expect(response.status).toBe(200);
  expect(JSON.parse(response.body)).toEqual(compiled);
});

test.each([
  ["a page of another origin", { origin: "https://example.org" }, 403],
  ["a body that is not declared JSON", { contentType: "text/plain" }, 415],
  ["a body past the size limit", { body: null }, 413],
  ["a body that is not JSON", { body: "{" }, 400],
  ["a body that is no request", { body: '{"kind":"run"}' }, 400],
])("a post from %s is refused with a message", (_name, request, status) => {
  const response = post(request);

  expect(response.status).toBe(status);
  expect(JSON.parse(response.body)).toMatchObject({ ok: false });
});

test("the compile route takes a post only", () => {
  expect(get("/v1/compile").status).toBe(405);
});

/** A port nothing listens on: taken from a server that is closed again. */
const freePort = async (): Promise<number> => {
  const probe = createServer();
  await new Promise<void>((resolve) => {
    probe.listen(0, "127.0.0.1", resolve);
  });
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => {
    probe.close(resolve);
  });
  return port;
};

test("the server answers over HTTP, without a CORS header", async () => {
  const port = await freePort();
  const server = createBridgeServer({ ...config, port });
  await new Promise<void>((resolve) => {
    server.listen(port, "127.0.0.1", resolve);
  });

  const response = await fetch(`http://127.0.0.1:${port}/v1/hello`);

  expect(response.status).toBe(200);
  expect(parseZerothHello(await response.json())).toEqual(hello);
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
  expect(response.headers.get("cache-control")).toBe("no-store");

  const posted = await fetch(`http://127.0.0.1:${port}/v1/compile`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "compile", net: {} }),
  });

  expect(posted.status).toBe(200);
  expect(await posted.json()).toEqual(compiled);
  expect(posted.headers.get("access-control-allow-origin")).toBeNull();

  server.close();
});
