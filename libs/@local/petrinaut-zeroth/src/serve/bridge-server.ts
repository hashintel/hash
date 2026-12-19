import { createServer, type IncomingMessage, type Server } from "node:http";

import {
  parseZerothRequest,
  zerothBridgePath,
  zerothCompileCapability,
  zerothHelloPath,
  zerothRequestPath,
  type ZerothHello,
  type ZerothRequest,
  type ZerothResponse,
} from "../protocol";
import { renderBridgePage } from "./bridge-page";

export type BridgeServerConfig = {
  /** The port the server is reached on, as the browser writes it in `Host`. */
  port: number;
  /** The page origins that may open the bridge window. */
  allowedOrigins: readonly string[];
  hello: ZerothHello;
  /** Answers a request the bridge window relays from the page. */
  answer: (request: ZerothRequest) => ZerothResponse;
};

/** The parts of a request the server reads. */
export type BridgeRequest = {
  method: string;
  /** The path and query, as on the request line. */
  url: string;
  host: string | undefined;
  /** The `Origin` header, which browsers send with every POST. */
  origin?: string;
  contentType?: string;
  /** The body of a POST, or `null` when it was larger than {@link maxBodyBytes}. */
  body?: string | null;
};

export type BridgeResponse = {
  status: number;
  contentType: string;
  body: string;
};

/** The largest request body the server reads. A net of thousands of nodes is well under it. */
export const maxBodyBytes = 8 * 1024 * 1024;

const text = (status: number, body: string): BridgeResponse => ({
  status,
  contentType: "text/plain; charset=utf-8",
  body: `${body}\n`,
});

const json = (status: number, body: unknown): BridgeResponse => ({
  status,
  contentType: "application/json; charset=utf-8",
  body: JSON.stringify(body),
});

const refusal = (status: number, message: string): BridgeResponse =>
  json(status, { ok: false, message } satisfies ZerothResponse);

/** The routes that take a request, each the path of one request kind. */
const requestPaths: readonly string[] = [
  zerothRequestPath(zerothCompileCapability),
];

/**
 * Answers a request the bridge window posts for the page.
 *
 * Only the bridge window may post: a browser names the posting page in
 * `Origin`, and a JSON body makes a page of another origin ask for a
 * permission the server never grants.
 */
const respondToPost = (
  request: BridgeRequest,
  ownOrigins: readonly string[],
  config: BridgeServerConfig,
): BridgeResponse => {
  if (request.origin !== undefined && !ownOrigins.includes(request.origin)) {
    return refusal(403, "Only the bridge window may post to this server.");
  }
  if (!(request.contentType ?? "").startsWith("application/json")) {
    return refusal(415, "The body has to be JSON.");
  }
  if (request.body === null) {
    return refusal(413, "The net is too large for the Zeroth CLI to read.");
  }
  let body: unknown;
  try {
    body = JSON.parse(request.body ?? "");
  } catch {
    return refusal(400, "The body is not JSON.");
  }
  const parsed = parseZerothRequest(body);
  const { pathname } = new URL(request.url, ownOrigins[0]);
  if (!parsed || zerothRequestPath(parsed.kind) !== pathname) {
    return refusal(400, "The body is not a request of this route.");
  }
  return json(200, config.answer(parsed));
};

/**
 * Answers one request.
 *
 * `Host` has to name the loopback address: a page that points its own domain
 * at 127.0.0.1 then reaches nothing. No answer carries a CORS header, so only
 * the bridge window, on the server's own origin, can read one.
 */
export const respondToBridgeRequest = (
  request: BridgeRequest,
  config: BridgeServerConfig,
): BridgeResponse => {
  const loopbackHosts = [
    `127.0.0.1:${config.port}`,
    `localhost:${config.port}`,
  ];
  if (request.host === undefined || !loopbackHosts.includes(request.host)) {
    return text(403, "This server answers on 127.0.0.1 only.");
  }

  const url = new URL(request.url, `http://${request.host}`);
  if (requestPaths.includes(url.pathname)) {
    return request.method === "POST"
      ? respondToPost(
          request,
          loopbackHosts.map((host) => `http://${host}`),
          config,
        )
      : text(405, "Only POST is supported here.");
  }
  if (request.method !== "GET") {
    return text(405, "Only GET is supported here.");
  }
  if (url.pathname === zerothHelloPath) {
    return json(200, config.hello);
  }
  if (url.pathname === zerothBridgePath) {
    const pageOrigin = url.searchParams.get("origin");
    if (pageOrigin === null || !config.allowedOrigins.includes(pageOrigin)) {
      return text(
        403,
        `The page origin ${pageOrigin ?? "(none)"} may not open the bridge. Start the CLI with --allow-origin to add it.`,
      );
    }
    return {
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: renderBridgePage(pageOrigin),
    };
  }
  return text(404, "Not found.");
};

/** The body of `request` as text, or `null` once it passes {@link maxBodyBytes}. */
const readBody = async (request: IncomingMessage): Promise<string | null> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = chunk as Buffer;
    size += bytes.length;
    if (size > maxBodyBytes) {
      return null;
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString("utf8");
};

/** The HTTP server around {@link respondToBridgeRequest}. The caller listens and closes. */
export const createBridgeServer = (config: BridgeServerConfig): Server =>
  createServer((request, response) => {
    void (async () => {
      const { status, contentType, body } = respondToBridgeRequest(
        {
          method: request.method ?? "GET",
          url: request.url ?? "/",
          host: request.headers.host,
          origin: request.headers.origin,
          contentType: request.headers["content-type"],
          body: request.method === "POST" ? await readBody(request) : undefined,
        },
        config,
      );
      response.writeHead(status, {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        // A body cut short at the size limit leaves bytes unread on the socket.
        ...(status === 413 ? { Connection: "close" } : {}),
      });
      response.end(body);
    })();
  });
