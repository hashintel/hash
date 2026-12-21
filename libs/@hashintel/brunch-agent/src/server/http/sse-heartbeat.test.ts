import { once } from "node:events";
import { createServer } from "node:http";

import { createServerAdapter } from "@whatwg-node/server";
import {
  createUIMessageStreamResponse,
  DefaultChatTransport,
  parseJsonEventStream,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { afterEach, expect, test, vi } from "vitest";
import { z } from "zod";

import { sseHeartbeatComment, withSseHeartbeat } from "./sse-heartbeat";

import type { AddressInfo } from "node:net";

afterEach(() => {
  vi.useRealTimers();
});

const encoder = new TextEncoder();
const interval = 30_000;
/** The heartbeat after a stream whose last byte is a CR, which a following LF completes. */
const crHeartbeat = ": heartbeat\r\r";

/** An SSE response's source, written by the test, and its wrapped body's reader. */
const openStream = (
  headers: Record<string, string> = { "content-type": "text/event-stream" },
) => {
  let source: ReadableStreamDefaultController<Uint8Array> | undefined;
  const cancel = vi.fn<(reason: unknown) => void>();
  const response = withSseHeartbeat(
    new Response(
      new ReadableStream<Uint8Array>({
        start: (controller) => {
          source = controller;
        },
        cancel,
      }),
      { status: 202, statusText: "Watching", headers },
    ),
    { intervalMs: interval },
  );
  return {
    response,
    reader: response.body!.getReader(),
    cancel,
    write: (text: string) => source!.enqueue(encoder.encode(text)),
    writeBytes: (bytes: readonly number[]) =>
      source!.enqueue(Uint8Array.from(bytes)),
    writeEmpty: () => source!.enqueue(new Uint8Array(0)),
    close: () => source!.close(),
    fail: (error: unknown) => source!.error(error),
  };
};

/** `stream`, read continuously: the chunks and text so far, and how reading ended. */
const readContinuously = (stream: ReturnType<typeof openStream>) => {
  const decoder = new TextDecoder();
  const read = {
    chunks: [] as Uint8Array[],
    text: "",
    done: false,
    error: undefined as unknown,
  };
  void (async () => {
    try {
      for (;;) {
        // Each read waits for the one before.
        // eslint-disable-next-line no-await-in-loop
        const next = await stream.reader.read();
        if (next.done) {
          break;
        }
        read.chunks.push(next.value);
        read.text += decoder.decode(next.value, { stream: true });
      }
      read.done = true;
    } catch (error) {
      read.error = error;
    }
  })();
  return read;
};

/** SSE's lines: each ends with CRLF, LF or CR. */
const sseLines = (text: string) => text.split(/\r\n|\r|\n/u);

test("an idle stream carries a comment after each quiet interval; status and headers are kept but the length, which no longer holds, is not", async () => {
  vi.useFakeTimers();
  const stream = openStream({
    "content-type": "text/event-stream",
    "content-length": "9",
    "x-kept": "yes",
  });
  const read = readContinuously(stream);
  expect(stream.response.status).toBe(202);
  expect(stream.response.statusText).toBe("Watching");
  expect(stream.response.headers.get("content-type")).toBe("text/event-stream");
  expect(stream.response.headers.get("x-kept")).toBe("yes");
  expect(stream.response.headers.has("content-length")).toBe(false);
  stream.write("data: 1\n\n");
  await vi.advanceTimersByTimeAsync(interval - 1);
  expect(read.text).toBe("data: 1\n\n");
  await vi.advanceTimersByTimeAsync(1);
  expect(read.text).toBe(`data: 1\n\n${sseHeartbeatComment}`);
  await vi.advanceTimersByTimeAsync(interval);
  expect(read.text).toBe(
    `data: 1\n\n${sseHeartbeatComment}${sseHeartbeatComment}`,
  );

  // Bytes restart the interval.
  await vi.advanceTimersByTimeAsync(20_000);
  stream.write("data: 2\n\n");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(read.text).toBe(
    `data: 1\n\n${sseHeartbeatComment}${sseHeartbeatComment}data: 2\n\n`,
  );

  stream.close();
  await vi.advanceTimersByTimeAsync(0);
  expect(read.done).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test.each([
  { ending: "LF then CRLF", chunks: ["data: a\n", "\r\n"], beat: true },
  { ending: "CRLF then LF", chunks: ["data: a\r\n", "\n"], beat: true },
  { ending: "CRLF twice, split", chunks: ["data: a\r", "\n\r\n"], beat: true },
  { ending: "CR twice", chunks: ["data: a\r", "\r"], beat: true, cr: true },
  { ending: "LF then CR", chunks: ["data: a\n", "\r"], beat: true, cr: true },
  { ending: "one CRLF, split", chunks: ["data: a\r", "\n"], beat: false },
  { ending: "a line begun", chunks: ["data: a\r\n", "data: b"], beat: false },
  {
    ending: "a line ended by CR",
    chunks: ["data: a\n", "data: b\r"],
    beat: false,
  },
])(
  "after $ending, a heartbeat comes only once the event has ended",
  async ({ chunks, beat, cr = false }) => {
    vi.useFakeTimers();
    const stream = openStream();
    const read = readContinuously(stream);
    for (const chunk of chunks) {
      stream.write(chunk);
      // A chunk at a time, so a line ending can be split across them.
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(1);
    }
    await vi.advanceTimersByTimeAsync(3 * interval);
    const sent = chunks.join("");
    expect(read.text).toBe(
      beat
        ? `${sent}${(cr ? crHeartbeat : sseHeartbeatComment).repeat(3)}`
        : sent,
    );
    stream.close();
  },
);

test("a heartbeat after a CR keeps a following LF its CRLF, so no line is added", async () => {
  vi.useFakeTimers();
  const stream = openStream();
  const read = readContinuously(stream);
  stream.write("data: a\r\n\r");
  await vi.advanceTimersByTimeAsync(interval);
  stream.write("\ndata: b\r\n\r\n");
  stream.close();
  await vi.advanceTimersByTimeAsync(0);
  expect(read.text).toBe(`data: a\r\n\r${crHeartbeat}\ndata: b\r\n\r\n`);
  expect(sseLines(read.text)).toEqual([
    "data: a",
    "",
    ": heartbeat",
    "",
    "data: b",
    "",
    "",
  ]);
});

test("a paused reader is sent at most one heartbeat, then reads on as it was written", async () => {
  vi.useFakeTimers();
  const stream = openStream();
  stream.write("data: 1\n\n");
  const decoder = new TextDecoder();
  const first = await stream.reader.read();
  expect(decoder.decode(first.value)).toBe("data: 1\n\n");
  // Nothing reads for ten intervals.
  await vi.advanceTimersByTimeAsync(10 * interval);
  stream.write("data: 2\n\n");
  stream.close();
  let text = "";
  for (;;) {
    // Each read waits for the one before.
    // eslint-disable-next-line no-await-in-loop
    const next = await stream.reader.read();
    if (next.done) {
      break;
    }
    text += decoder.decode(next.value, { stream: true });
  }
  expect(text).toBe(`${sseHeartbeatComment}data: 2\n\n`);
  expect(vi.getTimerCount()).toBe(0);
});

test("empty chunks are not bytes: they neither reach the reader nor put a heartbeat off", async () => {
  vi.useFakeTimers();
  const stream = openStream();
  const chunkSizes: number[] = [];
  void (async () => {
    for (;;) {
      // Each read waits for the one before.
      // eslint-disable-next-line no-await-in-loop
      const next = await stream.reader.read();
      if (next.done) {
        break;
      }
      chunkSizes.push(next.value.byteLength);
    }
  })();
  stream.write("data: 1\n\n");
  for (let elapsed = 0; elapsed < interval; elapsed += 10_000) {
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(10_000);
    stream.writeEmpty();
  }
  await vi.advanceTimersByTimeAsync(0);
  expect(chunkSizes).toEqual([
    "data: 1\n\n".length,
    sseHeartbeatComment.length,
  ]);
  stream.close();
});

test("the client's cancel reaches the source and stops the heartbeat", async () => {
  vi.useFakeTimers();
  const stream = openStream();
  stream.write("data: 1\n\n");
  await vi.advanceTimersByTimeAsync(0);
  await stream.reader.cancel("gone");
  expect(stream.cancel).toHaveBeenCalledWith("gone");
  expect(vi.getTimerCount()).toBe(0);
});

test("a source error errors the stream and stops the heartbeat", async () => {
  vi.useFakeTimers();
  const stream = openStream();
  const read = readContinuously(stream);
  const failure = new Error("source failed");
  stream.fail(failure);
  await vi.advanceTimersByTimeAsync(0);
  expect(read.error).toBe(failure);
  expect(vi.getTimerCount()).toBe(0);
});

test("a response without a body is returned as it is, and an empty body ends at once", async () => {
  vi.useFakeTimers();
  const noBody = new Response(null, { status: 204 });
  expect(withSseHeartbeat(noBody)).toBe(noBody);

  const empty = withSseHeartbeat(
    new Response(
      new ReadableStream({ start: (controller) => controller.close() }),
      {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      },
    ),
  );
  expect(await empty.text()).toBe("");
  expect(vi.getTimerCount()).toBe(0);
});

test("a client that disconnects from a real HTTP server cancels the source", async () => {
  const sourceCancelled = Promise.withResolvers<void>();
  const adapter = createServerAdapter(() =>
    withSseHeartbeat(
      new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            controller.enqueue(encoder.encode("data: 1\n\n"));
          },
          cancel: () => sourceCancelled.resolve(),
        }),
        { headers: { "content-type": "text/event-stream" } },
      ),
      { intervalMs: 5 },
    ),
  );
  const server = createServer((request, response) => {
    void adapter(request, response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const client = new AbortController();
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
      { signal: client.signal },
    );
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes(sseHeartbeatComment)) {
      // Each read waits for the one before.
      // eslint-disable-next-line no-await-in-loop
      const next = await reader.read();
      if (next.done) {
        break;
      }
      text += decoder.decode(next.value, { stream: true });
    }
    expect(text.startsWith(`data: 1\n\n${sseHeartbeatComment}`)).toBe(true);
    client.abort();
    await sourceCancelled.promise;
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("AI SDK's chat transport reads the same chunks from a stream with heartbeats as from one without", async () => {
  const chunks: UIMessageChunk[] = [
    { type: "start", messageId: "assistant-1" },
    { type: "text-start", id: "text-1" },
    { type: "text-delta", id: "text-1", delta: "Waiting " },
    {
      type: "tool-input-available",
      toolCallId: "call-1",
      toolName: "ask",
      input: { q: 1 },
    },
    { type: "text-delta", id: "text-1", delta: "on you." },
    { type: "text-end", id: "text-1" },
    { type: "finish", finishReason: "stop" },
  ];
  /** The chunks, a few milliseconds apart, so heartbeats fall between them. */
  const slowChunks = () =>
    new ReadableStream<UIMessageChunk>({
      start: async (controller) => {
        for (const chunk of chunks) {
          controller.enqueue(chunk);
          // Spaced on purpose, so the heartbeat interval passes between chunks.
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => {
            setTimeout(resolve, 15);
          });
        }
        controller.close();
      },
    });
  let raw = "";
  const read = async (heartbeat: boolean) => {
    const transport = new DefaultChatTransport<UIMessage>({
      api: "https://agents.test/chat",
      fetch: async () => {
        const response = createUIMessageStreamResponse({
          stream: slowChunks(),
        });
        if (!heartbeat) {
          return response;
        }
        const [forTransport, forTest] = withSseHeartbeat(response, {
          intervalMs: 2,
        }).body!.tee();
        void new Response(forTest).text().then((text) => {
          raw = text;
        });
        return new Response(forTransport, { headers: response.headers });
      },
    });
    const stream = await transport.sendMessages({
      trigger: "submit-message",
      chatId: "chat-1",
      messageId: undefined,
      messages: [],
      abortSignal: undefined,
    });
    const received: UIMessageChunk[] = [];
    for await (const chunk of stream) {
      received.push(chunk);
    }
    return received;
  };
  const plain = await read(false);
  const withHeartbeats = await read(true);
  expect(plain).toEqual(chunks);
  expect(withHeartbeats).toEqual(plain);
  await vi.waitFor(() => {
    expect(raw).toContain(sseHeartbeatComment);
  });
});

const utf8Bom = [0xef, 0xbb, 0xbf];
const twoEvents = [...encoder.encode('data: "one"\n\ndata: "two"\n\n')];
const heartbeatBytes = [...encoder.encode(sseHeartbeatComment)];

/** The events AI SDK's event-stream parser reads from `chunks`. */
const parsedEvents = async (chunks: readonly Uint8Array[]) => {
  const results = parseJsonEventStream({
    stream: new ReadableStream<Uint8Array>({
      start: (controller) => {
        for (const chunk of chunks) {
          controller.enqueue(chunk);
        }
        controller.close();
      },
    }),
    schema: z.string(),
  });
  const values: unknown[] = [];
  for await (const result of results) {
    values.push(result.success ? result.value : result.rawValue);
  }
  return values;
};

test.each<{
  start: string;
  /** Quiet intervals and the source's chunks, in turn. */
  steps: readonly ("idle" | readonly number[])[];
  sent: readonly number[];
}>([
  {
    start: "a BOM whose stream begins after a heartbeat",
    steps: ["idle", [...utf8Bom, ...twoEvents]],
    sent: [...heartbeatBytes, ...twoEvents],
  },
  {
    start: "a BOM split over chunks, empty ones and a heartbeat",
    steps: ["idle", [0xef], [], "idle", [0xbb], [], [0xbf], twoEvents],
    sent: [...heartbeatBytes, ...heartbeatBytes, ...twoEvents],
  },
  {
    start: "a BOM that comes at once",
    steps: [[...utf8Bom, ...twoEvents]],
    sent: [...utf8Bom, ...twoEvents],
  },
  {
    start: "a BOM alone that comes at once, then a pause",
    steps: [utf8Bom, "idle", "idle", "idle", twoEvents],
    sent: [
      ...utf8Bom,
      ...[1, 2, 3].flatMap(() => heartbeatBytes),
      ...twoEvents,
    ],
  },
  {
    start: "a BOM split over chunks that come at once, then a pause",
    steps: [[0xef], [0xbb, 0xbf], "idle", twoEvents],
    sent: [...utf8Bom, ...heartbeatBytes, ...twoEvents],
  },
  {
    start: "a BOM's first bytes alone, then a pause, then others",
    steps: [[0xef, 0xbb], "idle", "idle", [0x41, 0x0a, 0x0a, ...twoEvents]],
    sent: [
      ...heartbeatBytes,
      ...heartbeatBytes,
      0xef,
      0xbb,
      0x41,
      0x0a,
      0x0a,
      ...twoEvents,
    ],
  },
  {
    start: "a BOM's first bytes and others at once, then a pause",
    steps: [[0xef, 0xbb, 0x41, 0x0a, 0x0a, ...twoEvents], "idle"],
    sent: [0xef, 0xbb, 0x41, 0x0a, 0x0a, ...twoEvents, ...heartbeatBytes],
  },
  {
    start: "no BOM",
    steps: ["idle", twoEvents],
    sent: [...heartbeatBytes, ...twoEvents],
  },
  {
    start: "two BOMs",
    steps: ["idle", [...utf8Bom, ...utf8Bom, ...twoEvents]],
    sent: [...heartbeatBytes, ...utf8Bom, ...twoEvents],
  },
  {
    start: "a BOM's first bytes, then others",
    steps: ["idle", [0xef, 0xbb], [0x41, 0x0a, 0x0a, ...twoEvents]],
    sent: [...heartbeatBytes, 0xef, 0xbb, 0x41, 0x0a, 0x0a, ...twoEvents],
  },
  {
    start: "a BOM's first bytes, then the end",
    steps: ["idle", [0xef, 0xbb]],
    sent: [...heartbeatBytes, 0xef, 0xbb],
  },
  {
    start: "a multibyte character",
    steps: ["idle", [0xef, 0xbc, 0x81, 0x0a, 0x0a, ...twoEvents]],
    sent: [...heartbeatBytes, 0xef, 0xbc, 0x81, 0x0a, 0x0a, ...twoEvents],
  },
])(
  "a stream that starts with $start reads the same events as without heartbeats",
  async ({ steps, sent }) => {
    vi.useFakeTimers();
    const stream = openStream();
    const { chunks } = readContinuously(stream);
    const sourceChunks: Uint8Array[] = [];
    for (const step of steps) {
      if (step === "idle") {
        // eslint-disable-next-line no-await-in-loop
        await vi.advanceTimersByTimeAsync(interval);
      } else {
        sourceChunks.push(Uint8Array.from(step));
        stream.writeBytes(step);
        // eslint-disable-next-line no-await-in-loop
        await vi.advanceTimersByTimeAsync(1);
      }
    }
    stream.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(chunks.flatMap((chunk) => [...chunk])).toEqual(sent);
    expect(await parsedEvents(chunks)).toEqual(
      await parsedEvents(sourceChunks),
    );
  },
);
