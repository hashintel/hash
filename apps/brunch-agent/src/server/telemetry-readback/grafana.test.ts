import { expect, test } from "vitest";

import { createGrafanaReader, spanSearchWindow } from "./grafana.ts";

const window = {
  start: new Date("2026-11-03T10:00:00.000Z"),
  end: new Date("2026-11-03T11:00:00.000Z"),
};

/** A turn as readback returns it. */
const turn = {
  turnId: "turn-1",
  purpose: "agent",
  provider: "openai",
  requestedModel: "gpt-5.4-mini",
  responseModel: null,
  retryOf: null,
  error: null,
  startedAt: "2026-11-03T10:30:00.000Z",
  timeToFirstEventMs: 700,
  durationMs: 2_500,
  terminal: "turn",
  isError: false,
  inputTokens: 9_416,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 49,
  reasoningTokens: 0,
  costEstimateUsd: 0.004,
  reasoningBlocks: 0,
  reasoningMs: 0,
  firstTextDeltaMs: null,
  lastTextDeltaMs: null,
  requestShape: null,
  responseShape: null,
  toolCalls: [],
};

/** The same turn as the server logs it. */
const loggedTurn = turn;

const string = (value: string) => ({ stringValue: value });

/** One `execute_tool` span; times in milliseconds since the epoch. */
const toolSpan = (
  spanId: string,
  turnId: string,
  toolName: string,
  startMs: number,
  endMs: number,
) => ({
  spanId,
  parentSpanId: "agent-span",
  name: `execute_tool ${toolName}`,
  startTimeUnixNano: `${startMs}000000`,
  endTimeUnixNano: `${endMs}000000`,
  status: {},
  attributes: [
    { key: "gen_ai.operation.name", value: string("execute_tool") },
    { key: "flue.submission.id", value: string("sub-1") },
    { key: "flue.turn.id", value: string(turnId) },
    { key: "gen_ai.tool.name", value: string(toolName) },
    { key: "gen_ai.tool.call.id", value: string(`call-${spanId}`) },
  ],
});

/**
 * Tempo's v2 trace shape: a chat span with one HTTP request under it, a
 * batch of three browser-run calls that the panel returned together, and
 * one server-run call.
 */
const trace = {
  trace: {
    resourceSpans: [
      {
        scopeSpans: [
          {
            spans: [
              {
                spanId: "chat-span",
                parentSpanId: "agent-span",
                name: "chat gpt-5.4-mini",
                startTimeUnixNano: "1793701800000000000",
                endTimeUnixNano: "1793701802538000000",
                status: {},
                attributes: [
                  { key: "gen_ai.operation.name", value: string("chat") },
                  { key: "flue.submission.id", value: string("sub-1") },
                  { key: "flue.turn.id", value: string("turn-1") },
                  { key: "gen_ai.provider.name", value: string("openai") },
                  {
                    key: "gen_ai.request.model",
                    value: string("gpt-5.4-mini"),
                  },
                  {
                    key: "gen_ai.response.finish_reasons",
                    value: { arrayValue: { values: [string("tool_call")] } },
                  },
                  {
                    key: "gen_ai.usage.input_tokens",
                    value: { intValue: "9416" },
                  },
                ],
              },
              {
                spanId: "http-span",
                parentSpanId: "chat-span",
                name: "POST /v1/responses",
                startTimeUnixNano: "1793701800010000000",
                endTimeUnixNano: "1793701802530000000",
                attributes: [
                  {
                    key: "http.response.status_code",
                    value: { intValue: 200 },
                  },
                ],
              },
              toolSpan("b3", "turn-1", "addArc", 1793701802601, 1793701803046),
              toolSpan(
                "b1",
                "turn-1",
                "addPlace",
                1793701802600,
                1793701803046,
              ),
              toolSpan(
                "b2",
                "turn-1",
                "addPlace",
                1793701802600,
                1793701803046,
              ),
              toolSpan(
                "s1",
                "turn-2",
                "ledger_commit",
                1793701810000,
                1793701810010,
              ),
            ],
          },
        ],
      },
    ],
  },
};

const chronologyStream = {
  stream: {
    service_name: "Brunch Agent",
    submissionId: "sub-1",
    outcome: "completed",
    turns: JSON.stringify([loggedTurn]),
  },
  values: [["1793701815336000000", "[brunch] flue.submission chronology"]],
};

const fakeGrafana = (
  chronologyStreams: readonly unknown[] = [chronologyStream],
) => {
  const requests: Request[] = [];
  const respond = (body: unknown) =>
    new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
    });
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    requests.push(request);
    if (url.pathname === "/api/datasources")
      return respond([
        { uid: "loki", name: "Logs", type: "loki" },
        { uid: "tempo-uid", name: "Traces", type: "tempo" },
      ]);
    if (url.pathname.endsWith("/loki/api/v1/query_range")) {
      const query = url.searchParams.get("query") ?? "";
      if (query.includes("provider.output-limit"))
        return respond({
          data: {
            result: [
              {
                stream: {
                  submissionId: "sub-1",
                  turnId: "turn-1",
                  provider: "openai",
                  model: "gpt-5.4-mini",
                  outputTokens: "8192",
                },
                values: [
                  ["1793701812000000000", "[brunch] provider.output-limit"],
                ],
              },
            ],
          },
        });
      return respond({
        data: {
          result: query.includes("flue.submission chronology")
            ? chronologyStreams
            : [
                {
                  stream: {
                    submissionId: "sub-1",
                    turnId: "turn-1",
                    provider: "openai",
                    model: "gpt-5.4-mini",
                    phase: "request_dispatch",
                    idleMs: "60000",
                    acknowledged: "true",
                    retryClaimed: "false",
                  },
                  values: [
                    ["1793701810000000000", "[brunch] provider.timeout"],
                  ],
                },
              ],
        },
      });
    }
    if (url.pathname.endsWith("/api/search"))
      return respond({ traces: [{ traceID: "trace-1" }] });
    if (url.pathname.endsWith("/api/v2/traces/trace-1")) return respond(trace);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { requests, fetchImpl };
};

const config = {
  url: "http://grafana.test/",
  token: undefined,
  service: "Brunch Agent",
};

test("chronologies come from Loki's structured metadata, timestamped by Loki, filtered by submission", async () => {
  const { requests, fetchImpl } = fakeGrafana();
  const reader = createGrafanaReader(config, fetchImpl);

  const chronologies = await reader.chronologies(window, "sub-1");

  expect(chronologies).toEqual({
    records: [
      {
        submissionId: "sub-1",
        outcome: "completed",
        turns: [turn],
        timestamp: "2026-11-03T10:30:15.336Z",
      },
    ],
    skipped: 0,
    truncated: false,
  });
  const query = new URL(requests.at(-1)?.url ?? "");
  expect(query.pathname).toBe(
    "/api/datasources/proxy/uid/loki/loki/api/v1/query_range",
  );
  expect(query.searchParams.get("query")).toBe(
    '{service_name="Brunch Agent"} |= "[brunch] flue.submission chronology" | submissionId="sub-1"',
  );
});

test("unreadable chronology lines are counted, and a read that reaches Loki's limit says so", async () => {
  const line = chronologyStream.values[0];
  const { fetchImpl } = fakeGrafana([
    { ...chronologyStream, values: Array.from({ length: 999 }, () => line) },
    {
      stream: { ...chronologyStream.stream, turns: "[null]" },
      values: [line],
    },
  ]);

  const { records, skipped, truncated } = await createGrafanaReader(
    config,
    fetchImpl,
  ).chronologies(window);

  expect(records).toHaveLength(999);
  expect(skipped).toBe(1);
  expect(truncated).toBe(true);
});

test("idle timeouts read their string-typed metadata back as numbers and booleans", async () => {
  const { fetchImpl } = fakeGrafana();

  const {
    records: [timeout],
  } = await createGrafanaReader(config, fetchImpl).idleTimeouts(window);

  expect(timeout).toMatchObject({
    timestamp: "2026-11-03T10:30:10.000Z",
    idleMs: 60_000,
    acknowledged: true,
    retryClaimed: false,
    lastEventType: null,
  });
});

test("output-limit stops read their string-typed token count back as a number, by their own marker", async () => {
  const { requests, fetchImpl } = fakeGrafana();

  const { records } = await createGrafanaReader(config, fetchImpl).outputLimits(
    window,
  );

  expect(records).toEqual([
    {
      timestamp: "2026-11-03T10:30:12.000Z",
      submissionId: "sub-1",
      turnId: "turn-1",
      provider: "openai",
      model: "gpt-5.4-mini",
      outputTokens: 8_192,
    },
  ]);
  expect(new URL(requests.at(-1)?.url ?? "").searchParams.get("query")).toBe(
    '{service_name="Brunch Agent"} |= "[brunch] provider.output-limit"',
  );
});

test("model-call spans are the submission's chat spans, with the HTTP requests beneath them", async () => {
  const { requests, fetchImpl } = fakeGrafana();

  const spans = await createGrafanaReader(config, fetchImpl).spans(
    window,
    "sub-1",
  );

  expect(spans).toMatchObject({
    modelCalls: [
      {
        traceId: "trace-1",
        turnId: "turn-1",
        provider: "openai",
        requestedModel: "gpt-5.4-mini",
        startedAt: "2026-11-03T10:30:00.000Z",
        durationMs: 2_538,
        failed: false,
        errorType: null,
        finishReasons: ["tool_call"],
        httpRequests: [{ statusCode: 200, durationMs: 2_520 }],
      },
    ],
    skipped: 0,
    truncated: false,
  });
  const search = requests
    .map((request) => new URL(request.url))
    .find((url) => url.pathname.endsWith("/api/search"));
  expect(search?.pathname).toBe(
    "/api/datasources/proxy/uid/tempo-uid/api/search",
  );
  expect(search?.searchParams.get("q")).toBe(
    '{resource.service.name="Brunch Agent" && span.flue.submission.id="sub-1"}',
  );
  expect(search?.searchParams.get("start")).toBe(
    String(window.start.getTime() / 1000),
  );
  expect(search?.searchParams.get("end")).toBe(
    String(window.end.getTime() / 1000),
  );
});

test("tool spans are the submission's execute_tool spans, each with its step, name, call and times", async () => {
  const { fetchImpl } = fakeGrafana();

  const { toolCalls } = await createGrafanaReader(config, fetchImpl).spans(
    window,
    "sub-1",
  );

  expect(toolCalls).toEqual([
    {
      traceId: "trace-1",
      turnId: "turn-1",
      toolName: "addPlace",
      toolCallId: "call-b1",
      startedAt: "2026-11-03T10:30:02.600Z",
      endedAt: "2026-11-03T10:30:03.046Z",
      durationMs: 446,
      failed: false,
    },
    {
      traceId: "trace-1",
      turnId: "turn-1",
      toolName: "addPlace",
      toolCallId: "call-b2",
      startedAt: "2026-11-03T10:30:02.600Z",
      endedAt: "2026-11-03T10:30:03.046Z",
      durationMs: 446,
      failed: false,
    },
    {
      traceId: "trace-1",
      turnId: "turn-1",
      toolName: "addArc",
      toolCallId: "call-b3",
      startedAt: "2026-11-03T10:30:02.601Z",
      endedAt: "2026-11-03T10:30:03.046Z",
      durationMs: 445,
      failed: false,
    },
    {
      traceId: "trace-1",
      turnId: "turn-2",
      toolName: "ledger_commit",
      toolCallId: "call-s1",
      startedAt: "2026-11-03T10:30:10.000Z",
      endedAt: "2026-11-03T10:30:10.010Z",
      durationMs: 10,
      failed: false,
    },
  ]);
});

const hours = (count: number) => count * 3_600_000;

test("spans are searched around the submission's own steps: its first step's start to its settlement, with a minute either side", () => {
  const settledAt = "2026-11-20T10:05:00.000Z";
  const searched = spanSearchWindow(
    {
      submissionId: "sub-1",
      outcome: "completed",
      timestamp: settledAt,
      turns: [
        { ...turn, startedAt: "2026-11-20T10:01:00.000Z" },
        { ...turn, startedAt: "2026-11-20T10:00:00.000Z" },
      ],
    },
    {
      start: new Date("2026-11-19T00:00:00.000Z"),
      end: new Date("2026-12-03T00:00:00.000Z"),
    },
  );

  expect(searched).toEqual({
    window: {
      start: new Date("2026-11-20T09:59:00.000Z"),
      end: new Date("2026-11-20T10:06:00.000Z"),
    },
    clipped: false,
  });
});

test("a submission logged before its steps carried start times is searched back from its settlement by their summed durations and a further hour, for the tool runs and waits between them", () => {
  const searched = spanSearchWindow(
    {
      submissionId: "sub-1",
      outcome: "completed",
      timestamp: "2026-11-20T10:05:00.000Z",
      turns: [
        { ...turn, startedAt: null, durationMs: 60_000 },
        { ...turn, startedAt: null, durationMs: 120_000 },
      ],
    },
    window,
  );

  expect(searched).toEqual({
    window: {
      start: new Date("2026-11-20T09:01:00.000Z"),
      end: new Date("2026-11-20T10:06:00.000Z"),
    },
    clipped: false,
  });
});

test("a submission without step start times is still searched over at most Tempo's 168 hours", () => {
  const searched = spanSearchWindow(
    {
      submissionId: "sub-1",
      outcome: "completed",
      timestamp: "2026-11-20T10:05:00.000Z",
      turns: [{ ...turn, startedAt: null, durationMs: hours(200) }],
    },
    window,
  );

  expect(searched.window).toEqual({
    start: new Date(
      new Date("2026-11-20T10:06:00.000Z").getTime() - hours(168),
    ),
    end: new Date("2026-11-20T10:06:00.000Z"),
  });
});

test("without a chronology line, spans are searched over the window clipped to Tempo's last 168 hours, and the clip is reported", () => {
  const end = new Date("2026-12-03T00:00:00.000Z");
  const fortnight = { start: new Date(end.getTime() - hours(24 * 14)), end };
  const day = { start: new Date(end.getTime() - hours(24)), end };

  expect(spanSearchWindow(null, fortnight)).toEqual({
    window: { start: new Date(end.getTime() - hours(168)), end },
    clipped: true,
  });
  expect(spanSearchWindow(null, day)).toEqual({ window: day, clipped: false });
});

test("a clipped window reaches Tempo as at most 168 hours in whole seconds, however its end falls within a second", async () => {
  const { requests, fetchImpl } = fakeGrafana();
  const end = new Date("2026-12-03T00:00:00.250Z");
  const { window: clipped } = spanSearchWindow(null, {
    start: new Date(end.getTime() - hours(24 * 14)),
    end,
  });

  await createGrafanaReader(config, fetchImpl).spans(clipped, "sub-1");

  const search = requests
    .map((request) => new URL(request.url))
    .find((url) => url.pathname.endsWith("/api/search"));
  expect(
    Number(search?.searchParams.get("end")) -
      Number(search?.searchParams.get("start")),
  ).toBe(168 * 3_600);
});

test("a submission Tempo no longer holds reads as no spans, not as a failure", async () => {
  const { fetchImpl } = fakeGrafana();
  const emptyTempo = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) =>
    new URL(new Request(input, init).url).pathname.endsWith("/api/search")
      ? new Response(JSON.stringify({ traces: [] }))
      : fetchImpl(input, init)) as typeof fetch;

  await expect(
    createGrafanaReader(config, emptyTempo).spans(window, "sub-1"),
  ).resolves.toEqual({
    modelCalls: [],
    toolCalls: [],
    skipped: 0,
    truncated: false,
  });
});

test("a token is sent over HTTPS or to a local Grafana, never over plain HTTP elsewhere", async () => {
  const { requests, fetchImpl } = fakeGrafana();

  expect(() =>
    createGrafanaReader(
      { ...config, url: "http://grafana.example", token: "TEST-token" },
      fetchImpl,
    ),
  ).toThrow("GRAFANA_TOKEN is only sent over HTTPS");

  await Promise.all(
    ["https://grafana.example", "http://localhost:3001"].map((url) =>
      createGrafanaReader(
        { ...config, url, token: "TEST-token" },
        fetchImpl,
      ).idleTimeouts(window),
    ),
  );
  expect(
    requests.map((request) => request.headers.get("authorization")),
  ).toEqual(Array.from({ length: 4 }, () => "Bearer TEST-token"));
});
