/**
 * Runtime checks for running a program: the request a run sends, and the output or failure each response becomes.
 *
 * @module
 */
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { afterEach, beforeEach, vi } from "vitest";

import * as Client from "./Client.js";
import { ClientError } from "./ClientError.js";
import * as Expression from "./Program/Expression.js";
import { program } from "./Program/index.js";

const query = program(
  Expression.Structural.tuple([
    Expression.input("count", BigInt),
    Expression.input("ratio", Number),
  ]),
);

const values = { count: 2n ** 64n, ratio: 1 };

const error = {
  id: "error",
  code: 400,
  name: "Error",
  description: "An error that prevents compilation from finishing.",
  color: "#FF0000",
};

const warning = {
  id: "warning",
  code: 300,
  name: "Warning",
  description: "A warning about potentially problematic code.",
  color: "#FFFF00",
};

const range = { start: 19, end: 22 };

/** A diagnostic as the endpoint sends it, without the members it may omit. */
const sent = {
  category: "hashql::lowering::type-checking::type-mismatch",
  labels: {
    labels: [
      {
        kind: "Primary",
        highlight: false,
        message: "expected `Integer`",
        span: { location: "inputs", range, pointer: "/count/#literal" },
      },
      {
        kind: "Secondary",
        highlight: true,
        message: "declared here",
        span: null,
      },
    ],
  },
  messages: {
    messages: [
      {
        kind: "Help",
        contents: "pass an integer",
        style: null,
        suggestions: {
          patches: [{ replacement: "1", span: { location: "inputs", range } }],
        },
      },
    ],
  },
};

/** What a run makes of {@link sent}. */
const diagnostic = {
  category: "hashql::lowering::type-checking::type-mismatch",
  title: undefined,
  labels: [
    {
      kind: "Primary",
      highlight: false,
      message: "expected `Integer`",
      span: { location: "inputs", range, pointer: "/count/#literal" },
    },
    {
      kind: "Secondary",
      highlight: true,
      message: "declared here",
      span: undefined,
    },
  ],
  messages: [
    {
      kind: "Help",
      contents: "pass an integer",
      style: undefined,
      suggestions: {
        patches: [
          {
            replacement: "1",
            span: { location: "inputs", range, pointer: undefined },
          },
        ],
        trailer: undefined,
      },
    },
  ],
};

const problem = (status: number, title: string, extension = {}): Response =>
  Response.json(
    { type: "about:blank", status, title, ...extension },
    { status, headers: { "content-type": "application/problem+json" } },
  );

/** The value of {@link query} as the endpoint sends it. */
const sentValue = {
  Tuple: [{ Integer: { value: 18, width: 128 } }, { Number: 1.5 }],
};

/** What a run makes of {@link sentValue}. */
const value = [18n, 1.5];

const output = (): Response =>
  Response.json({ value: sentValue, advisories: [], elapsed: 1 });

/** An answer with the text the endpoint sends, which `Response.json` cannot write for an integer past 2^53. */
const answer = (text: string): Response =>
  new Response(`{"value":${text},"advisories":[]}`, {
    headers: { "content-type": "application/json" },
  });

const baseUrl = "http://localhost:4000";

const answering = (respond: () => Response): Client.Client.Shape =>
  Client.makeWith({
    baseUrl,
    httpClient: HttpClient.make((request) =>
      Effect.sync(() => HttpClientResponse.fromWeb(request, respond())),
    ),
  });

const reason = (
  client: Client.Client.Shape,
): Effect.Effect<ClientError["reason"], Client.Output.Any> =>
  Effect.map(
    Effect.flip(Client.runWith(client)(query, values)),
    (failure) => failure.reason,
  );

describe("run", () => {
  it.effect(
    "request",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const requests: HttpClientRequest.HttpClientRequest[] = [];
      const httpClient = HttpClient.make((request) => {
        requests.push(request);

        return Effect.succeed(HttpClientResponse.fromWeb(request, output()));
      });
      const client = Client.makeWith({ httpClient, baseUrl });

      yield* Client.runWith(client)(query, values);

      expect(requests).toHaveLength(1);

      const [request] = requests;

      expect(request?.method).toBe("POST");
      expect(request?.url).toBe("http://localhost:4000/_api/hashql");
      expect(request?.headers).toMatchObject({
        "content-type": "application/json",
        "json-compat": "false",
      });
      expect(
        new TextDecoder().decode(
          request?.body._tag === "Uint8Array" ? request.body.body : undefined,
        ),
      ).toBe(
        '{"inputs":{"count":{"#literal":18446744073709551616},"ratio":{"#literal":1.0}},"query":{"#tuple":[["::kernel::special_form::input","`count`","::`kernel`::`type`::`Integer`"],["::kernel::special_form::input","`ratio`","::`kernel`::`type`::`Number`"]]}}',
      );
    }),
  );

  it.effect(
    "partial_entities",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const requests: HttpClientRequest.HttpClientRequest[] = [];
      const httpClient = HttpClient.make((request) => {
        requests.push(request);

        return Effect.succeed(HttpClientResponse.fromWeb(request, output()));
      });
      const run = Client.runWith(Client.makeWith({ httpClient, baseUrl }));

      yield* run(query, values);
      yield* run(query, values, { unsafePartialEntities: false });
      yield* run(query, values, { unsafePartialEntities: true });

      expect(
        requests.map((request) => request.headers["partial-entities"]),
      ).toStrictEqual([undefined, undefined, "true"]);
      expect(
        requests.map((request) => request.headers["json-compat"]),
      ).toStrictEqual(["false", "false", "false"]);
    }),
  );

  it.effect(
    "redacted_session_token",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const printed: string[] = [];
      const httpClient = HttpClient.make((request) => {
        printed.push(JSON.stringify(request.headers));

        return Effect.succeed(HttpClientResponse.fromWeb(request, output()));
      }).pipe(
        HttpClient.mapRequest(
          HttpClientRequest.setHeader("X-Session-Token", "secret"),
        ),
      );

      yield* Client.runWith(Client.makeWith({ httpClient, baseUrl }))(
        query,
        values,
      );

      expect(printed).toHaveLength(1);
      expect(printed[0]).toContain('"x-session-token":"<redacted>"');
      expect(printed[0]).not.toContain("secret");
    }),
  );

  it.effect(
    "output",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const client = answering(output);

      expect(yield* Client.runWith(client)(query, values)).toStrictEqual({
        value,
        advisories: [],
      });
    }),
  );

  it.effect(
    "advisories",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const client = answering(() =>
        Response.json({
          value: sentValue,
          advisories: [{ ...sent, title: "Unused input", severity: warning }],
        }),
      );

      expect(yield* Client.runWith(client)(query, values)).toStrictEqual({
        value,
        advisories: [
          { ...diagnostic, title: "Unused input", severity: warning },
        ],
      });
    }),
  );

  it.effect(
    "service",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const result = yield* Client.run(query, values).pipe(
        Effect.provideService(Client.Client, answering(output)),
      );

      expect(result.value).toStrictEqual(value);
    }),
  );

  it.effect(
    "exact_integers",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const client = answering(() =>
        answer(
          '{"Tuple":[{"Integer":{"value":170141183460469231731687303715884105727,"width":128}},{"Number":9007199254740993}]}',
        ),
      );
      const result = yield* Client.runWith(client)(query, values);

      expect(result.value).toStrictEqual([
        2n ** 127n - 1n,
        9_007_199_254_740_992,
      ]);
    }),
  );

  it.effect(
    "malformed_value",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const client = answering(() =>
        Response.json({ value: { Set: [] }, advisories: [] }),
      );

      expect(yield* reason(client)).toMatchObject({
        _tag: "Http",
        cause: { reason: { _tag: "DecodeError" } },
      });
    }),
  );

  it.effect(
    "malformed_output",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const client = answering(() => Response.json({ advisories: [] }));

      expect(yield* reason(client)).toMatchObject({
        _tag: "Http",
        cause: { reason: { _tag: "DecodeError" } },
      });
    }),
  );

  it.effect(
    "construction",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      let requests = 0;
      const client = answering(() => {
        requests += 1;

        return output();
      });
      const error = yield* Effect.flip(
        Client.runWith(client)(query, { count: 1n, ratio: Number.NaN }),
      );

      expect(error.reason._tag).toBe("Construction");
      expect(requests).toBe(0);
    }),
  );

  it.effect(
    "diagnostics",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const client = answering(() =>
        problem(400, "Bad Request", {
          diagnostics: [{ ...sent, severity: error }],
        }),
      );

      expect(yield* reason(client)).toStrictEqual({
        _tag: "Diagnostics",
        diagnostics: [{ ...diagnostic, severity: error }],
      });
    }),
  );

  it.effect(
    "malformed_diagnostics",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const client = answering(() =>
        problem(400, "Bad Request", { diagnostics: [{ category: 1 }] }),
      );

      expect(yield* reason(client)).toMatchObject({
        _tag: "Http",
        cause: { reason: { _tag: "DecodeError" } },
      });
    }),
  );

  it.effect(
    "rejected",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const client = answering(() =>
        problem(401, "Unauthorized", { detail: "no session" }),
      );

      expect(yield* reason(client)).toStrictEqual({
        _tag: "Rejected",
        status: 401,
        title: "Unauthorized",
        detail: "no session",
      });
    }),
  );

  it.effect(
    "undocumented_status",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const client = answering(() => new Response("", { status: 502 }));

      expect(yield* reason(client)).toMatchObject({
        _tag: "Http",
        cause: { reason: { _tag: "DecodeError" } },
      });
    }),
  );

  it.effect(
    "undocumented_body",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const signals: AbortSignal[] = [];
      const httpClient = HttpClient.make((request, _url, signal) => {
        signals.push(signal);

        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response("<html>", { status: 502 }),
          ),
        );
      });

      yield* reason(Client.makeWith({ httpClient, baseUrl }));

      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(true);
    }),
  );

  it.effect(
    "transport",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const httpClient = HttpClient.make((request) =>
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request }),
          }),
        ),
      );

      const client = Client.makeWith({ httpClient, baseUrl });
      const error = yield* Effect.flip(Client.runWith(client)(query, values));

      expect(error.reason._tag).toBe("Http");
      expect(error.cause).toMatchObject({ reason: { _tag: "TransportError" } });
    }),
  );
});

describe("runWith", () => {
  // The error has the members of problem details, which a run must not read as an answer of the endpoint.
  // oxlint-disable-next-line unicorn/throw-new-error -- false positive
  class Offline extends Schema.TaggedError<Offline>()("Offline", {
    status: Schema.Int,
    title: Schema.String,
  }) {}

  it.effect(
    "client_error",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const offline = Offline.make({ status: 401, title: "Unauthorized" });
      const httpClient = HttpClient.makeWith<never, never, Offline, never>(
        () => Effect.fail(offline),
        Effect.succeed,
      );
      const client = Client.makeWith({ httpClient, baseUrl });

      expect(yield* Effect.flip(Client.runWith(client)(query, values))).toBe(
        offline,
      );
    }),
  );
});

describe("runPromise", () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const pending = Effect.runPromise(Effect.never);
  const stop = new Error("stop");

  beforeEach(() => {
    vi.stubGlobal("fetch", fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetch.mockReset();
  });

  it.effect(
    "output",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      fetch.mockResolvedValue(output());

      const result = yield* Effect.promise(() =>
        Client.runPromise(query, values, {
          baseUrl,
          requestInit: { headers: { "x-session-token": "token" } },
        }),
      );

      expect(result).toStrictEqual({ value, advisories: [] });
      expect(fetch.mock.lastCall?.[0]).toStrictEqual(
        new URL("http://localhost:4000/_api/hashql"),
      );
      expect(fetch.mock.lastCall?.[1]?.headers).toMatchObject({
        "x-session-token": "token",
      });
    }),
  );

  it.effect(
    "partial_entities",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      fetch.mockResolvedValueOnce(output());

      yield* Effect.promise(() =>
        Client.runPromise(query, values, {
          baseUrl,
          unsafePartialEntities: true,
        }),
      );

      expect(
        new Headers(fetch.mock.lastCall?.[1]?.headers).get("partial-entities"),
      ).toBe("true");

      fetch.mockResolvedValueOnce(output());

      yield* Effect.promise(() =>
        Client.runPromise(query, values, { baseUrl }),
      );

      expect(
        new Headers(fetch.mock.lastCall?.[1]?.headers).has("partial-entities"),
      ).toBe(false);
    }),
  );

  it.effect(
    "rejection",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      fetch.mockResolvedValue(problem(401, "Unauthorized"));

      const error = yield* Effect.flip(
        Effect.tryPromise(() => Client.runPromise(query, values, { baseUrl })),
      );

      expect(error.cause).toBeInstanceOf(ClientError);
      expect(error.cause).toMatchObject({
        reason: { _tag: "Rejected", status: 401 },
      });
    }),
  );

  const controller = new AbortController();

  it.effect(
    "abort",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      fetch.mockImplementation(() => {
        controller.abort(stop);

        return pending;
      });

      const error = yield* Effect.flip(
        Effect.tryPromise(() =>
          Client.runPromise(query, values, {
            baseUrl,
            signal: controller.signal,
          }),
        ),
      );

      expect(error.cause).toBe(stop);
      expect(fetch.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
    }),
  );

  it.effect(
    "aborted",
    Effect.fnUntraced(function* () {
      expect.hasAssertions();

      const error = yield* Effect.flip(
        Effect.tryPromise(() =>
          Client.runPromise(query, values, {
            baseUrl,
            signal: AbortSignal.abort(stop),
          }),
        ),
      );

      expect(error.cause).toBe(stop);
      expect(fetch).not.toHaveBeenCalled();
    }),
  );
});
