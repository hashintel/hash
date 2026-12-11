import {
  metrics,
  type Span,
  type SpanStatus,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import { ExportResultCode } from "@opentelemetry/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createHttpInstrumentation,
  EXPECTED_CLIENT_STATUS_ATTRIBUTE,
  httpExpectedClientStatusHook,
  httpRequestSpanNameHook,
  isExpectedClientStatus,
  registerOpenTelemetry,
  resolvePeerService,
} from "./opentelemetry.js";

import type { ClientRequest, IncomingMessage, ServerResponse } from "node:http";

describe("resolvePeerService", () => {
  it("matches exact hosts to their service label", () => {
    expect(resolvePeerService("api.openai.com")).toBe("OpenAI");
    expect(resolvePeerService("api.anthropic.com")).toBe("Anthropic");
    expect(resolvePeerService("api.linear.app")).toBe("Linear");
  });

  it("matches suffix rules for subdomains", () => {
    expect(resolvePeerService("bigquery.googleapis.com")).toBe("Google Cloud");
    expect(resolvePeerService("aiplatform.googleapis.com")).toBe(
      "Google Cloud",
    );
  });

  it("does not match a suffix rule against the bare domain", () => {
    // `.googleapis.com` (with leading dot) only matches if the host
    // ends with that — `googleapis.com` itself does not.
    expect(resolvePeerService("googleapis.com")).toBeUndefined();
  });

  it("does not match unrelated hosts", () => {
    expect(resolvePeerService("example.com")).toBeUndefined();
    expect(resolvePeerService("openai.com")).toBeUndefined();
    expect(resolvePeerService("anthropic.com")).toBeUndefined();
  });

  it("does not match a substring inside a host segment", () => {
    expect(resolvePeerService("not-api.openai.com.evil.test")).toBeUndefined();
  });

  // Suffix rules use `.endsWith(rule.suffix)` with the leading dot, so a
  // host that happens to share the suffix without the dot boundary
  // (e.g. `evilgoogleapis.com`) must not match. This is the property
  // that prevents lookalike-domain attribution.
  it("requires the suffix dot boundary", () => {
    expect(resolvePeerService("evilgoogleapis.com")).toBeUndefined();
    expect(resolvePeerService("googleapis.com.evil.test")).toBeUndefined();
  });
});

describe("httpRequestSpanNameHook", () => {
  /**
   * Build a recording span with a mutable `updateName` capture so the
   * hook's effect can be asserted without a full TracerProvider.
   */
  const makeSpan = (): { span: Span; updates: string[] } => {
    const updates: string[] = [];
    const noopSpan = trace.getTracer("test").startSpan("noop");
    const span: Span = Object.assign(noopSpan, {
      updateName: (name: string) => {
        updates.push(name);
        return span;
      },
    });
    return { span, updates };
  };

  it("renames incoming requests to METHOD /path", () => {
    const { span, updates } = makeSpan();
    const incoming = {
      method: "GET",
      url: "/api/v1/widgets",
    } as Partial<IncomingMessage>;

    httpRequestSpanNameHook(span, incoming as IncomingMessage);

    expect(updates).toEqual(["GET /api/v1/widgets"]);
  });

  it("prefers Express's `originalUrl` over `url` when both are present", () => {
    const { span, updates } = makeSpan();
    const incoming = {
      method: "POST",
      originalUrl: "/graphql",
      url: "/", // Express rewrites url after route matching
    } as Partial<IncomingMessage> & { originalUrl: string };

    httpRequestSpanNameHook(
      span,
      incoming as IncomingMessage & { originalUrl: string },
    );

    expect(updates).toEqual(["POST /graphql"]);
  });

  it("renames outgoing requests using `path`", () => {
    const { span, updates } = makeSpan();
    const outgoing = {
      method: "POST",
      path: "/v1/embeddings",
    } as unknown as ClientRequest;

    httpRequestSpanNameHook(span, outgoing);

    expect(updates).toEqual(["POST /v1/embeddings"]);
  });

  it("strips query string to keep cardinality bounded", () => {
    const { span, updates } = makeSpan();
    httpRequestSpanNameHook(span, {
      method: "GET",
      url: "/search?q=secret&page=2",
    } as IncomingMessage);

    expect(updates).toEqual(["GET /search"]);
  });

  it("does nothing when method is missing", () => {
    const { span, updates } = makeSpan();
    httpRequestSpanNameHook(span, {
      url: "/api/widgets",
    } as IncomingMessage);

    expect(updates).toEqual([]);
  });

  it("does nothing when no path source is available", () => {
    const { span, updates } = makeSpan();
    httpRequestSpanNameHook(span, { method: "GET" } as IncomingMessage);

    expect(updates).toEqual([]);
  });
});

describe("isExpectedClientStatus", () => {
  it("matches the Kratos session lookup on its expected outcomes", () => {
    for (const statusCode of [401, 403]) {
      expect(
        isExpectedClientStatus({
          method: "GET",
          path: "/sessions/whoami",
          statusCode,
        }),
      ).toBe(true);
    }
  });

  it("requires method, path and status to line up", () => {
    for (const args of [
      { method: "GET", path: "/sessions/whoami", statusCode: 500 },
      { method: "GET", path: "/v1/chat/completions", statusCode: 401 },
      { method: "DELETE", path: "/sessions/whoami", statusCode: 401 },
      { method: undefined, path: "/sessions/whoami", statusCode: 401 },
      { method: "GET", path: "/sessions/whoami", statusCode: undefined },
    ]) {
      expect(isExpectedClientStatus(args)).toBe(false);
    }
  });
});

describe("httpExpectedClientStatusHook", () => {
  const makeSpan = (): {
    span: Span;
    statuses: SpanStatus[];
    attributes: Record<string, unknown>;
  } => {
    const statuses: SpanStatus[] = [];
    const attributes: Record<string, unknown> = {};
    const noopSpan = trace.getTracer("test").startSpan("noop");
    const span: Span = Object.assign(noopSpan, {
      setStatus: (status: SpanStatus) => {
        statuses.push(status);
        return span;
      },
      setAttribute: (key: string, value: unknown) => {
        attributes[key] = value;
        return span;
      },
    });
    return { span, statuses, attributes };
  };

  const outgoing = (path: string) => ({ method: "GET", path }) as ClientRequest;

  const answeredWith = (statusCode: number) =>
    ({ statusCode }) as IncomingMessage;

  it("marks an expected client-side failure as successful", () => {
    const { span, statuses, attributes } = makeSpan();
    httpExpectedClientStatusHook(
      span,
      outgoing("/sessions/whoami?tokenize=true"),
      answeredWith(401),
    );
    expect(statuses).toStrictEqual([{ code: SpanStatusCode.OK }]);
    expect(attributes).toStrictEqual({
      [EXPECTED_CLIENT_STATUS_ATTRIBUTE]: true,
    });
  });

  it("leaves genuine client-side failures erroring", () => {
    const { span, statuses } = makeSpan();
    httpExpectedClientStatusHook(
      span,
      outgoing("/sessions/whoami"),
      answeredWith(500),
    );
    expect(statuses).toStrictEqual([]);
  });

  // The fixture carries `path` because Express defines it as a getter on the
  // request — without the direction guard the rule would match here.
  it("does not touch server spans", () => {
    const { span, statuses } = makeSpan();
    httpExpectedClientStatusHook(
      span,
      {
        method: "GET",
        url: "/sessions/whoami",
        path: "/sessions/whoami",
      } as IncomingMessage & { path: string },
      { statusCode: 401, setHeader: () => {} } as unknown as ServerResponse,
    );
    expect(statuses).toStrictEqual([]);
  });
});

// Dropping either line from the factory would leave every hook test above green
// while the behaviour disappeared in all three services.
describe("createHttpInstrumentation hook wiring", () => {
  it("ships both hooks", () => {
    const config = createHttpInstrumentation(
      "http://localhost:4317",
    ).getConfig();
    expect(config.requestHook).toBe(httpRequestSpanNameHook);
    expect(config.applyCustomAttributesOnSpan).toBe(
      httpExpectedClientStatusHook,
    );
  });
});

describe("createHttpInstrumentation OTLP-port filter", () => {
  /**
   * Read the configured `ignoreOutgoingRequestHook` back off the
   * instrumentation. Without this, a regression that drops the filter
   * would only show up at runtime as exporter traffic feeding back into
   * itself, amplifying span volume per export batch.
   */
  const ignoreOutgoingFor = (otlpEndpoint: string) => {
    const config = createHttpInstrumentation(otlpEndpoint).getConfig();
    const hook = config.ignoreOutgoingRequestHook;
    if (!hook) {
      throw new Error("ignoreOutgoingRequestHook should be set");
    }
    return (port: number | string | undefined) => hook({ port });
  };

  it("ignores outgoing requests to the configured OTLP gRPC port", () => {
    const ignored = ignoreOutgoingFor("http://collector:4317");
    expect(ignored(4317)).toBe(true);
    expect(ignored(443)).toBe(false);
  });

  // RequestOptions.port is `string | number | null | undefined`; a strict
  // `===` would let "4317" through and the exporter would self-trace.
  it("matches the OTLP port whether callers pass a number or a string", () => {
    const ignored = ignoreOutgoingFor("http://collector:4317");
    expect(ignored("4317")).toBe(true);
    expect(ignored("443")).toBe(false);
    expect(ignored(undefined)).toBe(false);
  });

  it("derives a non-default OTLP port from the endpoint URL", () => {
    // `:4318` is the OTLP/HTTP convention; if the helper hardcoded 4317
    // a self-instrumented exporter on 4318 would feed back into itself.
    const ignored = ignoreOutgoingFor("http://collector:4318");
    expect(ignored(4318)).toBe(true);
    expect(ignored(4317)).toBe(false);
  });

  it("falls back to 4317 when the endpoint has no explicit port", () => {
    const ignored = ignoreOutgoingFor("http://collector");
    expect(ignored(4317)).toBe(true);
    expect(ignored(8080)).toBe(false);
  });

  it("falls back to 4317 when the endpoint is malformed", () => {
    // Bad URL must not throw on every outgoing request — that would
    // disable HTTP tracing entirely. Falling back to 4317 keeps the
    // tracer running; `registerOpenTelemetry` surfaces the URL error
    // separately when it builds the exporter.
    const ignored = ignoreOutgoingFor("not a url");
    expect(ignored(4317)).toBe(true);
    expect(ignored(443)).toBe(false);
  });
});

describe("registerOpenTelemetry flush", () => {
  afterEach(() => {
    trace.disable();
    metrics.disable();
    logs.disable();
  });

  it("sends pending spans now and keeps exporting the ones recorded after it", async () => {
    const setup = registerOpenTelemetry({
      endpoint: "http://127.0.0.1:4317",
      serviceName: "flush test",
    });
    if (!setup) {
      throw new Error("registration should return a setup for an endpoint");
    }
    const exported: string[][] = [];
    vi.spyOn(setup.traceExporter, "export").mockImplementation(
      (spans, done) => {
        exported.push(spans.map((span) => span.name));
        done({ code: ExportResultCode.SUCCESS });
      },
    );
    const tracer = trace.getTracer("flush test");

    tracer.startSpan("before first flush").end();
    await setup.flush();
    tracer.startSpan("before second flush").end();
    await setup.flush();
    await setup.shutdown();

    expect(exported).toEqual([["before first flush"], ["before second flush"]]);
  });
});
