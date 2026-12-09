import type {
  ClayRoutineRunItem,
  RawRoutineRunResultItem,
  RawRoutineRunResultsPage,
} from "./client/types.js";

export type { ClayRoutineRunItem } from "./client/types.js";

const baseUrl = "https://api.clay.com/public/v0";

/** Attempts per request, counting the first, for the failures that are retried. */
const maxAttempts = 3;

/** How long a retried request waits when Clay doesn't say, doubled on each further attempt. */
const baseRetryDelayMs = 1_000;

/** The longest `Retry-After` the client waits out itself. Longer ones fail as `unavailable` for the caller to retry. */
const maxRetryDelayMs = 30_000;

const requestTimeoutMs = 30_000;

/** The most results Clay returns per page. */
const resultsPageSize = 100;

/**
 * What became of a Clay request that failed:
 * - `rejected`: Clay refused it, and sending it again would fail the same way, e.g. the API key or routine ID is wrong.
 * - `unavailable`: Clay didn't act on it, and sending it again later may work, e.g. Clay is rate limiting or down.
 * - `unknown`: Clay may have acted on it, or its reply couldn't be read. A submission that fails this way may have
 *   started a run, which Clay charges for, and submitting it again may start and charge for a second one.
 */
export type ClayRequestFailureOutcome = "rejected" | "unavailable" | "unknown";

export class ClayRequestError extends Error {
  override name = "ClayRequestError";

  readonly outcome: ClayRequestFailureOutcome;

  /** The HTTP status of Clay's reply, if it replied. */
  readonly status: number | undefined;

  constructor(
    outcome: ClayRequestFailureOutcome,
    message: string,
    options?: { status?: number; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.outcome = outcome;
    this.status = options?.status;
  }
}

/** One item of a routine run, matched to its input by the item ID the caller chose. */
export type ClayRoutineRunItemResult =
  | {
      status: "complete";
      /** Keyed by the routine's output names. Empty when the routine found nothing. */
      result: Record<string, unknown>;
    }
  | { status: "failed"; errorMessage: string };

export type ClayRoutineRunResults =
  | { status: "in_progress"; total: number; finished: number }
  | {
      status: "complete";
      total: number;
      /** Counts failed items too. */
      finished: number;
      /** By item ID, across every page of results. */
      items: Map<string, ClayRoutineRunItemResult>;
    };

export type ClayClient = {
  /**
   * Starts a run of a routine, which Clay charges for. Clay doesn't deduplicate runs, so this is never retried except
   * when Clay rate limits it, which means the run didn't start.
   *
   * @param routineId - e.g. `function:t_0tl34l4vNGV6s6b3bUB`, with its `function:` prefix
   * @throws {ClayRequestError} if the run wasn't started, or may not have been (`outcome: "unknown"`). A malformed
   *   routine ID is rejected without contacting Clay.
   */
  submitRoutineRun(
    routineId: string,
    items: ClayRoutineRunItem[],
  ): Promise<{ runId: string }>;
  /**
   * Reports a run's progress, or every item's result once it is complete.
   * Clay keeps results for about a day after a run.
   *
   * @throws {ClayRequestError} if the results couldn't be read
   */
  getRoutineRunResults(runId: string): Promise<ClayRoutineRunResults>;
};

/**
 * A routine ID with its `function:` prefix. Anything else is refused before a request is built, because the ID becomes
 * part of the URL path that carries the API key, and `/`, `?`, `#` or `.` in it could send the key to another endpoint.
 */
const routineIdPattern = /^function:[A-Za-z0-9_-]+$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const neverConnectedCodes = new Set(["EAI_AGAIN", "ECONNREFUSED", "ENOTFOUND"]);

/** Whether `error`, or an error that caused it, says no connection to Clay was made. */
const neverConnected = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (neverConnectedCodes.has(String((error as { code?: unknown }).code)) ||
    neverConnected((error as { cause?: unknown }).cause));

/** The wait Clay asks for in a `Retry-After` header, given in seconds or as an HTTP date. */
const parseRetryAfterMs = (header: string | null): number | undefined => {
  if (header === null) {
    return undefined;
  }
  const seconds = Number(header);
  if (header.trim() !== "" && Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1_000);
  }
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

type ClayReply = { status: number; body: unknown };

type AttemptResult =
  | { reply: ClayReply }
  /** `retryDelayMs` is how long to wait before sending the request again, absent if it mustn't be sent again. */
  | { error: ClayRequestError; retryDelayMs?: number };

const isRawResultItem = (value: unknown): value is RawRoutineRunResultItem =>
  isObject(value) &&
  typeof value.id === "string" &&
  typeof value.status === "string";

/**
 * A complete item keeps its result only if it is an object: an empty one is how a routine reports finding nothing, so
 * a missing or malformed result is reported as a failed item rather than as a miss.
 */
const toItemResult = (
  item: RawRoutineRunResultItem,
): ClayRoutineRunItemResult =>
  item.status === "complete"
    ? isObject(item.result)
      ? { status: "complete", result: item.result }
      : {
          status: "failed",
          errorMessage: `Clay reported the item as complete with ${
            item.result === undefined
              ? "no result"
              : `a result that isn't an object (${Array.isArray(item.result) ? "an array" : item.result === null ? "null" : `a ${typeof item.result}`})`
          }`,
        }
    : {
        status: "failed",
        errorMessage:
          isObject(item.error) &&
          typeof item.error.message === "string" &&
          item.error.message !== ""
            ? item.error.message
            : `Clay reported the item as ${JSON.stringify(item.status)} without saying why`,
      };

const malformedResults = (reason: string, status: number) =>
  new ClayRequestError(
    "unknown",
    `Clay replied to a request for routine run results with ${reason}`,
    { status },
  );

/** Checks a page of results has the fields the client reads, whose types the API docs promise. */
const readResultsPage = ({
  status,
  body,
}: ClayReply): RawRoutineRunResultsPage => {
  if (
    !isObject(body) ||
    typeof body.total !== "number" ||
    typeof body.finished !== "number"
  ) {
    throw malformedResults("an unexpected body", status);
  }

  const { total, finished, data, cursor } = body;

  if (body.status === "in_progress") {
    if (data !== undefined && !Array.isArray(data)) {
      throw malformedResults("unexpected items", status);
    }
    return { status: "in_progress", total, finished };
  }

  if (body.status !== "complete") {
    throw malformedResults(
      `the run status ${JSON.stringify(body.status)}`,
      status,
    );
  }

  if (!Array.isArray(data) || !data.every(isRawResultItem)) {
    throw malformedResults("unexpected items", status);
  }
  if (cursor !== undefined && typeof cursor !== "string") {
    throw malformedResults("an unexpected cursor", status);
  }

  return {
    status: "complete",
    total,
    finished,
    data,
    // Clay omits the cursor on the last page; an empty one can only mean the same.
    cursor: cursor === "" ? undefined : cursor,
  };
};

export const createClayClient = ({
  apiKey,
  fetch: fetchImpl = fetch,
}: {
  apiKey: string;
  /** Replaces the global `fetch`, e.g. in tests. */
  fetch?: typeof fetch;
}): ClayClient => {
  const attemptRequest = async (
    method: "GET" | "POST",
    path: string,
    body: unknown,
    attempt: number,
  ): Promise<AttemptResult> => {
    const isSubmission = method === "POST";
    const backoffMs = baseRetryDelayMs * 2 ** (attempt - 1);

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        // Reject redirects so native fetch never forwards `clay-api-key` to another origin.
        redirect: "error",
        headers: {
          accept: "application/json",
          "clay-api-key": apiKey,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      return {
        error: new ClayRequestError(
          // A submission that may have reached Clay may have started a run.
          isSubmission && !neverConnected(error) ? "unknown" : "unavailable",
          `Could not get a reply from Clay: ${errorMessage}`,
          { cause: error },
        ),
        retryDelayMs: isSubmission ? undefined : backoffMs,
      };
    }

    if (response.ok) {
      let rawText: string;
      try {
        rawText = await response.text();
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        return {
          error: new ClayRequestError(
            // Clay already answered 2xx, so a submission may have started a run.
            isSubmission ? "unknown" : "unavailable",
            `Could not read Clay's reply: ${errorMessage}`,
            { status: response.status, cause: error },
          ),
          retryDelayMs: isSubmission ? undefined : backoffMs,
        };
      }

      let replyBody: unknown;
      try {
        replyBody = JSON.parse(rawText);
      } catch {
        // Left undefined: a non-JSON reply falls through to shape checks.
      }

      return { reply: { status: response.status, body: replyBody } };
    }

    let replyBody: unknown;
    try {
      replyBody = JSON.parse(await response.text());
    } catch {
      // Best-effort: an unreadable or non-JSON error body still uses the HTTP status and headers.
    }

    const { status } = response;
    const clayMessage =
      isObject(replyBody) && typeof replyBody.message === "string"
        ? replyBody.message
        : response.statusText;
    const failure = (outcome: ClayRequestFailureOutcome) =>
      new ClayRequestError(
        outcome,
        clayMessage
          ? `Clay replied with HTTP ${status}: ${clayMessage}`
          : `Clay replied with HTTP ${status}`,
        { status },
      );

    if (status === 429) {
      // Clay rate limited the request before acting on it, so even a submission didn't start a run.
      const retryDelayMs =
        parseRetryAfterMs(response.headers.get("retry-after")) ?? backoffMs;
      return {
        error: failure("unavailable"),
        retryDelayMs:
          retryDelayMs <= maxRetryDelayMs ? retryDelayMs : undefined,
      };
    }
    if (status === 408 || status >= 500) {
      // A timeout, gateway error, or crash may come after a submission started a run.
      return isSubmission
        ? { error: failure("unknown") }
        : { error: failure("unavailable"), retryDelayMs: backoffMs };
    }
    return { error: failure("rejected") };
  };

  const send = async (
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<ClayReply> => {
    for (let attempt = 1; ; attempt++) {
      const result = await attemptRequest(method, path, body, attempt);
      if ("reply" in result) {
        return result.reply;
      }
      if (result.retryDelayMs === undefined || attempt >= maxAttempts) {
        throw result.error;
      }
      await sleep(result.retryDelayMs);
    }
  };

  return {
    submitRoutineRun: async (routineId, items) => {
      if (!routineIdPattern.test(routineId)) {
        throw new ClayRequestError(
          "rejected",
          "Not a Clay routine ID: expected `function:` followed by letters, digits, `_` or `-`",
        );
      }
      const { status, body } = await send(
        "POST",
        `/routines/${routineId}/run`,
        { items },
      );
      if (
        !isObject(body) ||
        typeof body.routine_run_id !== "string" ||
        body.routine_run_id === ""
      ) {
        throw new ClayRequestError(
          "unknown",
          "Clay accepted the routine run without saying its run ID",
          { status },
        );
      }
      return { runId: body.routine_run_id };
    },

    getRoutineRunResults: async (runId) => {
      const items = new Map<string, ClayRoutineRunItemResult>();
      const seenCursors = new Set<string>();
      let cursor: string | undefined;

      for (;;) {
        const query = new URLSearchParams({ limit: String(resultsPageSize) });
        if (cursor !== undefined) {
          query.set("cursor", cursor);
        }
        const reply = await send(
          "GET",
          `/routines/run/${encodeURIComponent(runId)}/results?${query.toString()}`,
        );
        const page = readResultsPage(reply);
        const { total, finished } = page;

        if (page.status === "in_progress") {
          if (cursor !== undefined) {
            throw malformedResults(
              "an in-progress run while paging its results",
              reply.status,
            );
          }
          // Items finished so far are left out: the run is read once it is complete.
          return { status: "in_progress", total, finished };
        }

        for (const item of page.data) {
          items.set(item.id, toItemResult(item));
        }
        if (page.cursor === undefined) {
          return { status: "complete", total, finished, items };
        }
        if (seenCursors.has(page.cursor)) {
          throw malformedResults("the same results cursor twice", reply.status);
        }
        seenCursors.add(page.cursor);
        cursor = page.cursor;
      }
    },
  };
};
