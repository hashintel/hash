/**
 * Serve a fetch handler (a Hono app's `fetch`) on Node's `http`. The app
 * declares no Node adapter package, and its requests are small JSON bodies,
 * so a request body is read whole, up to `maxBodyBytes`: a body that declares
 * or reaches more is answered 413 (`refuseTooLarge`) before any of it is held
 * past the limit, and the handler never sees it. A request `refuseUnread`
 * refuses, from its headers alone, is answered before any of its body is read. A response body streams,
 * chunk by chunk, no faster than the client reads it, and a client that
 * disconnects cancels it, which is no error.
 *
 * A request's URL names the listener, so nothing a client sends in `Host`
 * reaches it; behind a trusted proxy (`trustProxy`) it names the `Host` and
 * `X-Forwarded-Proto` the proxy forwards. A handler that throws is answered
 * 500 with no detail, and its error is told to `onError`.
 *
 * With `loopbackHostOnly`, a request whose `Host` is not the listener's own
 * loopback authority (`localhost`, `127.0.0.1` or `[::1]` at its port) is
 * answered 421 before its body is read, and the handler never sees it: a page
 * whose name a DNS rebind points at loopback cannot use the listener as its
 * own origin.
 */
import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";

import type { AddressInfo } from "node:net";

export type FetchHandler = (request: Request) => Response | Promise<Response>;

/** The largest request body served when none is given, as Brunch's HASH route allows. */
export const defaultMaxBodyBytes = 16 * 1024 * 1024;

const tooLarge = "too-large";

/** The body, whole; `tooLarge` as soon as it declares or reaches more than `maxBytes`, reading no further. */
const readBody = (
  request: IncomingMessage,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | typeof tooLarge> => {
  const declared = Number(request.headers["content-length"]);
  if (Number.isFinite(declared) && declared > maxBytes)
    return Promise.resolve(tooLarge);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const stop = () => {
      request.off("data", onData);
      request.off("end", onEnd);
      request.off("error", onError);
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        stop();
        request.pause();
        resolve(tooLarge);
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      stop();
      resolve(new Uint8Array(Buffer.concat(chunks)));
    };
    const onError = (error: Error) => {
      stop();
      reject(error);
    };
    request.on("data", onData);
    request.once("end", onEnd);
    request.once("error", onError);
  });
};

/** The request without its body, which a refusal before reading is given. */
const bodilessRequest = (
  request: IncomingMessage,
  origin: string,
  signal: AbortSignal,
) => {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value])
      headers.append(name, item);
  }
  return new Request(new URL(request.url ?? "/", origin), {
    method: request.method ?? "GET",
    headers,
    signal,
  });
};

/** `bodiless` with the body `incoming` sends, read whole; `tooLarge` for a body over the limit. */
const withBody = async (
  bodiless: Request,
  incoming: IncomingMessage,
  maxBodyBytes: number,
): Promise<Request | typeof tooLarge> => {
  if (bodiless.method === "GET" || bodiless.method === "HEAD") return bodiless;
  const body = await readBody(incoming, maxBodyBytes);
  return body === tooLarge
    ? tooLarge
    : new Request(bodiless, { method: bodiless.method, body });
};

/** The 413 a body over the limit gets when the server names no other. */
const defaultTooLargeResponse = () =>
  Response.json({ error: "request too large" }, { status: 413 });

/** Answer `response` to a request refused before its body is read, and close the connection, so the rest of the body is never read. */
const writeRefusal = async (
  response: Response,
  incoming: IncomingMessage,
  outgoing: ServerResponse,
) => {
  const body = Buffer.from(await response.arrayBuffer());
  outgoing.writeHead(response.status, response.statusText, {
    ...Object.fromEntries(response.headers),
    connection: "close",
  });
  outgoing.end(body, () => {
    incoming.destroy();
  });
};

const writeResponse = async (
  response: Response,
  outgoing: ServerResponse,
  signal: AbortSignal,
): Promise<void> => {
  // Named: without DOM types, Node's `Response.body` reads `any` chunks.
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined =
    response.body?.getReader();
  const disconnected = () => signal.aborted || outgoing.destroyed;
  const cancel = () => {
    void reader?.cancel().catch(() => {});
  };
  const onClose = () => {
    if (!outgoing.writableFinished) cancel();
  };
  outgoing.once("close", onClose);
  try {
    if (disconnected()) return;
    outgoing.writeHead(
      response.status,
      response.statusText,
      Object.fromEntries(response.headers),
    );
    if (reader !== undefined) {
      while (!disconnected()) {
        // Each read depends on the one before.
        // eslint-disable-next-line no-await-in-loop
        const { done, value } = await reader.read();
        if (done || disconnected()) break;
        if (!outgoing.write(value) && !disconnected()) {
          // Avoid leaving a drain listener on a socket that closes while full.
          // eslint-disable-next-line no-await-in-loop
          const drained = await once(outgoing, "drain", { signal }).then(
            () => true,
            (error: unknown) => {
              // A client that leaves while the socket is full ends the stream; it is no error.
              if (disconnected()) return false;
              throw error;
            },
          );
          if (!drained) break;
        }
      }
    }
    if (!disconnected()) outgoing.end();
  } finally {
    outgoing.off("close", onClose);
    cancel();
    reader?.releaseLock();
  }
};

/** The `Host` values naming loopback at `port`; without a port only at HTTP's default. */
const loopbackAuthorities = (port: number): ReadonlySet<string> =>
  new Set(
    ["localhost", "127.0.0.1", "[::1]"].flatMap((host) =>
      port === 80 ? [host, `${host}:${port}`] : [`${host}:${port}`],
    ),
  );

/** Answer 421 and close the connection, so the request's body is never read. */
const refuseMisdirected = (
  incoming: IncomingMessage,
  outgoing: ServerResponse,
) => {
  outgoing.writeHead(421, {
    "content-type": "text/plain",
    connection: "close",
  });
  outgoing.end("Misdirected Request", () => {
    incoming.destroy();
  });
};

export type ServeNodeOptions = {
  /** 0 listens on any free port. */
  readonly port: number;
  /** Loopback when absent. */
  readonly hostname?: string;
  /** The largest request body served; `defaultMaxBodyBytes` when absent. */
  readonly maxBodyBytes?: number;
  /**
   * The answer to a body over the limit, given the request without its body,
   * such as a 413 with the server's CORS headers, so a page can read it; a
   * JSON 413 when absent. The connection closes after it either way.
   */
  readonly refuseTooLarge?: (request: Request) => Response | Promise<Response>;
  /**
   * The answer to a request before its body is read, given the request
   * without its body, such as a 415 for a body of a type the server never
   * reads; `undefined` to read the body and serve the request. The
   * connection closes after a refusal, as after a 413. None is refused when
   * absent.
   */
  readonly refuseUnread?: (
    request: Request,
  ) => Response | undefined | Promise<Response | undefined>;
  /**
   * Whether a proxy in front sets `Host` and `X-Forwarded-Proto`, so a
   * request's URL may name them. Off, the URL names the listener.
   */
  readonly trustProxy?: boolean;
  /** Refuse a request whose `Host` is not loopback at the bound port; off when absent. */
  readonly loopbackHostOnly?: boolean;
  /** Told each error a handler threw; its answer is a 500 that names none of it. */
  readonly onError?: (error: unknown) => void;
};

/** A URL's host for `hostname`, an IPv6 address in brackets. */
const urlHost = (hostname: string) =>
  hostname.includes(":") ? `[${hostname}]` : hostname;

/** Listen on `port` and serve `handler`; resolves once listening. */
export const serveNode = async (
  handler: FetchHandler,
  {
    port,
    hostname = "127.0.0.1",
    maxBodyBytes = defaultMaxBodyBytes,
    refuseTooLarge = defaultTooLargeResponse,
    refuseUnread,
    trustProxy = false,
    loopbackHostOnly = false,
    onError,
  }: ServeNodeOptions,
) => {
  /** Set once listening, before any request arrives. */
  let listenerOrigin = "";
  /** Set once listening, before any request arrives. */
  let allowedHosts: ReadonlySet<string> = new Set();
  const originOf = (incoming: IncomingMessage) => {
    if (!trustProxy || incoming.headers.host === undefined)
      return listenerOrigin;
    const protocol =
      incoming.headers["x-forwarded-proto"] === "https" ? "https" : "http";
    return `${protocol}://${incoming.headers.host}`;
  };
  const server = createServer((incoming, outgoing) => {
    if (
      loopbackHostOnly &&
      !allowedHosts.has(incoming.headers.host?.toLowerCase() ?? "")
    ) {
      refuseMisdirected(incoming, outgoing);
      return;
    }
    const aborted = new AbortController();
    outgoing.on("close", () => {
      if (!outgoing.writableFinished) aborted.abort();
    });
    void (async () => {
      const bodiless = bodilessRequest(
        incoming,
        originOf(incoming),
        aborted.signal,
      );
      const refusal = await refuseUnread?.(bodiless);
      if (refusal !== undefined) {
        await writeRefusal(refusal, incoming, outgoing);
        return;
      }
      const request = await withBody(bodiless, incoming, maxBodyBytes);
      if (request === tooLarge) {
        await writeRefusal(await refuseTooLarge(bodiless), incoming, outgoing);
        return;
      }
      await writeResponse(await handler(request), outgoing, aborted.signal);
    })().catch((error: unknown) => {
      onError?.(error);
      if (outgoing.destroyed) return;
      if (!outgoing.headersSent) {
        outgoing.writeHead(500, { "content-type": "text/plain" });
        outgoing.end("Internal Server Error");
      } else {
        outgoing.destroy(error instanceof Error ? error : undefined);
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, hostname, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const { address, port: boundPort } = server.address() as AddressInfo;
  listenerOrigin = `http://${urlHost(hostname)}:${boundPort}`;
  allowedHosts = loopbackAuthorities(boundPort);
  return {
    address,
    port: boundPort,
    /** Stop listening and end open connections, streams included. */
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
};
