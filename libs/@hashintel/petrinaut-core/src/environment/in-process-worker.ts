/**
 * A worker protocol on the calling thread, behind the shape of a worker: for
 * a host with no thread to give it, such as a script, a server or a unit
 * test. Nothing runs in parallel, so the protocol's work blocks the caller
 * for as long as it takes.
 */
import type {
  WorkerLike,
  WorkerMessageHandler,
  WorkerThreadRuntime,
} from "./environment";

// Core compiles against neither DOM nor Node types, so the host's scheduling
// primitives are reached structurally.
const scheduler = globalThis as {
  queueMicrotask?: (callback: () => void) => void;
  setTimeout?: (handler: () => void, timeout?: number) => unknown;
};

const onMicrotask = (callback: () => void): void => {
  if (scheduler.queueMicrotask) {
    scheduler.queueMicrotask(callback);
  } else {
    void Promise.resolve().then(callback);
  }
};

export type InProcessWorkerOptions<TInboundMessage> = {
  /**
   * A message the protocol is handed, synchronously, as the worker is
   * terminated. A worker's thread stops there; a protocol that keeps itself
   * going on timers has to be told.
   */
  terminateWith?: TInboundMessage;
};

/**
 * Attaches a worker protocol to a loopback and returns the host's end of it.
 *
 * A message crosses on a microtask, in either direction, so a reply never
 * arrives before the `postMessage` that caused it has returned, as with a
 * worker. Unlike a worker's, a message is not copied: both ends hold the same
 * object.
 */
export const createInProcessWorker = <TInboundMessage, TOutboundMessage>(
  attach: (
    runtime: WorkerThreadRuntime<TInboundMessage, TOutboundMessage>,
  ) => void,
  options: InProcessWorkerOptions<TInboundMessage> = {},
): WorkerLike<TInboundMessage, TOutboundMessage> => {
  const hostListeners = new Set<WorkerMessageHandler<TOutboundMessage>>();
  let protocolListener: ((message: TInboundMessage) => void) | null = null;
  let terminated = false;

  attach({
    postMessage: (message) => {
      if (terminated) {
        return;
      }
      onMicrotask(() => {
        if (terminated) {
          return;
        }
        for (const listener of hostListeners) {
          listener({ data: message });
        }
      });
    },
    onMessage: (listener) => {
      protocolListener = listener;
    },
    delay: (timeout) =>
      new Promise((resolve) => {
        if (scheduler.setTimeout) {
          scheduler.setTimeout(() => resolve(undefined), timeout);
        } else {
          onMicrotask(() => resolve(undefined));
        }
      }),
  });

  return {
    postMessage(message) {
      if (terminated) {
        return;
      }
      onMicrotask(() => {
        if (!terminated) {
          protocolListener?.(message);
        }
      });
    },
    addEventListener(_type, listener) {
      hostListeners.add(listener);
    },
    removeEventListener(_type, listener) {
      hostListeners.delete(listener);
    },
    terminate() {
      // Before the loopback closes: a message posted just before terminating
      // still sits on a microtask, and would never reach the protocol.
      if (options.terminateWith !== undefined) {
        protocolListener?.(options.terminateWith);
      }
      terminated = true;
      hostListeners.clear();
      protocolListener = null;
    },
  };
};
