/**
 * The worker and abort globals the optimizer reads, behind the structural
 * shapes `@hashintel/petrinaut-core` types its contracts against. Declaring
 * them here keeps the DOM and worker ambient libraries, which cannot be
 * loaded together, out of the package.
 */
import type { AbortSignalLike } from "@hashintel/petrinaut-core";

export type { AbortSignalLike, WorkerLike } from "@hashintel/petrinaut-core";

export type WorkerMessageHandler<TMessage = unknown> = (event: {
  readonly data: TMessage;
}) => void;

/** What a worker script does with its own global scope. */
export interface WorkerThreadRuntime<TInboundMessage, TOutboundMessage> {
  postMessage(message: TOutboundMessage): void;
  onMessage(listener: (message: TInboundMessage) => void): void;
}

declare const self: {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: WorkerMessageHandler): void;
};

export const createWorkerThreadRuntime = <
  TInboundMessage,
  TOutboundMessage,
>(): WorkerThreadRuntime<TInboundMessage, TOutboundMessage> => ({
  postMessage: (message) => {
    self.postMessage(message);
  },
  onMessage: (listener) => {
    self.addEventListener("message", ({ data }) =>
      listener(data as TInboundMessage),
    );
  },
});

export interface AbortControllerLike {
  readonly signal: AbortSignalLike;
  abort(): void;
}

declare const AbortController: new () => AbortControllerLike;

export const createAbortController = (): AbortControllerLike =>
  new AbortController();
