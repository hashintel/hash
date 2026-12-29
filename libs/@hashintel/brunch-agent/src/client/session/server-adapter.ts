import type { HostToolResultMetadata } from "../../contracts/hosts/petrinaut/browser-metadata";
import type { ObservedConversation } from "./server-record";
import type { ConversationSend } from "./transition";

/** A browser call the server issued, as a page runs it. */
export type RunnableBrowserCall = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input: unknown;
  /** Aborted when the page stops the call; nothing is reported after it. */
  readonly signal: AbortSignal;
};

/**
 * What a browser call settled with: its tool's output, posted as it is, and
 * apart from it the metadata fields the tool handed its result, which the
 * result's metadata is built from.
 */
export type BrowserCallOutcome = {
  readonly output: unknown;
  readonly metadata?: HostToolResultMetadata;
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
   * Asks the server to stop `submissionId`, unless `stillWanted`, checked just
   * before the request, says the Stop's reason is gone. The store calls it at
   * most once per Stop, only once every send of this page pending when the
   * Stop was asked for (or the page left) is answered, its automatic repeat
   * included, and keyed to a submission of that cohort not yet settled: one
   * known unsettled then (on leaving, only this page's own), or one those
   * sends were admitted as. A send of the cohort that is not admitted, or a
   * submission of it that settles, leaves it without ending the Stop, which
   * ends only when the cohort holds neither a pending send nor an unsettled
   * submission. So the backend waits for no send itself; a
   * send made after the Stop, a retry included, does not hold it back. A
   * server whose stop reaches the whole conversation may end such a later
   * send's work too. Leaving while a Stop the person pressed is pending is a
   * Stop of its own only for this page's work that one does not hold, such
   * as a retry made after the press, so `stop` may then be called once more,
   * for the leave.
   */
  readonly stop: (
    submissionId: string,
    options: { readonly stillWanted: () => boolean },
  ) => Promise<ConversationStopResult>;
  readonly browserCalls: {
    /** Claims one issued call, runs it through `execute`, and posts what happened. */
    readonly run: (
      call: RunnableBrowserCall,
      execute: (input: unknown) => Promise<BrowserCallOutcome>,
    ) => Promise<void>;
  };
};
