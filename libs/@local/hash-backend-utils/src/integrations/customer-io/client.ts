/**
 * Reads people from Customer.io's App API, and updates them with its Track API, with the private key a user connected
 * under Settings > Integrations.
 */
import { randomInt } from "node:crypto";

import { customerIoAppApiHosts } from "../customer-io-integration.js";

import type { CustomerIoConnection } from "../customer-io-integration.js";
import type { CustomerIoRegion } from "@local/hash-isomorphic-utils/customer-io-integration";
import type { PersonAttributes } from "@local/hash-isomorphic-utils/flows/person-attributes";
import type {
  PersonCondition,
  PersonFilter,
} from "@local/hash-isomorphic-utils/flows/person-filter";

/**
 * The host of the Track API, which updates people, in each region. Only Update person writes, so the connection, which
 * only reads, doesn't list it.
 */
const customerIoTrackApiHosts = {
  eu: "https://track-eu.customer.io",
  us: "https://track.customer.io",
} as const satisfies Record<CustomerIoRegion, string>;

/**
 * Attempts per request, counting the first. A rate limited, failed or unanswered request is sent again: a read, or an
 * update, which carries the time it was made, so Customer.io keeps one saved value however often it's sent. A For each
 * step can read many people at once, beyond the App API's 10 requests a second.
 */
const maxAttempts = 5;

/** How long a retried request waits when Customer.io doesn't say, doubled on each further attempt. */
const baseRetryDelayMs = 1_000;

/**
 * Up to this much is added at random to each wait, so that requests that were rate limited together aren't all sent
 * again in the same second.
 */
const retryJitterMs = 1_000;

/** The longest `Retry-After` the client waits out. A longer one fails the request as `unavailable`. */
const maxRetryDelayMs = 30_000;

const requestTimeoutMs = 30_000;

/**
 * What became of a request that failed:
 * - `rejected`: Customer.io refused it, and sending it again would fail the same way, e.g. the key can't read people.
 * - `unavailable`: Customer.io didn't answer it, even after retries, e.g. it is rate limiting or down.
 * - `unexpected`: Customer.io answered with a reply the client can't read.
 */
type CustomerIoRequestFailureOutcome =
  | "rejected"
  | "unavailable"
  | "unexpected";

export class CustomerIoRequestError extends Error {
  override name = "CustomerIoRequestError";

  readonly outcome: CustomerIoRequestFailureOutcome;

  /** The HTTP status of Customer.io's reply, if it replied. */
  readonly status: number | undefined;

  constructor(
    outcome: CustomerIoRequestFailureOutcome,
    message: string,
    options?: { status?: number; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.outcome = outcome;
    this.status = options?.status;
  }
}

/** A person as Get person returns them. Attribute values are as Customer.io stores them, which is mostly as text. */
type CustomerIoPerson = {
  email?: string;
  unsubscribed?: boolean;
  attributes: Record<string, unknown>;
};

export type CustomerIoClient = {
  /**
   * The Customer.io IDs of the first people who match the filter, up to `limit`, and whether more match.
   *
   * @throws {CustomerIoRequestError}
   */
  searchPeople(params: {
    filter: PersonFilter;
    limit: number;
  }): Promise<{ cioIds: string[]; hasMore: boolean }>;
  /**
   * A person by their Customer.io ID, or `null` if no person has it.
   *
   * @throws {CustomerIoRequestError} also for an ID Customer.io rejects
   */
  getPerson(cioId: string): Promise<CustomerIoPerson | null>;
  /**
   * Saves attributes to an existing person, by their Customer.io ID, leaving their others as they are. Never creates a
   * person: Customer.io accepts an update to one who doesn't exist, and saves nothing.
   *
   * @throws {CustomerIoRequestError} also for an ID Customer.io rejects
   */
  updatePerson(params: {
    cioId: string;
    attributes: PersonAttributes;
    /**
     * When the update was made, in Unix seconds, which Customer.io orders updates to the same attribute by. Give the
     * same time when sending the same update again.
     */
    timestamp: number;
  }): Promise<void>;
};

/**
 * Whether a value can be a Customer.io ID (`cio_id`), which is letters and digits. Anything else is refused before a
 * request is built, as the ID becomes part of the URL path that carries the private key.
 */
export const isCustomerIoId = (value: string) => /^[A-Za-z0-9]+$/.test(value);

/**
 * One condition in the App API's filter language: `eq` and `exists` on attributes, membership of segments, and `not`
 * for the negated operators. A person without the attribute matches `not` of either attribute operator.
 */
const toCustomerIoCondition = (condition: PersonCondition): object => {
  switch (condition.operator) {
    case "equals":
    case "notEquals": {
      const match = {
        attribute: {
          field: condition.attribute,
          operator: "eq",
          value: condition.value,
        },
      };
      return condition.operator === "equals" ? match : { not: match };
    }
    case "exists":
    case "notExists": {
      const match = {
        attribute: { field: condition.attribute, operator: "exists" },
      };
      return condition.operator === "exists" ? match : { not: match };
    }
    case "inSegment":
    case "notInSegment": {
      const match = { segment: { id: condition.segmentId } };
      return condition.operator === "inSegment" ? match : { not: match };
    }
  }
};

/** The App API's filter for a person filter: its conditions in one `and` or `or` group. */
const toCustomerIoFilter = ({ match, conditions }: PersonFilter) => ({
  [match === "all" ? "and" : "or"]: conditions.map(toCustomerIoCondition),
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The wait Customer.io asks for in a `Retry-After` header, given in seconds or as an HTTP date. */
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

const waitForRetry = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    let timer: ReturnType<typeof setTimeout>;
    const cancel = () => {
      clearTimeout(timer);
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new Error("Customer.io request cancelled"),
      );
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    signal?.addEventListener("abort", cancel, { once: true });
  });

type Reply = { status: number; body: unknown };

type AttemptResult =
  | { reply: Reply }
  /** `retryDelayMs` is how long to wait before sending the request again, absent if it mustn't be sent again. */
  | { error: CustomerIoRequestError; retryDelayMs?: number };

const unexpectedReply = (reason: string, status: number) =>
  new CustomerIoRequestError(
    "unexpected",
    `Customer.io replied with ${reason}`,
    { status },
  );

export const createCustomerIoClient = ({
  privateKey,
  workspace,
  fetch: fetchImpl = fetch,
  signal,
}: CustomerIoConnection & {
  /** Replaces the global `fetch`, e.g. in tests. */
  fetch?: typeof fetch;
  signal?: AbortSignal;
}): CustomerIoClient => {
  const appHost = customerIoAppApiHosts[workspace.region];
  const trackHost = customerIoTrackApiHosts[workspace.region];

  const attemptRequest = async (
    method: "GET" | "POST" | "PUT",
    url: string,
    body: unknown,
    attempt: number,
  ): Promise<AttemptResult> => {
    const backoffMs = baseRetryDelayMs * 2 ** (attempt - 1);

    let response: Response;
    let text: string;
    try {
      response = await fetchImpl(url, {
        method,
        /* Rejects redirects, so the private key is never sent to another origin. */
        redirect: "error",
        headers: {
          accept: "application/json",
          authorization: `Bearer ${privateKey}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)])
          : AbortSignal.timeout(requestTimeoutMs),
      });
      text = await response.text().catch((error: unknown) => {
        if (response.ok) {
          throw error;
        }
        return "";
      });
    } catch (error) {
      signal?.throwIfAborted();
      return {
        error: new CustomerIoRequestError(
          "unavailable",
          `Couldn't get a reply from Customer.io: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        ),
        retryDelayMs: backoffMs,
      };
    }

    let replyBody: unknown;
    try {
      replyBody = JSON.parse(text);
    } catch {
      /* Left undefined: an unreadable reply is judged by its status, and a successful one by its shape. */
    }

    const { status } = response;

    if (response.ok) {
      return { reply: { status, body: replyBody } };
    }

    /* Customer.io's error replies are `{ errors: [{ detail }] }` or `{ meta: { error } }`. */
    const detail =
      isObject(replyBody) &&
      Array.isArray(replyBody.errors) &&
      isObject(replyBody.errors[0]) &&
      typeof replyBody.errors[0].detail === "string"
        ? replyBody.errors[0].detail
        : isObject(replyBody) &&
            isObject(replyBody.meta) &&
            typeof replyBody.meta.error === "string"
          ? replyBody.meta.error
          : response.statusText;
    const failure = (outcome: CustomerIoRequestFailureOutcome) =>
      new CustomerIoRequestError(
        outcome,
        detail
          ? `Customer.io replied with HTTP ${status}: ${detail}`
          : `Customer.io replied with HTTP ${status}`,
        { status },
      );

    if (status === 429) {
      const retryAfterMs = parseRetryAfterMs(
        response.headers.get("retry-after"),
      );
      const retryDelayMs = retryAfterMs ?? backoffMs;
      return {
        error: failure("unavailable"),
        retryDelayMs:
          retryDelayMs <= maxRetryDelayMs ? retryDelayMs : undefined,
      };
    }
    if (status === 408 || status >= 500) {
      return { error: failure("unavailable"), retryDelayMs: backoffMs };
    }
    return { error: failure("rejected") };
  };

  const send = async (
    method: "GET" | "POST" | "PUT",
    url: string,
    body?: unknown,
  ): Promise<Reply> => {
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      const result = await attemptRequest(method, url, body, attempt);
      if ("reply" in result) {
        return result.reply;
      }
      if (result.retryDelayMs === undefined || attempt >= maxAttempts) {
        throw result.error;
      }
      await waitForRetry(
        result.retryDelayMs + randomInt(retryJitterMs),
        signal,
      );
    }
  };

  return {
    searchPeople: async ({ filter, limit }) => {
      const { status, body } = await send(
        "POST",
        `${appHost}/v1/customers?${new URLSearchParams({ limit: String(limit) }).toString()}`,
        { filter: toCustomerIoFilter(filter) },
      );

      if (!isObject(body) || !Array.isArray(body.identifiers)) {
        throw unexpectedReply("search results without identifiers", status);
      }

      const cioIds = body.identifiers.map((identifier: unknown) => {
        const rawId = isObject(identifier) ? identifier.cio_id : undefined;
        const id =
          typeof rawId === "string" ||
          (typeof rawId === "number" && Number.isSafeInteger(rawId))
            ? String(rawId)
            : "";
        if (!isCustomerIoId(id)) {
          throw unexpectedReply(
            "a person without a valid Customer.io ID",
            status,
          );
        }
        return id;
      });

      return {
        cioIds,
        /* Customer.io gives a cursor for the next page when there is one, and an empty one or none on the last. */
        hasMore: typeof body.next === "string" && body.next !== "",
      };
    },

    getPerson: async (cioId) => {
      if (!isCustomerIoId(cioId)) {
        throw new CustomerIoRequestError(
          "rejected",
          "Not a Customer.io ID: a cio_id is letters and digits",
        );
      }

      let reply: Reply;
      try {
        reply = await send(
          "GET",
          `${appHost}/v1/customers/${cioId}/attributes?id_type=cio_id`,
        );
      } catch (error) {
        if (error instanceof CustomerIoRequestError && error.status === 404) {
          return null;
        }
        throw error;
      }

      const { status, body } = reply;
      const customer = isObject(body) ? body.customer : undefined;

      if (!isObject(customer) || !isObject(customer.attributes)) {
        throw unexpectedReply("a person without attributes", status);
      }

      const { attributes, identifiers, unsubscribed } = customer;
      const email =
        (isObject(identifiers) ? identifiers.email : undefined) ??
        attributes.email;

      return {
        email: typeof email === "string" && email !== "" ? email : undefined,
        unsubscribed:
          typeof unsubscribed === "boolean" ? unsubscribed : undefined,
        attributes,
      };
    },

    updatePerson: async ({ cioId, attributes, timestamp }) => {
      if (!isCustomerIoId(cioId)) {
        throw new CustomerIoRequestError(
          "rejected",
          "Not a Customer.io ID: a cio_id is letters and digits",
        );
      }

      /*
       * `cio_` marks the identifier as a Customer.io ID, and `_update` stops Customer.io creating a person who doesn't
       * exist. Attributes come first, so that a reserved name the step should have refused can't replace either.
       */
      await send("PUT", `${trackHost}/api/v1/customers/cio_${cioId}`, {
        ...attributes,
        _update: true,
        _timestamp: timestamp,
      });
    },
  };
};
