import { readFileSync } from "node:fs";
import { createServer } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ClayRequestError, createClayClient } from "./client.js";

import type { AddressInfo } from "node:net";

const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(
      new URL(`../../../tests/fixtures/clay/${name}`, import.meta.url),
      "utf8",
    ),
  );

const reply = (
  status: number,
  body: unknown,
  headers?: Record<string, string>,
) => new Response(JSON.stringify(body), { status, headers });

const droppedBodyReply = (status: number, headers?: Record<string, string>) =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new Error("socket closed"));
      },
    }),
    { status, headers },
  );

/** A `fetch` that answers requests with `replies` in order, recording each request. */
const createFetchStub = (replies: (Response | Error)[]) => {
  const requests: {
    url: string;
    method: string | undefined;
    headers: Headers;
    body: unknown;
  }[] = [];

  const fetchStub: typeof fetch = (input, init) => {
    requests.push({
      url:
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      method: init?.method,
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const next = replies.shift();
    if (next === undefined) {
      return Promise.reject(new Error("The stub has no reply left"));
    }
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };

  return { fetch: fetchStub, requests };
};

const routineId = "function:t_0tl34l4vNGV6s6b3bUB";
const items = [{ id: "hash-ai", inputs: { "Company Identifier": "hash.ai" } }];

const expectClayError = async (
  promise: Promise<unknown>,
  expected: { outcome: string; status?: number; message?: RegExp },
) => {
  const error = await promise.then(
    () => {
      throw new Error("Expected the request to fail");
    },
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ClayRequestError);
  const clayError = error as ClayRequestError;
  expect(clayError.outcome).toBe(expected.outcome);
  expect(clayError.status).toBe(expected.status);
  if (expected.message) {
    expect(clayError.message).toMatch(expected.message);
  }
};

afterEach(() => {
  vi.useRealTimers();
});

describe("submitRoutineRun", () => {
  it("starts a run of the routine and returns its run ID", async () => {
    const stub = createFetchStub([
      reply(202, fixture("submit-routine-run.json")),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    await expect(client.submitRoutineRun(routineId, items)).resolves.toEqual({
      runId: "run_0tpgudwGqv5Tv5gu5FB",
    });

    expect(stub.requests).toHaveLength(1);
    const [request] = stub.requests;
    expect(request?.url).toBe(
      "https://api.clay.com/public/v0/routines/function:t_0tl34l4vNGV6s6b3bUB/run",
    );
    expect(request?.method).toBe("POST");
    expect(request?.headers.get("clay-api-key")).toBe("test-key");
    expect(request?.body).toEqual({ items });
  });

  it("resends a rate-limited submission once Retry-After has passed", async () => {
    vi.useFakeTimers();
    const stub = createFetchStub([
      reply(429, { message: "Too many requests." }, { "retry-after": "2" }),
      reply(202, fixture("submit-routine-run.json")),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    const submission = client.submitRoutineRun(routineId, items);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(stub.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(submission).resolves.toEqual({
      runId: "run_0tpgudwGqv5Tv5gu5FB",
    });
    expect(stub.requests).toHaveLength(2);
    expect(stub.requests[1]?.body).toEqual({ items });
  });

  it("gives up as unavailable when Clay keeps rate limiting", async () => {
    const stub = createFetchStub(
      Array.from({ length: 3 }, () =>
        reply(429, { message: "Too many requests." }, { "retry-after": "0" }),
      ),
    );
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    await expectClayError(client.submitRoutineRun(routineId, items), {
      outcome: "unavailable",
      status: 429,
    });
    expect(stub.requests).toHaveLength(3);
  });

  it("leaves a long Retry-After to the caller", async () => {
    const stub = createFetchStub([
      reply(429, { message: "Too many requests." }, { "retry-after": "120" }),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    await expectClayError(client.submitRoutineRun(routineId, items), {
      outcome: "unavailable",
      status: 429,
    });
    expect(stub.requests).toHaveLength(1);
  });

  it("uses the HTTP status and Retry-After when a rate-limited submission body cannot be read", async () => {
    const stub = createFetchStub([
      droppedBodyReply(429, { "retry-after": "120" }),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    await expectClayError(client.submitRoutineRun(routineId, items), {
      outcome: "unavailable",
      status: 429,
    });
    expect(stub.requests).toHaveLength(1);
  });

  it.each([
    { name: "a server error", response: () => reply(502, {}), status: 502 },
    { name: "a request timeout", response: () => reply(408, {}), status: 408 },
    {
      name: "a dropped connection",
      response: () => new TypeError("fetch failed"),
      status: undefined,
    },
    {
      name: "an unreadable 202 body",
      response: () => droppedBodyReply(202),
      status: 202,
    },
    {
      name: "a reply without a run ID",
      response: () => reply(202, { status: "in_progress" }),
      status: 202,
    },
  ])(
    "does not resend a submission that may have started a run after $name",
    async ({ response, status }) => {
      const stub = createFetchStub([response(), reply(202, {})]);
      const client = createClayClient({
        apiKey: "test-key",
        fetch: stub.fetch,
      });

      await expectClayError(client.submitRoutineRun(routineId, items), {
        outcome: "unknown",
        status,
      });
      expect(stub.requests).toHaveLength(1);
    },
  );

  it("reports a submission that never reached Clay as unavailable", async () => {
    const stub = createFetchStub([
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("connect ECONNREFUSED"), {
          code: "ECONNREFUSED",
        }),
      }),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    await expectClayError(client.submitRoutineRun(routineId, items), {
      outcome: "unavailable",
    });
    expect(stub.requests).toHaveLength(1);
  });

  it("reports a refused submission as rejected with Clay's message", async () => {
    const stub = createFetchStub([reply(401, { message: "Unauthorized." })]);
    const client = createClayClient({ apiKey: "wrong-key", fetch: stub.fetch });

    await expectClayError(client.submitRoutineRun(routineId, items), {
      outcome: "rejected",
      status: 401,
      message: /Unauthorized\./,
    });
    expect(stub.requests).toHaveLength(1);
  });

  it.each([
    "function:t_1/../../other",
    "../outside?injected=1#",
    "function:t_1?x=1",
    "function:t_1#",
    "function:t_1%2F..",
    "t_0tl34l4vNGV6s6b3bUB",
    "",
  ])(
    "rejects the routine ID %j without contacting Clay",
    async (badRoutineId) => {
      const stub = createFetchStub([]);
      const client = createClayClient({
        apiKey: "test-key",
        fetch: stub.fetch,
      });

      await expectClayError(client.submitRoutineRun(badRoutineId, items), {
        outcome: "rejected",
        message: /Not a Clay routine ID/,
      });
      expect(stub.requests).toHaveLength(0);
    },
  );

  it("refuses redirects without forwarding the API key to another origin", async () => {
    let otherOriginRequests = 0;
    const otherOrigin = createServer((_request, response) => {
      otherOriginRequests += 1;
      response.writeHead(202, { "content-type": "application/json" });
      response.end(
        JSON.stringify({ routine_run_id: "run_other", status: "in_progress" }),
      );
    });
    let clayRequests = 0;
    const clayServer = createServer((_request, response) => {
      clayRequests += 1;
      const { port } = otherOrigin.address() as AddressInfo;
      response.writeHead(302, { location: `http://127.0.0.1:${port}/steal` });
      response.end();
    });

    await Promise.all([
      new Promise<void>((resolve) => {
        otherOrigin.listen(0, "127.0.0.1", resolve);
      }),
      new Promise<void>((resolve) => {
        clayServer.listen(0, "127.0.0.1", resolve);
      }),
    ]);

    try {
      const { port: clayPort } = clayServer.address() as AddressInfo;
      const localFetch: typeof fetch = (input, init) => {
        const rawUrl =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const target = new URL(rawUrl);
        target.protocol = "http:";
        target.hostname = "127.0.0.1";
        target.port = String(clayPort);
        return fetch(target, init);
      };
      const client = createClayClient({
        apiKey: "test-key",
        fetch: localFetch,
      });

      await expectClayError(client.submitRoutineRun(routineId, items), {
        outcome: "unknown",
      });
      expect(clayRequests).toBe(1);
      expect(otherOriginRequests).toBe(0);
    } finally {
      clayServer.closeAllConnections();
      clayServer.close();
      otherOrigin.closeAllConnections();
      otherOrigin.close();
    }
  });
});

describe("getRoutineRunResults", () => {
  const runId = "run_0tpgudwGqv5Tv5gu5FB";

  it.each([
    { name: "no items", data: undefined },
    { name: "an empty list", data: [] },
    {
      name: "the items finished so far",
      data: [{ id: "hash-ai", status: "complete", result: {} }],
    },
  ])("reports progress of a running run with $name", async ({ data }) => {
    const stub = createFetchStub([
      reply(202, {
        routine_run_id: runId,
        status: "in_progress",
        total: 2,
        finished: 1,
        ...(data ? { data } : {}),
      }),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    await expect(client.getRoutineRunResults(runId)).resolves.toEqual({
      status: "in_progress",
      total: 2,
      finished: 1,
    });
    expect(stub.requests[0]?.url).toBe(
      `https://api.clay.com/public/v0/routines/run/${runId}/results?limit=100`,
    );
    expect(stub.requests[0]?.headers.get("clay-api-key")).toBe("test-key");
  });

  it("returns a complete run's items by item ID, including empty results", async () => {
    const stub = createFetchStub([
      reply(200, fixture("run-results-complete.json")),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    const results = await client.getRoutineRunResults(runId);

    expect(results.status).toBe("complete");
    if (results.status !== "complete") {
      return;
    }
    expect(results.total).toBe(2);
    expect(results.finished).toBe(2);
    expect([...results.items.keys()].sort()).toEqual(["hash-ai", "no-match"]);
    expect(results.items.get("no-match")).toEqual({
      status: "complete",
      result: {},
    });
    expect(results.items.get("hash-ai")).toMatchObject({
      status: "complete",
      result: { "Enrich Company": { name: "HASH", domain: "hash.ai" } },
    });
  });

  it("follows the cursor until Clay omits it", async () => {
    const page = (data: unknown[], cursor?: string) =>
      reply(200, {
        routine_run_id: runId,
        status: "complete",
        total: 3,
        finished: 3,
        data,
        ...(cursor ? { cursor } : {}),
      });
    const stub = createFetchStub([
      page([{ id: "c", status: "complete", result: { page: 1 } }], "first+/="),
      page([], "second"),
      page([
        { id: "b", status: "complete", result: { page: 3 } },
        { id: "a", status: "complete", result: { page: 3 } },
      ]),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    const results = await client.getRoutineRunResults(runId);

    expect(results).toEqual({
      status: "complete",
      total: 3,
      finished: 3,
      items: new Map([
        ["c", { status: "complete", result: { page: 1 } }],
        ["b", { status: "complete", result: { page: 3 } }],
        ["a", { status: "complete", result: { page: 3 } }],
      ]),
    });
    const queries = stub.requests.map(({ url }) => new URL(url).searchParams);
    expect(queries.map((query) => query.get("cursor"))).toEqual([
      null,
      "first+/=",
      "second",
    ]);
    expect(queries.every((query) => query.get("limit") === "100")).toBe(true);
  });

  it("reports a complete item without an object result as failed, keeping an empty result as complete", async () => {
    const stub = createFetchStub([
      reply(200, {
        routine_run_id: runId,
        status: "complete",
        total: 5,
        finished: 5,
        data: [
          { id: "empty", status: "complete", result: {} },
          { id: "missing", status: "complete" },
          { id: "null", status: "complete", result: null },
          { id: "list", status: "complete", result: [] },
          { id: "text", status: "complete", result: "done" },
        ],
      }),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    const results = await client.getRoutineRunResults(runId);

    expect(results.status === "complete" && results.items).toEqual(
      new Map([
        ["empty", { status: "complete", result: {} }],
        [
          "missing",
          {
            status: "failed",
            errorMessage: expect.stringContaining("no result") as string,
          },
        ],
        [
          "null",
          {
            status: "failed",
            errorMessage: expect.stringContaining("(null)") as string,
          },
        ],
        [
          "list",
          {
            status: "failed",
            errorMessage: expect.stringContaining("(an array)") as string,
          },
        ],
        [
          "text",
          {
            status: "failed",
            errorMessage: expect.stringContaining("(a string)") as string,
          },
        ],
      ]),
    );
  });

  it("returns failed items with Clay's error message", async () => {
    const stub = createFetchStub([
      reply(200, {
        routine_run_id: runId,
        status: "complete",
        total: 2,
        finished: 2,
        data: [
          {
            id: "with-message",
            status: "failed",
            error: { message: "Provider request failed" },
          },
          { id: "without-message", status: "failed" },
        ],
      }),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    const results = await client.getRoutineRunResults(runId);

    expect(results.status === "complete" && results.items).toEqual(
      new Map([
        [
          "with-message",
          { status: "failed", errorMessage: "Provider request failed" },
        ],
        [
          "without-message",
          {
            status: "failed",
            errorMessage: expect.stringContaining("failed") as string,
          },
        ],
      ]),
    );
  });

  it("retries a request for results that Clay couldn't answer", async () => {
    vi.useFakeTimers();
    const stub = createFetchStub([
      droppedBodyReply(200),
      reply(503, { message: "Service unavailable" }),
      reply(200, fixture("run-results-complete.json")),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    const results = client.getRoutineRunResults(runId);
    await vi.runAllTimersAsync();

    await expect(results).resolves.toMatchObject({ status: "complete" });
    expect(stub.requests).toHaveLength(3);
  });

  it("preserves the HTTP status when a 200 results body cannot be read", async () => {
    vi.useFakeTimers();
    const stub = createFetchStub([
      droppedBodyReply(200),
      droppedBodyReply(200),
      droppedBodyReply(200),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    const check = expectClayError(client.getRoutineRunResults(runId), {
      outcome: "unavailable",
      status: 200,
    });
    await vi.runAllTimersAsync();

    await check;
    expect(stub.requests).toHaveLength(3);
  });

  it("honours Retry-After when a rate-limited results body cannot be read", async () => {
    const stub = createFetchStub([
      droppedBodyReply(429, { "retry-after": "120" }),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    await expectClayError(client.getRoutineRunResults(runId), {
      outcome: "unavailable",
      status: 429,
    });
    expect(stub.requests).toHaveLength(1);
  });

  it("reports an unknown run as rejected without retrying", async () => {
    const stub = createFetchStub([
      reply(404, { message: "Routine run not found." }),
    ]);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    await expectClayError(client.getRoutineRunResults(runId), {
      outcome: "rejected",
      status: 404,
      message: /Routine run not found\./,
    });
    expect(stub.requests).toHaveLength(1);
  });

  it.each([
    {
      name: "an unexpected run status",
      replies: [
        reply(200, {
          routine_run_id: runId,
          status: "failed",
          total: 1,
          finished: 1,
        }),
      ],
    },
    {
      name: "a body that isn't results",
      replies: [reply(200, { message: "OK" })],
    },
    {
      name: "a complete run without data",
      replies: [
        reply(200, {
          routine_run_id: runId,
          status: "complete",
          total: 1,
          finished: 1,
        }),
      ],
    },
    {
      name: "a repeated cursor cycle",
      replies: [
        reply(200, {
          routine_run_id: runId,
          status: "complete",
          total: 1,
          finished: 1,
          data: [],
          cursor: "first",
        }),
        reply(200, {
          routine_run_id: runId,
          status: "complete",
          total: 1,
          finished: 1,
          data: [],
          cursor: "second",
        }),
        reply(200, {
          routine_run_id: runId,
          status: "complete",
          total: 1,
          finished: 1,
          data: [],
          cursor: "first",
        }),
      ],
    },
  ])("fails as unknown on $name", async ({ replies }) => {
    const stub = createFetchStub(replies);
    const client = createClayClient({ apiKey: "test-key", fetch: stub.fetch });

    await expectClayError(client.getRoutineRunResults(runId), {
      outcome: "unknown",
      status: 200,
    });
  });
});
