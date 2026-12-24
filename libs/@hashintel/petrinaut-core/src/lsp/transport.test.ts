import { describe, expect, it, vi } from "vitest";

import { createLanguageClient } from "./language-client";
import { createSDCPN } from "./language-service/create-sdcpn.test-helpers";
import { createWorkerLspTransport } from "./transport";

import type { WorkerLike } from "../environment/environment";
import type { ClientMessage, ServerMessage } from "./worker/protocol";

const createFakeWorker = () => {
  const posted: ClientMessage[] = [];
  const listeners = new Set<(event: { data: ServerMessage }) => void>();
  const terminate = vi.fn();
  const worker: WorkerLike<ClientMessage, ServerMessage> = {
    postMessage: (message) => {
      posted.push(message);
    },
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    terminate,
  };
  const emit = (message: ServerMessage) => {
    for (const listener of listeners) {
      listener({ data: message });
    }
  };
  return { worker, posted, emit, terminate };
};

const notification = (text: string): ClientMessage => ({
  jsonrpc: "2.0",
  method: "textDocument/didChange",
  params: { textDocument: { uri: "inmemory://sdcpn/a" }, text },
});

/** Long enough for the factory's promise to settle and its worker to be wired. */
const started = async () => {
  for (let turn = 0; turn < 4; turn++) {
    await Promise.resolve();
  }
};

describe("createWorkerLspTransport", () => {
  it("creates no worker until a message is sent", async () => {
    const { worker } = createFakeWorker();
    const createWorker = vi.fn(() => worker);

    const transport = createWorkerLspTransport(createWorker);
    await started();
    expect(createWorker).not.toHaveBeenCalled();

    transport.send(notification("first"));
    await started();
    expect(createWorker).toHaveBeenCalledTimes(1);
  });

  it("sends what it queued while the worker booted, in order, then sends straight through", async () => {
    const { worker, posted } = createFakeWorker();
    const transport = createWorkerLspTransport(() => Promise.resolve(worker));

    transport.send(notification("first"));
    transport.send(notification("second"));
    expect(posted).toEqual([]);
    await started();
    transport.send(notification("third"));

    expect(posted).toEqual([
      notification("first"),
      notification("second"),
      notification("third"),
    ]);
  });

  it("hands the worker's messages to its listeners", async () => {
    const { worker, emit } = createFakeWorker();
    const transport = createWorkerLspTransport(() => worker);
    const heard: ServerMessage[] = [];
    transport.onMessage((message) => heard.push(message));

    transport.send(notification("first"));
    await started();
    emit({ jsonrpc: "2.0", id: 0, result: null });

    expect(heard).toEqual([{ jsonrpc: "2.0", id: 0, result: null }]);
  });

  it("creates no worker when it is terminated in the turn of its first message", async () => {
    const createWorker = vi.fn(() => createFakeWorker().worker);
    const transport = createWorkerLspTransport(createWorker);

    transport.send(notification("first"));
    transport.terminate();
    await started();

    expect(createWorker).not.toHaveBeenCalled();
  });

  it("terminates a worker that arrives after the transport was terminated", async () => {
    const { worker, posted, terminate } = createFakeWorker();
    const createWorker = vi.fn(() => Promise.resolve(worker));
    const transport = createWorkerLspTransport(createWorker);

    transport.send(notification("first"));
    await Promise.resolve();
    expect(createWorker).toHaveBeenCalledTimes(1);
    transport.terminate();
    await started();

    expect(terminate).toHaveBeenCalledTimes(1);
    expect(posted).toEqual([]);
  });

  it.each([
    [
      "rejects",
      () => Promise.reject(new Error("Worker is not defined")),
    ] as const,
    [
      "throws",
      () => {
        throw new Error("Worker is not defined");
      },
    ] as const,
  ])(
    "fails the requests of a client whose worker factory %s",
    async (_how, createWorker) => {
      const client = createLanguageClient({ createWorker });

      await expect(client.requestDiagnostics(createSDCPN())).rejects.toThrow(
        "The language server did not start: Worker is not defined",
      );
      await expect(client.requestFormatExpression("1+1")).rejects.toThrow(
        "The language server did not start: Worker is not defined",
      );
    },
  );

  it("tells the reason once when only notifications were sent", async () => {
    const onStartFailure = vi.fn();
    const transport = createWorkerLspTransport(
      () => Promise.reject(new Error("Worker is not defined")),
      { onStartFailure },
    );

    transport.send(notification("first"));
    transport.send(notification("second"));
    await started();
    transport.send(notification("third"));

    expect(onStartFailure.mock.calls).toEqual([
      ["The language server did not start: Worker is not defined"],
    ]);
  });
});
