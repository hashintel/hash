import { parsePartialJson } from "ai";

import {
  acceptLiveToolEvent,
  admitLiveToolInputs,
  emptyLiveToolInputs,
  projectLiveConversation,
  readLiveToolStream,
} from "@local/flue-aisdk-transport";

import { browserToolOutputWithMetadata } from "../../client-tools/browser-tool-result";

import type { ObservedConversation } from "../conversation/conversation-record";
import type { FlueClient, FlueConversationState } from "@flue/sdk";
import type {
  LiveConversationProjectionOptions,
  LiveToolEvent,
  LiveToolInputs,
  LiveToolStreamOptions,
  ParsedLiveToolInput,
} from "@local/flue-aisdk-transport";

/** What an observation shows, with the live tool input it laid into the record. */
export type ObservedLiveConversation = ObservedConversation & {
  readonly liveToolInputs: readonly ParsedLiveToolInput[];
};

/** A live, read-only observation of one conversation on Brunch's server. */
export type ConversationObservation = {
  /** Returns the same object until something changes. */
  readonly getSnapshot: () => ObservedLiveConversation;
  readonly subscribe: (listener: () => void) => () => void;
  /** Asks the server again, as after a first send into an absent conversation. */
  readonly refresh: () => void;
  readonly close: () => void;
};

export type ObserveConversationOptions = {
  readonly client: FlueClient;
  /** How to reach the conversation's live tool-input channel (`brunchLiveToolStream`). */
  readonly liveToolStream: LiveToolStreamOptions;
  readonly tools: Pick<
    LiveConversationProjectionOptions,
    "clientToolNames" | "dynamicClientToolNames" | "mapClientToolInput"
  >;
};

const recordFactsOf = (state: FlueConversationState | undefined) => ({
  toolCallIds: new Set(
    (state?.messages ?? []).flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "dynamic-tool" ? [part.toolCallId] : [],
      ),
    ),
  ),
  settledSubmissionIds: new Set(
    (state?.settlements ?? []).map((settlement) => settlement.submissionId),
  ),
});

/**
 * Observes a conversation through Flue's `observe` and, for each submission
 * the record shows unsettled, Brunch's live tool-input channel, and keeps the
 * record those two show. Reads only: it sends nothing and answers no call.
 */
export const observeConversation = ({
  client,
  liveToolStream,
  tools,
}: ObserveConversationOptions): ConversationObservation => {
  const projection: LiveConversationProjectionOptions = {
    ...tools,
    // A browser result's metadata stays beside its output, for a block to read.
    mapToolOutput: browserToolOutputWithMetadata,
  };
  const observation = client.observe({ live: "sse" });
  const closing = new AbortController();
  const listeners = new Set<() => void>();
  /**
   * Each open live stream, by `submissionId`, and whether it has given an
   * event the observation had not taken before, since it opened.
   */
  const liveStreams = new Map<
    string,
    { readonly stop: AbortController; delivered: boolean }
  >();
  /** Each call's input as last parsed, by `toolCallId`. */
  const parsedInputs = new Map<
    string,
    { readonly inputText: string; readonly input: unknown }
  >();
  let liveInputs: LiveToolInputs = emptyLiveToolInputs;
  let parsing: Promise<void> = Promise.resolve();

  const snapshotOf = (): ObservedLiveConversation => {
    const observed = observation.getSnapshot();
    const liveToolInputs = [...liveInputs.pending.values()].map((input) => ({
      ...input,
      input: parsedInputs.get(input.toolCallId)?.input,
    }));
    return {
      phase: observed.phase,
      record:
        observed.conversation === undefined
          ? undefined
          : projectLiveConversation(
              observed.conversation,
              liveToolInputs,
              projection,
            ),
      error: observed.error,
      liveToolInputs,
    };
  };
  let snapshot = snapshotOf();

  const publish = () => {
    if (closing.signal.aborted) return;
    snapshot = snapshotOf();
    for (const listener of listeners) {
      listener();
    }
  };

  /** Parses each pending call's input in arrival order, then shows it. */
  const parsePending = () => {
    parsing = parsing.then(async () => {
      for (const input of liveInputs.pending.values()) {
        if (parsedInputs.get(input.toolCallId)?.inputText === input.inputText) {
          continue;
        }
        // Each call's text parses after the one before it, in order.
        // eslint-disable-next-line no-await-in-loop
        const parsed = await parsePartialJson(input.inputText);
        parsedInputs.set(input.toolCallId, {
          inputText: input.inputText,
          input: parsed.value,
        });
      }
      publish();
    });
  };

  const acceptLive = (event: LiveToolEvent) => {
    const next = admitLiveToolInputs(
      acceptLiveToolEvent(liveInputs, event),
      recordFactsOf(observation.getSnapshot().conversation),
    );
    if (next === liveInputs) return;
    liveInputs = next;
    parsePending();
  };

  /**
   * Opens `submissionId`'s live stream; `reopen` runs when the stream ends
   * or fails after it gave an event the observation had not taken before.
   */
  const openLiveStream = (submissionId: string, reopen: () => void) => {
    const stream = { stop: new AbortController(), delivered: false };
    liveStreams.set(submissionId, stream);
    const ended = () => {
      if (stream.stop.signal.aborted) return;
      liveStreams.delete(submissionId);
      if (stream.delivered) reopen();
    };
    readLiveToolStream({
      conversationUrl: client.url,
      onEvent: (event) => {
        const before = liveInputs.lastSequences.get(submissionId);
        acceptLive(event);
        if (liveInputs.lastSequences.get(submissionId) !== before) {
          stream.delivered = true;
        }
      },
      options: liveToolStream,
      signal: stream.stop.signal,
      submissionId,
    }).then(ended, (error: unknown) => {
      if (stream.stop.signal.aborted) return;
      liveToolStream.onError?.(error);
      ended();
    });
  };

  /**
   * Opens a live stream for each submission the record shows unsettled that
   * has none, unless its stream already said it finished, and closes and
   * forgets the stream of each submission the record shows settled. A stream
   * that ends or fails while its submission is unsettled is reopened at once
   * when it gave a new event since it opened, and otherwise at the next
   * change to the observation: a reopened stream replays what the server
   * kept, and the replay is dropped by sequence.
   */
  const openLiveStreams = (state: FlueConversationState | undefined) => {
    const settled = recordFactsOf(state).settledSubmissionIds;
    for (const [submissionId, stream] of liveStreams) {
      if (settled.has(submissionId)) {
        stream.stop.abort();
        liveStreams.delete(submissionId);
      }
    }
    for (const message of state?.messages ?? []) {
      const { submissionId } = message;
      if (
        submissionId === undefined ||
        settled.has(submissionId) ||
        liveStreams.has(submissionId) ||
        liveInputs.finishedSubmissions.has(submissionId)
      ) {
        continue;
      }
      openLiveStream(submissionId, reopenLiveStreams);
    }
  };
  const reopenLiveStreams = () =>
    openLiveStreams(observation.getSnapshot().conversation);

  const unsubscribe = observation.subscribe(() => {
    const state = observation.getSnapshot().conversation;
    openLiveStreams(state);
    liveInputs = admitLiveToolInputs(liveInputs, recordFactsOf(state));
    publish();
  });
  openLiveStreams(observation.getSnapshot().conversation);

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh: () => observation.refresh(),
    close: () => {
      closing.abort();
      for (const stream of liveStreams.values()) stream.stop.abort();
      liveStreams.clear();
      unsubscribe();
      observation.close();
      listeners.clear();
    },
  };
};
