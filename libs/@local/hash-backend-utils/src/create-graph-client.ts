import { AsyncLocalStorage } from "node:async_hooks";

import { Agent } from "undici";

import { getGraph } from "@local/hash-graph-client";
import {
  convertHttpCodeToStatusCode,
  isStatus,
  StatusCode,
} from "@local/status";

import { getRequiredEnv } from "./environment.js";

import type { Logger } from "./logger.js";
import type { GraphApi } from "@local/hash-graph-client";
import type { Status } from "@local/status";
import type { IncomingMessage } from "node:http";

type ForwardedHeaders = Record<
  "cf-connecting-ip" | "request-id" | "user-agent" | "x-forwarded-for",
  string | undefined
>;

const forwardedHeaders = new AsyncLocalStorage<ForwardedHeaders>();

const joinHeaderValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value.join(", ") : value;

/**
 * Runs `callback` so that every Graph request sent while it runs carries the client headers of
 * `request` and `requestId`.
 *
 * `CF-Connecting-IP` and `User-Agent` cross unchanged, and the address of the connection is
 * appended to `X-Forwarded-For`, as a proxy in front of the Graph passes them on. The Graph reads
 * the client from them as it does for a client calling it directly. A client without a
 * `User-Agent` gets an empty one, which keeps `fetch` from sending its own in its place.
 * `Request-Id` carries `requestId`. A Graph request sent outside of `callback` carries none of
 * them.
 */
export const forwardClientToGraph = <T>(
  request: IncomingMessage,
  requestId: string,
  callback: () => T,
): T => {
  const forwardedFor = [
    joinHeaderValue(request.headers["x-forwarded-for"]),
    request.socket.remoteAddress,
  ]
    .filter((entry) => entry !== undefined && entry !== "")
    .join(", ");

  return forwardedHeaders.run(
    {
      "cf-connecting-ip": joinHeaderValue(request.headers["cf-connecting-ip"]),
      "request-id": requestId,
      "user-agent": request.headers["user-agent"] ?? "",
      "x-forwarded-for": forwardedFor === "" ? undefined : forwardedFor,
    },
    callback,
  );
};

const dispatcher = new Agent({
  connections: 128,
  keepAliveTimeout: 30 * 1000, // ms
  headersTimeout: 60 * 1000, // ms
  bodyTimeout: 60 * 1000, // ms
});

type GraphStatus = Status<Record<string, unknown>>;

class GraphApiError extends Error {
  status: GraphStatus;

  constructor(status: GraphStatus, message = status.message) {
    super(message);
    this.status = status;
  }
}

export const isGraphConflict = (error: unknown) =>
  error instanceof GraphApiError && error.status.code === StatusCode.Aborted;

/**
 * Builds the error for a non-2xx response. The Graph answers with a `Status`
 * as JSON; any other body (e.g. a plain-text rejection) is wrapped in one.
 */
const graphApiErrorFromResponse = (httpStatus: number, body: string) => {
  try {
    const parsed: unknown = JSON.parse(body);
    if (isStatus(parsed)) {
      return new GraphApiError(parsed);
    }
  } catch {
    // Not JSON, so not a `Status`.
  }

  return new GraphApiError(
    {
      message: body,
      code: convertHttpCodeToStatusCode(httpStatus),
      contents: [{ reason: "UNKNOWN", domain: "HASH Graph", metadata: {} }],
    },
    `Error from Graph API: ${body}`,
  );
};

export const createGraphClient = (
  _logger: Logger,
  { host, port }: { host: string; port: number },
): GraphApi => {
  const basePath = `http://${host}:${port}`;
  // The Graph only honors `X-Authenticated-User-Actor-Id` next to this credential.
  const authorization = `HASH-Service ${getRequiredEnv("HASH_GRAPH_SERVICE_SECRET")}`;

  const graphFetch: typeof fetch = async (path, init) => {
    if (typeof path !== "string") {
      throw new TypeError("Graph API request path should be a string");
    }

    const headers = new Headers(init?.headers);
    for (const [name, value] of Object.entries(
      forwardedHeaders.getStore() ?? {},
    )) {
      if (value !== undefined) {
        headers.set(name, value);
      }
    }
    headers.set("Authorization", authorization);

    // Node's `fetch` takes an undici `dispatcher`, which the DOM `RequestInit` type lacks.
    const requestInit: RequestInit & { dispatcher: Agent } = {
      ...init,
      headers,
      dispatcher,
    };

    const response = await fetch(`${basePath}${path}`, requestInit).catch(
      (error: unknown) => {
        // `fetch` rejects with a bare "fetch failed"; its cause says why.
        const reason =
          error instanceof Error && error.cause instanceof Error
            ? error.cause
            : error;
        throw new Error(
          `No response from Graph API at ${basePath}: ${reason instanceof Error ? reason.message : String(reason)}`,
          { cause: error },
        );
      },
    );

    if (!response.ok) {
      throw graphApiErrorFromResponse(response.status, await response.text());
    }

    return response;
  };

  return getGraph(graphFetch);
};
