import { once } from "node:events";
import { createServer } from "node:http";

import { createServerAdapter } from "@whatwg-node/server";
import {
  createUIMessageStreamResponse,
  DefaultChatTransport,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { afterEach, expect, test, vi } from "vitest";

import { sseHeartbeatComment, withSseHeartbeat } from "./sse-heartbeat";

import type { AddressInfo } from "node:net";

afterEach(() => {
  vi.useRealTimers();
});

const encoder = new TextEncoder();

/** A source the test writes, as an SSE response, and the wrapped response's text as read so far. */
const openStream = (intervalMs: number) => {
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
      {
        status: 202,
        statusText: "Watching",
        headers: { "content-type": "text/event-stream", "x-kept": "yes" },
      },
    ),
    { intervalMs },
  );
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const read = { text: "", done: false, error: undefined as unknown };
  void (async () => {
    try {
      for (;;) {
        // Each read waits for the one before.
        // eslint-disable-next-line no-await-in-loop
        const next = await reader.read();
        if (next.done) {
          break;
        }
        read.text += decoder.decode(next.value, { stream: true });
      }
      read.done = true;
    } catch (error) {
      read.error = error;
    }
  })();
  return {
    response,
    reader,
    read,
    cancel,
    write: (text: string) => source!.enqueue(encoder.encode(text)),
    close: () => source!.close(),
    fail: (error: unknown) => source!.error(error),
  };
};

test("an idle stream carries a comment after each interval without bytes, and the response keeps its status and headers", async () => {
  vi.useFakeTimers();
  const stream = openStream(30_000);
  expect(stream.response.status).toBe(202);
  expect(stream.response.statusText).toBe("Watching");
  expect(stream.response.headers.get("content-type")).toBe("text/event-stream");
  expect(stream.response.headers.get("x-kept")).toBe("yes");
  stream.write("data: 1\n\n");
  await vi.advanceTimersByTimeAsync(29_999);
  expect(stream.read.text).toBe("data: 1\n\n");
  await vi.advanceTimersByTimeAsync(1);
  expect(stream.read.text).toBe(`data: 1\n\n${sseHeartbeatComment}`);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(stream.read.text).toBe(
    `data: 1\n\n${sseHeartbeatComment}${sseHeartbeatComment}`,
  );

  // Bytes restart the interval.
  await vi.advanceTimersByTimeAsync(20_000);
  stream.write("data: 2\n\n");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(stream.read.text).toBe(
    `data: 1\n\n${sseHeartbeatComment}${sseHeartbeatComment}data: 2\n\n`,
  );

  stream.close();
  await vi.advanceTimersByTimeAsync(0);
  expect(stream.read.done).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test("a heartbeat waits for the event in progress to end, whichever line ending ends it", async () => {
  vi.useFakeTimers();
  const stream = openStream(30_000);
  stream.write('data: {"a":');
  await vi.advanceTimersByTimeAsync(90_000);
  expect(stream.read.text).toBe('data: {"a":');
  stream.write("1}\n");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(stream.read.text).toBe('data: {"a":1}\n');
  stream.write("\n");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(stream.read.text).toBe(`data: {"a":1}\n\n${sseHeartbeatComment}`);

  for (const ending of ["\r\n\r\n", "\r\r"]) {
    const before = stream.read.text;
    stream.write("data: 2\r");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stream.read.text).toBe(`${before}data: 2\r`);
    stream.write(ending.slice(1));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stream.read.text).toBe(
      `${before}data: 2${ending}${sseHeartbeatComment}`,
    );
  }
  stream.close();
});

test("the client's cancel reaches the source and stops the heartbeat", async () => {
  vi.useFakeTimers();
  const stream = openStream(30_000);
  stream.write("data: 1\n\n");
  await vi.advanceTimersByTimeAsync(0);
  await stream.reader.cancel("gone");
  expect(stream.cancel).toHaveBeenCalledWith("gone");
  expect(vi.getTimerCount()).toBe(0);
});

test("a source error errors the stream and stops the heartbeat", async () => {
  vi.useFakeTimers();
  const stream = openStream(30_000);
  const failure = new Error("source failed");
  stream.fail(failure);
  await vi.advanceTimersByTimeAsync(0);
  expect(stream.read.error).toBe(failure);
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
