import type { WorkerFactoryLike, WorkerLike } from "../environment/environment";
import type { ClientMessage, ServerMessage } from "./worker/protocol";

/**
 * Protocol-level abstraction over the language-server worker. Decouples the
 * {@link LanguageClient} from how the server is actually run — Web Worker,
 * inline same-thread, recorded replay, or a Node `worker_threads` polyfill
 * all satisfy this shape. Mirrors {@link import("../simulation").SimulationTransport}.
 */
export interface LspTransport {
  /** Send a message to the server. May queue if the transport is not yet ready. */
  send(message: ClientMessage): void;
  /** Subscribe to messages from the server. Returns an unsubscribe function. */
  onMessage(listener: (message: ServerMessage) => void): () => void;
  /** Tear down the underlying worker / runtime. Idempotent. */
  terminate(): void;
}

export type LspWorkerFactory = WorkerFactoryLike<ClientMessage, ServerMessage>;

/** JSON-RPC's code for a request made of a server that is not up. */
const SERVER_NOT_INITIALIZED = -32002;

type TransportState =
  | { status: "idle" }
  | { status: "starting"; queued: ClientMessage[] }
  | { status: "running"; worker: WorkerLike<ClientMessage, ServerMessage> }
  | { status: "failed"; reason: string }
  | { status: "terminated" };

/**
 * Wrap a `Worker` factory in an {@link LspTransport}.
 *
 * The worker is created a turn after the first message, so a transport
 * nothing is sent through starts none, and neither does one terminated in the
 * turn of its first message. Messages sent while it boots are queued and
 * flushed once it is up. When it cannot be created, every request is answered
 * with the reason as its error, and `onStartFailure` is told the reason once:
 * a notification has no answer to carry it.
 */
export function createWorkerLspTransport(
  createWorker: LspWorkerFactory,
  { onStartFailure }: { onStartFailure?: (reason: string) => void } = {},
): LspTransport {
  const listeners = new Set<(message: ServerMessage) => void>();
  let state: TransportState = { status: "idle" };

  const deliver = (message: ServerMessage): void => {
    for (const listener of listeners) {
      listener(message);
    }
  };

  /** Answers a request the server will never read. A notification expects no answer. */
  const refuse = (message: ClientMessage, reason: string): void => {
    if ("id" in message) {
      deliver({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: SERVER_NOT_INITIALIZED, message: reason },
      });
    }
  };

  const isTerminated = (): boolean => state.status === "terminated";

  const start = async (queued: ClientMessage[]): Promise<void> => {
    await Promise.resolve();
    if (isTerminated()) {
      return;
    }
    let worker: WorkerLike<ClientMessage, ServerMessage>;
    try {
      worker = await createWorker();
    } catch (error) {
      if (!isTerminated()) {
        const reason = `The language server did not start: ${
          error instanceof Error ? error.message : String(error)
        }`;
        state = { status: "failed", reason };
        for (const message of queued) {
          refuse(message, reason);
        }
        onStartFailure?.(reason);
      }
      return;
    }
    if (isTerminated()) {
      worker.terminate();
      return;
    }
    worker.addEventListener("message", (event) => deliver(event.data));
    for (const message of queued) {
      worker.postMessage(message);
    }
    state = { status: "running", worker };
  };

  return {
    send(message) {
      switch (state.status) {
        case "idle": {
          const queued = [message];
          state = { status: "starting", queued };
          void start(queued);
          break;
        }
        case "starting":
          state.queued.push(message);
          break;
        case "running":
          state.worker.postMessage(message);
          break;
        case "failed":
          refuse(message, state.reason);
          break;
        case "terminated":
          break;
      }
    },
    onMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    terminate() {
      if (state.status === "running") {
        state.worker.terminate();
      }
      state = { status: "terminated" };
      listeners.clear();
    },
  };
}
