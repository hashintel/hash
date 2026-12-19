import {
  createReadableStore,
  type ReadableStore,
} from "@hashintel/petrinaut-core";
import {
  parseZerothBridgeMessage,
  zerothBridgeChannel,
  zerothBridgeHeartbeatMs,
  zerothBridgeOrigin,
  zerothBridgeUrl,
  zerothBridgeWindowName,
  type ZerothPageMessage,
  type ZerothRequest,
  type ZerothResponse,
} from "@local/petrinaut-zeroth";

import {
  idleZerothConnection,
  reduceZerothConnection,
  type ZerothConnection,
  type ZerothConnectionEvent,
} from "./connection";

/** How long the bridge window gets to report before the CLI counts as not running. */
const answerTimeoutMs = 2 * zerothBridgeHeartbeatMs;

/** How often the bridge window is checked for having been closed. */
const closedPollMs = 500;

/** How long the CLI gets to answer a request. */
const requestTimeoutMs = 10_000;

const refusal = (message: string): ZerothResponse => ({ ok: false, message });

/** The connection to the Zeroth CLI, through the bridge window it serves. */
export type ZerothBridge = {
  readonly connection: ReadableStore<ZerothConnection>;
  /** Opens the bridge window. Call it from a click, or the browser blocks the window. */
  connect(this: void): void;
  /** Closes the bridge window. */
  disconnect(this: void): void;
  /**
   * Asks the CLI, through the bridge window. Never rejects: without a window,
   * or without an answer in time, it resolves with a refusal.
   */
  request(this: void, request: ZerothRequest): Promise<ZerothResponse>;
};

/**
 * Opens and watches the bridge window of `host`, and keeps the connection's
 * state in a store. It listens for nothing until `connect` is called.
 */
export const createZerothBridge = (host: Window): ZerothBridge => {
  const connection = createReadableStore(idleZerothConnection);
  let closeSession: (() => void) | null = null;
  /** Posts to the bridge window of the session, while there is one. */
  let postToWindow: ((message: ZerothPageMessage) => void) | null = null;
  let nextRequestId = 1;
  /** What settles each request still waiting for its response, by its id. */
  const pending = new Map<number, (response: ZerothResponse) => void>();

  const settle = (id: number, response: ZerothResponse) => {
    const resolve = pending.get(id);
    pending.delete(id);
    resolve?.(response);
  };

  const request = (zerothRequest: ZerothRequest) =>
    new Promise<ZerothResponse>((resolve) => {
      if (!postToWindow) {
        resolve(refusal("The Zeroth CLI is not connected."));
        return;
      }
      const id = nextRequestId++;
      const timeout = host.setTimeout(
        () => settle(id, refusal("The Zeroth CLI did not answer in time.")),
        requestTimeoutMs,
      );
      pending.set(id, (response) => {
        host.clearTimeout(timeout);
        resolve(response);
      });
      try {
        postToWindow({
          channel: zerothBridgeChannel,
          type: "request",
          id,
          request: zerothRequest,
        });
      } catch {
        // `postMessage` throws on a value the browser cannot copy.
        settle(id, refusal("The request could not be sent to the Zeroth CLI."));
      }
    });

  const dispatch = (event: ZerothConnectionEvent) =>
    connection.set(reduceZerothConnection(connection.get(), event));

  const endSession = () => {
    closeSession?.();
    closeSession = null;
  };

  const disconnect = () => {
    endSession();
    dispatch({ type: "closed" });
  };

  const connect = () => {
    endSession();
    const bridgeWindow = host.open(
      zerothBridgeUrl(host.location.origin),
      zerothBridgeWindowName,
      "popup,width=440,height=240",
    );
    if (!bridgeWindow) {
      dispatch({ type: "blocked" });
      return;
    }
    dispatch({ type: "opened" });

    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== zerothBridgeOrigin ||
        event.source !== bridgeWindow
      ) {
        return;
      }
      const message = parseZerothBridgeMessage(event.data);
      if (message?.type === "response") {
        settle(message.id, message.response);
      } else if (message) {
        dispatch({ type: "message", message });
      }
    };
    postToWindow = (message) =>
      bridgeWindow.postMessage(message, zerothBridgeOrigin);
    const answerTimeout = host.setTimeout(() => {
      if (connection.get().status === "connecting") {
        endSession();
        dispatch({ type: "timed-out" });
      }
    }, answerTimeoutMs);
    const closedPoll = host.setInterval(() => {
      if (bridgeWindow.closed) {
        endSession();
        dispatch({ type: "closed" });
      }
    }, closedPollMs);

    host.addEventListener("message", onMessage);
    // The bridge window does not outlive the editor's page, and a page the
    // browser brings back from its cache finds no connection.
    host.addEventListener("pagehide", disconnect);
    closeSession = () => {
      host.removeEventListener("message", onMessage);
      host.removeEventListener("pagehide", disconnect);
      host.clearTimeout(answerTimeout);
      host.clearInterval(closedPoll);
      postToWindow = null;
      for (const id of pending.keys()) {
        settle(id, refusal("The connection to the Zeroth CLI closed."));
      }
      bridgeWindow.close();
    };
  };

  return { connection, connect, disconnect, request };
};
