import {
  chronologyMarker,
  idleTimeoutMarker,
  outputLimitMarker,
  toChronology,
  toIdleTimeout,
  toOutputLimit,
  type LoggedIdleTimeout,
  type LoggedOutputLimit,
  type LoggedSubmissionChronology,
  type ModelCallSpan,
  type ReadResult,
  type SubmissionSpans,
  type ToolCallSpan,
} from "./shared/records.ts";

type GrafanaConfig = {
  readonly url: string;
  /** Bearer token; a local Grafana with anonymous access needs none. */
  readonly token: string | undefined;
  /** The `service.name` Brunch exports under. */
  readonly service: string;
};

export type TimeWindow = { readonly start: Date; readonly end: Date };

type Datasource = { uid: string; type: string };

type LokiStream = {
  readonly stream: Readonly<Record<string, string>>;
  readonly values: readonly (readonly [string, string])[];
};

type OtlpValue = {
  readonly stringValue?: string;
  readonly intValue?: string | number;
  readonly doubleValue?: number;
  readonly arrayValue?: { readonly values?: readonly OtlpValue[] };
};

type OtlpSpan = {
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly startTimeUnixNano: string;
  readonly endTimeUnixNano: string;
  readonly status?: { readonly code?: string };
  readonly attributes?: readonly {
    readonly key: string;
    readonly value: OtlpValue;
  }[];
};

type OtlpTrace = {
  readonly trace?: {
    readonly resourceSpans?: readonly {
      readonly scopeSpans?: readonly { readonly spans?: readonly OtlpSpan[] }[];
    }[];
  };
};

const lokiLineLimit = 1000;
const tempoTraceLimit = 20;
/** Tempo refuses a search over a longer range. */
const tempoSearchLimitMs = 168 * 3_600_000;
/** Slack around a submission's logged times, which come from another clock than its spans'. */
const spanSearchMarginMs = 60_000;
/** How much further back than its steps' summed durations a line without step start times is searched. */
const untimedStepsAllowanceMs = 3_600_000;

/** The earliest start Tempo accepts for a search ending at `end`: it takes whole seconds and rounds the end up. */
const tempoEarliestFor = (end: number): number =>
  Math.ceil(end / 1000) * 1000 - tempoSearchLimitMs;

/**
 * Where to look for a submission's spans: from its first step's start to its
 * settlement, with a margin, when its chronology line was found (an hour
 * further back for a line without step start times); otherwise the
 * searched window, clipped to the range Tempo accepts.
 */
export const spanSearchWindow = (
  chronology: LoggedSubmissionChronology | null,
  searched: TimeWindow,
): { readonly window: TimeWindow; readonly clipped: boolean } => {
  const settledAt =
    chronology?.timestamp === undefined
      ? undefined
      : Date.parse(chronology.timestamp);
  if (chronology && settledAt !== undefined && !Number.isNaN(settledAt)) {
    const starts = chronology.turns.flatMap((turn) =>
      turn.startedAt === null ? [] : [Date.parse(turn.startedAt)],
    );
    const end = settledAt + spanSearchMarginMs;
    if (starts.length > 0)
      return {
        window: {
          start: new Date(Math.min(...starts) - spanSearchMarginMs),
          end: new Date(end),
        },
        clipped: false,
      };
    // A line from before steps carried start times. Their summed durations
    // leave out tool runs and approval waits between steps, so the first step
    // began earlier than that sum says, by an unknown amount; an hour more
    // covers it, and these lines are old enough that a narrow window buys
    // nothing.
    const estimatedStart =
      settledAt -
      chronology.turns.reduce((total, turn) => total + turn.durationMs, 0) -
      untimedStepsAllowanceMs -
      spanSearchMarginMs;
    return {
      window: {
        start: new Date(Math.max(estimatedStart, tempoEarliestFor(end))),
        end: new Date(end),
      },
      clipped: false,
    };
  }
  const earliest = tempoEarliestFor(searched.end.getTime());
  return searched.start.getTime() < earliest
    ? {
        window: { start: new Date(earliest), end: searched.end },
        clipped: true,
      }
    : { window: searched, clipped: false };
};

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** LogQL and TraceQL both read a JSON string literal as a quoted string. */
const quoted = (value: string): string => JSON.stringify(value);

const nanoseconds = (date: Date): string => `${date.getTime()}000000`;

const isoFromNanoseconds = (value: string): string =>
  new Date(Number(BigInt(value) / 1_000_000n)).toISOString();

const millisecondsBetween = (start: string, end: string): number =>
  Number((BigInt(end) - BigInt(start)) / 1_000_000n);

const attributeValue = (value: OtlpValue): unknown => {
  if (value.stringValue !== undefined) return value.stringValue;
  if (value.intValue !== undefined) return Number(value.intValue);
  if (value.doubleValue !== undefined) return value.doubleValue;
  return value.arrayValue?.values?.map(attributeValue);
};

const attributesOf = (span: OtlpSpan): ReadonlyMap<string, unknown> =>
  new Map(
    (span.attributes ?? []).map(({ key, value }) => [
      key,
      attributeValue(value),
    ]),
  );

const stringAttribute = (
  attributes: ReadonlyMap<string, unknown>,
  key: string,
): string | null => {
  const value = attributes.get(key);
  return typeof value === "string" ? value : null;
};

const numberAttribute = (
  attributes: ReadonlyMap<string, unknown>,
  key: string,
): number | null => {
  const value = attributes.get(key);
  return typeof value === "number" ? value : null;
};

const spansOf = (trace: OtlpTrace): OtlpSpan[] =>
  (trace.trace?.resourceSpans ?? []).flatMap((resource) =>
    (resource.scopeSpans ?? []).flatMap((scope) => scope.spans ?? []),
  );

/** One submission's spans of one operation, with their attributes. */
const operationSpansOf = (
  spans: readonly OtlpSpan[],
  operation: "chat" | "execute_tool",
  submissionId: string,
) =>
  spans
    .map((span) => ({ span, attributes: attributesOf(span) }))
    .filter(
      ({ attributes }) =>
        attributes.get("gen_ai.operation.name") === operation &&
        attributes.get("flue.submission.id") === submissionId,
    );

/**
 * The execute_tool spans of one submission. A browser-run call's span covers
 * the round trip of the whole batch the panel ran, not its own work.
 */
const toolCallSpansOf = (
  traceId: string,
  trace: OtlpTrace,
  submissionId: string,
): ToolCallSpan[] =>
  operationSpansOf(spansOf(trace), "execute_tool", submissionId).map(
    ({ span, attributes }) => ({
      traceId,
      turnId: stringAttribute(attributes, "flue.turn.id"),
      toolName: stringAttribute(attributes, "gen_ai.tool.name"),
      toolCallId: stringAttribute(attributes, "gen_ai.tool.call.id"),
      startedAt: isoFromNanoseconds(span.startTimeUnixNano),
      endedAt: isoFromNanoseconds(span.endTimeUnixNano),
      durationMs: millisecondsBetween(
        span.startTimeUnixNano,
        span.endTimeUnixNano,
      ),
      failed: span.status?.code === "STATUS_CODE_ERROR",
    }),
  );

/** The chat spans of one submission, each with the HTTP requests beneath it. */
const modelCallSpansOf = (
  traceId: string,
  trace: OtlpTrace,
  submissionId: string,
): ModelCallSpan[] => {
  const spans = spansOf(trace);
  return operationSpansOf(spans, "chat", submissionId)
    .map(({ span, attributes }) => {
      const finishReasons = attributes.get("gen_ai.response.finish_reasons");
      return {
        traceId,
        turnId: stringAttribute(attributes, "flue.turn.id"),
        provider: stringAttribute(attributes, "gen_ai.provider.name"),
        requestedModel: stringAttribute(attributes, "gen_ai.request.model"),
        startedAt: isoFromNanoseconds(span.startTimeUnixNano),
        durationMs: millisecondsBetween(
          span.startTimeUnixNano,
          span.endTimeUnixNano,
        ),
        failed: span.status?.code === "STATUS_CODE_ERROR",
        errorType: stringAttribute(attributes, "error.type"),
        finishReasons: Array.isArray(finishReasons)
          ? finishReasons.filter(
              (reason): reason is string => typeof reason === "string",
            )
          : [],
        httpRequests: spans
          .filter((child) => child.parentSpanId === span.spanId)
          .toSorted((left, right) =>
            BigInt(left.startTimeUnixNano) < BigInt(right.startTimeUnixNano)
              ? -1
              : 1,
          )
          .map((child) => ({
            statusCode: numberAttribute(
              attributesOf(child),
              "http.response.status_code",
            ),
            durationMs: millisecondsBetween(
              child.startTimeUnixNano,
              child.endTimeUnixNano,
            ),
          })),
      };
    })
    .toSorted((left, right) => left.startedAt.localeCompare(right.startedAt));
};

/**
 * Reads Brunch's chronology and idle-timeout lines from Loki and its
 * model-call spans from Tempo, through Grafana's datasource proxy, so one
 * URL and one token reach both.
 */
export const createGrafanaReader = (
  config: GrafanaConfig,
  fetchImpl: typeof fetch = fetch,
) => {
  const origin = new URL(config.url);
  if (
    config.token &&
    origin.protocol !== "https:" &&
    !loopbackHosts.has(origin.hostname)
  )
    throw new Error(
      `GRAFANA_TOKEN is only sent over HTTPS; ${origin.host} needs an https:// URL.`,
    );
  const base = config.url.replace(/\/$/, "");
  const get = async (path: string, query?: Record<string, string>) => {
    const url = new URL(`${base}${path}`);
    for (const [key, value] of Object.entries(query ?? {}))
      url.searchParams.set(key, value);
    const response = await fetchImpl(url, {
      headers: {
        accept: "application/json",
        ...(config.token ? { authorization: `Bearer ${config.token}` } : {}),
      },
    });
    if (!response.ok)
      throw new Error(
        `Grafana answered ${response.status} for ${url.pathname}`,
      );
    return (await response.json()) as unknown;
  };

  let datasources: Promise<Datasource[]> | undefined;
  const datasource = async (type: string) => {
    datasources ??= get("/api/datasources") as Promise<Datasource[]>;
    const found = (await datasources).find(
      (candidate) => candidate.type === type,
    );
    if (!found) throw new Error(`Grafana has no ${type} datasource.`);
    return found.uid;
  };

  const lokiLines = async (
    marker: string,
    window: TimeWindow,
    submissionId: string | undefined,
  ) => {
    const uid = await datasource("loki");
    const query = `{service_name=${quoted(config.service)}} |= ${quoted(marker)}${
      submissionId === undefined
        ? ""
        : ` | submissionId=${quoted(submissionId)}`
    }`;
    const body = (await get(
      `/api/datasources/proxy/uid/${uid}/loki/api/v1/query_range`,
      {
        query,
        start: nanoseconds(window.start),
        end: nanoseconds(window.end),
        limit: String(lokiLineLimit),
        direction: "backward",
      },
    )) as { data?: { result?: LokiStream[] } };
    const lines = (body.data?.result ?? []).flatMap(({ stream, values }) =>
      values.map(([at]) => ({ fields: stream, at: isoFromNanoseconds(at) })),
    );
    return { lines, truncated: lines.length >= lokiLineLimit };
  };

  /** Every line under `marker` in the window, each read by `toRecord`. */
  const notes = async <Note>(
    marker: string,
    window: TimeWindow,
    toRecord: (fields: Readonly<Record<string, unknown>>, at: string) => Note,
  ): Promise<ReadResult<Note>> => {
    const { lines, truncated } = await lokiLines(marker, window, undefined);
    return {
      records: lines.map(({ fields, at }) => toRecord(fields, at)),
      skipped: 0,
      truncated,
    };
  };

  return {
    /** Settled submissions in the window, newest first. */
    chronologies: async (
      window: TimeWindow,
      submissionId?: string,
    ): Promise<ReadResult<LoggedSubmissionChronology>> => {
      const { lines, truncated } = await lokiLines(
        chronologyMarker,
        window,
        submissionId,
      );
      const records = lines.flatMap(({ fields, at }) => {
        const chronology = toChronology(fields, at);
        return chronology === undefined ? [] : [chronology];
      });
      return {
        records: records.toSorted((left, right) =>
          (right.timestamp ?? "").localeCompare(left.timestamp ?? ""),
        ),
        skipped: lines.length - records.length,
        truncated,
      };
    },

    /** Every idle timeout in the window: one may name only its turn, so filtering by submission is left to the caller. */
    idleTimeouts: (
      window: TimeWindow,
    ): Promise<ReadResult<LoggedIdleTimeout>> =>
      notes(idleTimeoutMarker, window, toIdleTimeout),

    /** Every output-limit stop in the window; like idle timeouts, filtered by the caller. */
    outputLimits: (
      window: TimeWindow,
    ): Promise<ReadResult<LoggedOutputLimit>> =>
      notes(outputLimitMarker, window, toOutputLimit),

    /** A submission's model-call and tool spans, from the traces Tempo finds for it in the window. */
    spans: async (
      window: TimeWindow,
      submissionId: string,
    ): Promise<SubmissionSpans> => {
      const uid = await datasource("tempo");
      const search = (await get(
        `/api/datasources/proxy/uid/${uid}/api/search`,
        {
          q: `{resource.service.name=${quoted(config.service)} && span.flue.submission.id=${quoted(submissionId)}}`,
          start: String(Math.floor(window.start.getTime() / 1000)),
          end: String(Math.ceil(window.end.getTime() / 1000)),
          limit: String(tempoTraceLimit),
        },
      )) as { traces?: readonly { traceID: string }[] };
      const found = search.traces ?? [];
      const traces = await Promise.all(
        found.map(async ({ traceID }) => ({
          traceID,
          trace: (await get(
            `/api/datasources/proxy/uid/${uid}/api/v2/traces/${traceID}`,
          )) as OtlpTrace,
        })),
      );
      const byStart = (
        left: { readonly startedAt: string },
        right: { readonly startedAt: string },
      ) => left.startedAt.localeCompare(right.startedAt);
      return {
        modelCalls: traces
          .flatMap(({ traceID, trace }) =>
            modelCallSpansOf(traceID, trace, submissionId),
          )
          .toSorted(byStart),
        toolCalls: traces
          .flatMap(({ traceID, trace }) =>
            toolCallSpansOf(traceID, trace, submissionId),
          )
          .toSorted(byStart),
        skipped: 0,
        truncated: found.length >= tempoTraceLimit,
      };
    },
  };
};
