import { afterEach, expect, test, vi } from "vitest";

import {
  createAssistantRequestGuard,
  logAssistantFailure,
} from "./assistant-request-guard";

const environment = { OPENAI_API_KEY: "test-key" };

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://petrinaut.test/api/edit", {
    method: "POST",
    headers,
    body,
  });

const statusOf = (result: unknown) =>
  result instanceof Response ? result.status : null;

afterEach(() => {
  vi.restoreAllMocks();
});

test("a request that may go on comes back as the key and its parsed body", async () => {
  const guard = createAssistantRequestGuard();

  await expect(guard(post('{"a":1}'), environment)).resolves.toEqual({
    apiKey: "test-key",
    body: { a: 1 },
  });
});

test("a request it turns down gets the response to send", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const guard = createAssistantRequestGuard();
  const get = new Request("https://petrinaut.test/api/edit");

  expect(statusOf(await guard(get, environment))).toBe(405);
  expect(statusOf(await guard(post("{}"), {}))).toBe(500);
  expect(statusOf(await guard(post("not json"), environment))).toBe(400);
  expect(
    statusOf(
      await guard(post("{}"), { ...environment, VERCEL_ENV: "production" }),
    ),
  ).toBe(400);
});

test("a client gets twenty requests a minute from each guard", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const guard = createAssistantRequestGuard();
  const from = (clientIp: string) =>
    guard(post("{}", { "x-forwarded-for": clientIp }), environment);

  for (let i = 0; i < 20; i++) {
    expect(statusOf(await from("203.0.113.7"))).toBeNull();
  }
  expect(statusOf(await from("203.0.113.7"))).toBe(429);
  expect(statusOf(await from("203.0.113.8"))).toBeNull();
  expect(
    statusOf(
      await createAssistantRequestGuard()(
        post("{}", { "x-forwarded-for": "203.0.113.7" }),
        environment,
      ),
    ),
  ).toBeNull();
});

test("a failure is logged as one line, whatever came with the request", () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  logAssistantFailure("Rejected unsupported method", {
    method: "GET\nforged line",
    error: new SyntaxError("Unexpected token\nforged line"),
  });
  expect(logged).toHaveBeenCalledExactlyOnceWith(
    "[Petrinaut AI] %s %s",
    "Rejected unsupported method",
    '{"method":"GET\\nforged line","error":{"name":"SyntaxError","message":"Unexpected token\\nforged line"}}',
  );
});
