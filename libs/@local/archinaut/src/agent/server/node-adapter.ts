/**
 * Node's `http` request and response to the Web `Request` and `Response` the
 * handler speaks, so one handler serves under Vite's middleware and under a
 * plain `node:http` server alike. The response body is piped as it streams.
 */

import { Readable } from "node:stream";

import type { IncomingMessage, ServerResponse } from "node:http";

export const toRequest = (incoming: IncomingMessage): Request => {
  const controller = new AbortController();
  incoming.once("close", () => {
    if (!incoming.complete) {
      controller.abort();
    }
  });
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (Array.isArray(value)) {
      for (const each of value) {
        headers.append(name, each);
      }
    } else if (value !== undefined) {
      headers.set(name, value);
    }
  }
  const hasBody = incoming.method !== "GET" && incoming.method !== "HEAD";
  return new Request(
    `http://${incoming.headers.host ?? "localhost"}${incoming.url ?? "/"}`,
    {
      method: incoming.method,
      headers,
      signal: controller.signal,
      ...(hasBody
        ? {
            body: Readable.toWeb(incoming) as ReadableStream<Uint8Array>,
            duplex: "half",
          }
        : {}),
    } as RequestInit,
  );
};

export const sendResponse = async (
  response: Response,
  outgoing: ServerResponse,
): Promise<void> => {
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body === null) {
    outgoing.end();
    return;
  }
  const reader = response.body.getReader();
  outgoing.once("close", () => {
    void reader.cancel();
  });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    outgoing.write(value);
  }
  outgoing.end();
};

/** Connect-style middleware for Vite: the handler's prefix goes to the handler, the rest to `next`. */
export const nodeMiddleware =
  (prefix: string, handler: (request: Request) => Promise<Response>) =>
  (
    incoming: IncomingMessage,
    outgoing: ServerResponse,
    next: () => void,
  ): void => {
    if (!(incoming.url ?? "").startsWith(prefix)) {
      next();
      return;
    }
    void handler(toRequest(incoming))
      .then((response) => sendResponse(response, outgoing))
      .catch(() => {
        if (!outgoing.headersSent) {
          outgoing.writeHead(500);
        }
        outgoing.end();
      });
  };
