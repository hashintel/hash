import type { ObservedConversation } from "./conversation-record";
import type { ConversationSend } from "./reduce-conversation";

/** A browser call the server issued, as a page runs it. */
export type RunnableBrowserCall = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input: unknown;
  /** Aborted when the page stops the call; nothing is reported after it. */
  readonly signal: AbortSignal;
};

/**
 * How a server answered a Stop: `stop-requested` when it had work to stop,
 * `already-settled` when it had none, `withdrawn` when the Stop's reason was
 * gone before it went out and nothing was asked.
 */
export type ConversationStopResult =
  | "stop-requested"
  | "already-settled"
  | "withdrawn";

/**
 * The seam between a conversation store and a server. `Context` is the host
 * context a send carries, which only the backend reads.
 */
export type ConversationBackend<Context = unknown> = {
  /** Calls `listener` now and whenever the observed conversation changes. */
  readonly observe: (
    listener: (observation: ObservedConversation) => void,
  ) => () => void;
  /**
   * Resolves once the server has admitted the message, with its submission.
   * Rejects with a `ConversationSendRefusal` when the server did not confirm
   * it; a repeat under the same delivery key resolves with the original
   * submission if the first was admitted.
   */
  readonly submit: (
    send: ConversationSend<Context>,
  ) => Promise<{ readonly submissionId: string }>;
  /**
   * Asks the server to stop `submissionId`. Waits for any of this page's sends
   * still being admitted, then withdraws the Stop if `stillWanted` says its
   * reason is gone. A server whose stop reaches the whole conversation may
   * end later work too: a window remains between the check and the request.
   */
  readonly stop: (
    submissionId: string,
    options: { readonly stillWanted: () => boolean },
  ) => Promise<ConversationStopResult>;
  readonly browserCalls: {
    /** Claims one issued call, runs it through `execute`, and posts what happened. */
    readonly run: (
      call: RunnableBrowserCall,
      execute: (input: unknown) => Promise<unknown>,
    ) => Promise<void>;
  };
};
