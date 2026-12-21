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
 * A body that begins with a UTF-8 BOM after a heartbeat loses that BOM,
 * which a reader drops only at the stream's start, so it reads the first
 * event as it would have. Status, status text and headers are kept, but `Content-Length`, which the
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
   * Before the body's first byte, "unseen"; once a heartbeat has gone first,
   * how many bytes of a leading BOM have come and are held, since a reader
   * would keep that BOM, no longer at the start, in the first event's line;
   * then "done".
   */
  let leading: "unseen" | number | "done" = "unseen";
  /** `bytes`, without a leading BOM that a heartbeat went before. */
  const withoutLeadingBom = (bytes: Uint8Array): Uint8Array => {
    if (leading === "done" || bytes.byteLength === 0) {
      return bytes;
    }
    if (leading === "unseen") {
      leading = "done";
      return bytes;
    }
    const held = leading;
    let matched = 0;
    while (
      matched < bytes.byteLength &&
      held + matched < utf8Bom.byteLength &&
      bytes[matched] === utf8Bom[held + matched]
    ) {
      matched++;
    }
    if (held + matched === utf8Bom.byteLength) {
      leading = "done";
      return bytes.subarray(matched);
    }
    if (matched === bytes.byteLength) {
      leading = held + matched;
      return bytes.subarray(matched);
    }
    // Not a BOM: the bytes held are the body's own.
    leading = "done";
    const kept = new Uint8Array(held + bytes.byteLength);
    kept.set(utf8Bom.subarray(0, held));
    kept.set(bytes, held);
    return kept;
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
          if (leading === "unseen") {
            leading = 0;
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
        let bytes = next.done ? undefined : withoutLeadingBom(next.value);
        while (bytes?.byteLength === 0) {
          // An empty chunk, or one held as part of a BOM, is no byte: read on.
          // eslint-disable-next-line no-await-in-loop
          next = await reader.read();
          bytes = next.done ? undefined : withoutLeadingBom(next.value);
        }
        if (ended) {
          return;
        }
        if (bytes === undefined) {
          if (typeof leading === "number" && leading > 0) {
            // The body ended within what began like a BOM: those were its bytes.
            controller.enqueue(utf8Bom.slice(0, leading));
          }
          leading = "done";
          stop();
          controller.close();
          return;
        }
        framing.scan(bytes);
        controller.enqueue(bytes);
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
