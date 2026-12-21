/**
 * An SSE heartbeat: a comment line written into a server-sent event stream
 * that has been quiet for a while, so the proxies in front of the server
 * (Cloudflare closes a response after 125 s without a byte from the origin)
 * keep a long-lived stream open while it has nothing to say, such as a turn
 * waiting on the user. Event-source parsers, AI SDK's included, ignore
 * comments, so a client reads the same events with or without them.
 */

/** How long a stream may go without a byte before a heartbeat, by default: well inside Cloudflare's 125 s. */
export const defaultSseHeartbeatMs = 30_000;

/** The comment a heartbeat writes: a line starting with `:`, then the blank line that ends it; after a CR, it ends its lines with CR instead. */
export const sseHeartbeatComment = ": heartbeat\n\n";

const lf = 0x0a;
const cr = 0x0d;

const lfHeartbeat = new TextEncoder().encode(sseHeartbeatComment);
/**
 * The heartbeat after a stream whose last byte is a CR: it ends with a CR, so
 * an LF that comes next completes a CRLF with it, as it would have with the
 * stream's own CR, rather than adding a line.
 */
const crHeartbeat = new TextEncoder().encode(": heartbeat\r\r");

/** The UTF-8 byte order mark a stream may begin with, which a reader drops only at its start. */
const utf8Bom = Uint8Array.of(0xef, 0xbb, 0xbf);
const noBytes = new Uint8Array(0);

/**
 * Whether the bytes written so far end an event: SSE ends a line with CRLF,
 * LF or CR, and an event with an empty line. Chunks may split a line ending.
 */
const sseFraming = () => {
  const state = { atBoundary: true, afterCr: false, lineEmpty: true };
  return {
    state: state as Readonly<typeof state>,
    scan: (bytes: Uint8Array) => {
      for (const byte of bytes) {
        if (state.afterCr && byte === lf) {
          // The LF of a CRLF, whose CR ended the line.
          state.afterCr = false;
          continue;
        }
        state.afterCr = byte === cr;
        if (byte === cr || byte === lf) {
          state.atBoundary = state.lineEmpty;
          state.lineEmpty = true;
        } else {
          state.atBoundary = false;
          state.lineEmpty = false;
        }
      }
    },
  };
};

/**
 * `response` with its body written through as it comes, plus a heartbeat
 * comment each time `intervalMs` passes without a byte. A heartbeat goes
 * only between events: one due while an event is half written waits for the
 * next quiet interval after it ends. It goes only while the reader has taken
 * everything before it, so a paused reader gets at most one, and empty
 * chunks are dropped rather than counted as bytes. The heartbeat stops when
 * the body ends or errors, or the client cancels, which the body is told.
 * A UTF-8 BOM the body begins with stays whole and first: it is kept when
 * it comes before any heartbeat, and dropped after one, since a reader drops
 * a BOM only at the stream's start; either way heartbeats go around it.
 * Status, status text and headers are kept, but `Content-Length`, which the
 * heartbeats would break; a response without a body is returned as it is.
 */
export const withSseHeartbeat = (
  response: Response,
  { intervalMs = defaultSseHeartbeatMs }: { readonly intervalMs?: number } = {},
): Response => {
  if (response.body === null) {
    return response;
  }
  const reader = response.body.getReader();
  const framing = sseFraming();
  /**
   * The body's start, until it shows whether it begins with a BOM: how many
   * of the BOM's bytes have come, held back so no heartbeat falls between
   * them, and whether a heartbeat has gone first. A BOM is no part of an
   * event, so framing never scans it.
   */
  const start = { held: 0, afterHeartbeat: false, done: false };
  /**
   * `bytes` as a leading BOM to forward and the body's own bytes, both empty
   * while a BOM may still be coming. A BOM a heartbeat went before is
   * dropped: a reader drops a BOM only at the stream's start, and would keep
   * this one in the first event's line.
   */
  const classify = (bytes: Uint8Array) => {
    if (start.done) {
      return { bom: noBytes, rest: bytes };
    }
    let matched = 0;
    while (
      matched < bytes.byteLength &&
      start.held + matched < utf8Bom.byteLength &&
      bytes[matched] === utf8Bom[start.held + matched]
    ) {
      matched++;
    }
    if (start.held + matched === utf8Bom.byteLength) {
      start.done = true;
      return {
        bom: start.afterHeartbeat ? noBytes : utf8Bom.slice(),
        rest: bytes.subarray(matched),
      };
    }
    if (matched === bytes.byteLength) {
      start.held += matched;
      return { bom: noBytes, rest: noBytes };
    }
    // Not a BOM: the bytes held are the body's own.
    start.done = true;
    const rest = new Uint8Array(start.held + bytes.byteLength);
    rest.set(utf8Bom.subarray(0, start.held));
    rest.set(bytes, start.held);
    return { bom: noBytes, rest };
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  /** Start the quiet interval again; set once the body's controller exists. */
  let restart = () => {};
  const stop = () => {
    ended = true;
    clearTimeout(timer);
  };
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      const beat = () => {
        if (ended) {
          return;
        }
        if (framing.state.atBoundary && (controller.desiredSize ?? 0) > 0) {
          const heartbeat = framing.state.afterCr ? crHeartbeat : lfHeartbeat;
          framing.scan(heartbeat);
          controller.enqueue(heartbeat);
          if (!start.done) {
            start.afterHeartbeat = true;
          }
        }
        restart();
      };
      restart = () => {
        clearTimeout(timer);
        timer = setTimeout(beat, intervalMs);
      };
      restart();
    },
    pull: async (controller) => {
      try {
        let next = await reader.read();
        let chunk = next.done ? undefined : classify(next.value);
        while (chunk && chunk.bom.byteLength + chunk.rest.byteLength === 0) {
          // An empty chunk, or one held as part of a BOM, is no byte: read on.
          // eslint-disable-next-line no-await-in-loop
          next = await reader.read();
          chunk = next.done ? undefined : classify(next.value);
        }
        if (ended) {
          return;
        }
        if (chunk === undefined) {
          if (!start.done && start.held > 0) {
            // The body ended within what began like a BOM: those were its bytes.
            controller.enqueue(utf8Bom.slice(0, start.held));
          }
          stop();
          controller.close();
          return;
        }
        if (chunk.bom.byteLength > 0) {
          controller.enqueue(chunk.bom);
        }
        if (chunk.rest.byteLength > 0) {
          framing.scan(chunk.rest);
          controller.enqueue(chunk.rest);
        }
        restart();
      } catch (error) {
        if (ended) {
          return;
        }
        stop();
        controller.error(error);
      }
    },
    cancel: async (reason) => {
      stop();
      await reader.cancel(reason);
    },
  });
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
