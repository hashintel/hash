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

/** The seam between a conversation store and a server. */
export type ConversationBackend = {
  /** Calls `listener` now and whenever the observed conversation changes. */
  readonly observe: (
    listener: (observation: ObservedConversation) => void,
  ) => () => void;
  /** Resolves once the server has admitted the message. */
  readonly submit: (
    send: ConversationSend,
  ) => Promise<{ readonly submissionId: string }>;
  readonly browserCalls: {
    /** Claims one issued call, runs it through `execute`, and posts what happened. */
    readonly run: (
      call: RunnableBrowserCall,
      execute: (input: unknown) => Promise<unknown>,
    ) => Promise<void>;
  };
};
