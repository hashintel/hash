import {
  createReadableStore,
  type ReadableStore,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import {
  zerothCompileCapability,
  type ZerothFile,
} from "@local/petrinaut-zeroth";

import { canZerothCompile } from "./connection";

import type { ZerothBridge } from "./bridge";

/** How long the net has to rest before it is sent again. */
export const zerothFileDelayMs = 400;

/** Where the Zeroth file of the open net stands. */
export type ZerothFileState =
  /** No connected CLI writes one. */
  | { status: "none" }
  /** The net is on its way to the CLI. `file` is the one of the net before it. */
  | { status: "compiling"; file: ZerothFile | null }
  /** The CLI's answer to the net as it is. `at` is when it arrived, in epoch milliseconds. */
  | { status: "ready"; file: ZerothFile; at: number }
  /** The CLI answered with a refusal. `message` says why, for a user. */
  | { status: "failed"; message: string };

const noZerothFile: ZerothFileState = { status: "none" };

/** The file still on screen in `state`, if any. */
const fileOf = (state: ZerothFileState): ZerothFile | null =>
  state.status === "compiling" || state.status === "ready" ? state.file : null;

/** `next`, or `previous` when it says the same: an edit that changes nothing keeps the file. */
const keepFile = (previous: ZerothFile | null, next: ZerothFile): ZerothFile =>
  previous !== null &&
  previous.name === next.name &&
  previous.text === next.text &&
  JSON.stringify(previous.issues) === JSON.stringify(next.issues)
    ? previous
    : next;

/** Keeps the Zeroth file of a net current. */
export type ZerothFileSync = {
  readonly file: ReadableStore<ZerothFileState>;
  /**
   * Sends `net` to the CLI now, and again after each change once it has
   * rested for the delay, while the connected CLI can compile. Returns what
   * stops it.
   */
  watch(this: void, net: ReadableStore<SDCPN>): () => void;
};

/**
 * A sync that asks the CLI through `bridge`. Only the answer to the latest
 * net is kept: an answer that arrives after the net moved on is dropped.
 */
export const createZerothFileSync = (
  bridge: Pick<ZerothBridge, "connection" | "request">,
  host: Pick<Window, "setTimeout" | "clearTimeout">,
  delayMs = zerothFileDelayMs,
): ZerothFileSync => {
  const file = createReadableStore<ZerothFileState>(noZerothFile);

  const watch = (net: ReadableStore<SDCPN>) => {
    let latest = 0;
    let timer: number | undefined;
    let compiles = canZerothCompile(bridge.connection.get());

    const compile = async () => {
      latest += 1;
      const sent = latest;
      const response = await bridge.request({
        kind: zerothCompileCapability,
        net: net.get(),
      });
      if (sent !== latest) {
        return;
      }
      file.set(
        response.ok
          ? {
              status: "ready",
              file: keepFile(fileOf(file.get()), response.file),
              at: Date.now(),
            }
          : { status: "failed", message: response.message },
      );
    };

    const schedule = (delay: number) => {
      host.clearTimeout(timer);
      // An answer still on its way is for a net that has moved on.
      latest += 1;
      if (!compiles) {
        file.set(noZerothFile);
        return;
      }
      file.set({ status: "compiling", file: fileOf(file.get()) });
      timer = host.setTimeout(compile, delay);
    };

    const stopNet = net.subscribe(() => schedule(delayMs));
    const stopConnection = bridge.connection.subscribe((connection) => {
      const next = canZerothCompile(connection);
      if (next !== compiles) {
        compiles = next;
        schedule(0);
      }
    });
    schedule(0);

    return () => {
      stopNet();
      stopConnection();
      host.clearTimeout(timer);
      latest += 1;
      file.set(noZerothFile);
    };
  };

  return { file, watch };
};
