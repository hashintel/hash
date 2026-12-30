import { parsePartialJson } from "ai";

import {
  acceptLiveToolEvent,
  admitLiveToolInputs,
  beginLiveToolConnection,
  emptyLiveToolInputs,
  liveToolRetainedEvents,
  projectLiveConversation,
  readLiveToolStream,
} from "@local/flue-aisdk-transport";

import type {
  CommittedConversation,
  CommittedObservation,
  ObservationSnapshot,
} from "../session/server-record";
import type {
  AgentConversationObservationSnapshot,
  FlueClient,
  FlueConversationState,
} from "@flue/sdk";
import type {
  LiveConversationProjectionOptions,
  LiveToolEvent,
  LiveToolInputs,
  LiveToolStreamOptions,
  ParsedLiveToolInput,
} from "@local/flue-aisdk-transport";

/** What an observation shows, with the live tool input it laid into the record. */
export type LiveObservationSnapshot = ObservationSnapshot & {
  readonly liveToolInputs: readonly ParsedLiveToolInput[];
};

/** A live, read-only observation of one conversation on Brunch's server. */
export type ObservationSubscription = {
  /** Returns the same object until something changes. */
  readonly getSnapshot: () => LiveObservationSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  /** Asks the server again, as after a first send into an absent conversation. */
  readonly refresh: () => void;
  /** The same observation's committed conversation, read before projection. */
  readonly committed: CommittedConversation;
  readonly close: () => void;
};

export type ObserveFlueOptions = {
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
 * Takes `event` into its submission's `taken` events as the one a stream gave
 * last, and says whether no stream gave it before: whether one taken has the
 * same content, sequence included.
 *
 * A connection replays the events the server keeps of the conversation for
 * the submission, at most `liveToolRetainedEvents` of them, and that window
 * only moves forward until the server forgets the conversation and numbers
 * from zero. `taken` holds events in the order streams last gave them, and
 * drops the one given longest ago: an event given again is not new, but is
 * as recent as the window that gave it, so the newest
 * `liveToolRetainedEvents` it holds include each event a replay can give
 * again. An event that differs from all of them, as after the server
 * numbered again even at a sequence and call taken before, is new.
 */
const takeEvent = (taken: Set<string>, event: LiveToolEvent): boolean => {
  // `parseLiveToolEvent` writes an event's fields in one order.
  const content = JSON.stringify(event);
  const given = taken.delete(content);
  taken.add(content);
  if (given) return false;
  if (taken.size > liveToolRetainedEvents) {
    for (const oldest of taken) {
      taken.delete(oldest);
      break;
    }
  }
  return true;
};

/**
 * Observes a conversation through Flue's `observe` and, for each submission
 * the record shows unsettled, Brunch's live tool-input channel, and keeps the
 * record those two show. Reads only: it sends nothing and answers no call.
 */
export const observeFlue = ({
  client,
  liveToolStream,
  tools,
}: ObserveFlueOptions): ObservationSubscription => {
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
  /**
   * By `submissionId`, the `liveToolRetainedEvents` distinct events its
   * streams gave most recently, kept until the record shows it settled: what decides whether
   * a stream gave something new, and so is reopened at once when it ends. It
   * shows nothing about which events a stream missed, and the input shown is
   * gathered without it.
   */
  const takenEvents = new Map<string, Set<string>>();
  /**
   * Each pending call's input as last parsed, by `toolCallId`: always a
   * prefix of the call's current text, since a call keeps it only while it
   * stays pending on one connection, where its text only grows.
   */
  const parsedInputs = new Map<
    string,
    { readonly inputText: string; readonly input: unknown }
  >();
  let liveInputs: LiveToolInputs = emptyLiveToolInputs;
  /** Whether a parse pass runs, and whether the input changed since it read it. */
  let parseRunning = false;
  let parseDirty = false;
  /** The live input the snapshot last showed. */
  let shownInputs = liveInputs;

  const snapshotOf = (): LiveObservationSnapshot => {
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
              // A browser result stays the server's envelope, as recorded.
              tools,
            ),
      error: observed.error,
      liveToolInputs,
    };
  };
  let snapshot = snapshotOf();

  const publish = () => {
    if (closing.signal.aborted) return;
    shownInputs = liveInputs;
    snapshot = snapshotOf();
    for (const listener of listeners) {
      listener();
    }
  };

  /** Takes `next` as the live input, and forgets the parse of each call it no longer holds. */
  const setLiveInputs = (next: LiveToolInputs) => {
    liveInputs = next;
    for (const toolCallId of parsedInputs.keys()) {
      if (!next.pending.has(toolCallId)) parsedInputs.delete(toolCallId);
    }
  };

  /**
   * Parses each pending call's input whose text changed since its last parse,
   * in arrival order, then shows it. One pass runs at a time: input that
   * changes while it runs asks for one more pass over the latest input, not
   * one per event. Each change replaces a call's pending entry, so a parse
   * starts only for the entry the call holds now, and is kept only if the call
   * still holds that entry when it ends: a parse of text the call has since
   * left (grown past, started again or settled) never shows.
   */
  const parsePending = () => {
    parseDirty = true;
    if (parseRunning) return;
    parseRunning = true;
    const closed = () => closing.signal.aborted;
    const pass = async () => {
      let parsedAny = false;
      try {
        while (parseDirty && !closed()) {
          parseDirty = false;
          // Each change replaces `pending`, so this pass reads the input as it was asked to.
          const { pending } = liveInputs;
          for (const input of pending.values()) {
            if (
              liveInputs.pending.get(input.toolCallId) !== input ||
              parsedInputs.get(input.toolCallId)?.inputText === input.inputText
            ) {
              continue;
            }
            // Each call's text parses after the one before it, in order.
            // eslint-disable-next-line no-await-in-loop
            const parsed = await parsePartialJson(input.inputText);
            if (closed()) return;
            if (liveInputs.pending.get(input.toolCallId) !== input) continue;
            parsedInputs.set(input.toolCallId, {
              inputText: input.inputText,
              input: parsed.value,
            });
            parsedAny = true;
          }
        }
      } finally {
        // Before any later change can ask for a pass, so none is lost.
        parseRunning = false;
      }
      if (parsedAny || shownInputs !== liveInputs) publish();
    };
    void pass();
  };

  /** Takes `event`, starting a new connection's input first when it is the connection's first event. */
  const acceptLive = (event: LiveToolEvent, firstOnConnection: boolean) => {
    if (firstOnConnection) {
      // The submission's input starts again: none of what an earlier connection gave is this one's.
      for (const input of liveInputs.pending.values()) {
        if (input.submissionId !== event.submissionId) continue;
        parsedInputs.delete(input.toolCallId);
      }
    }
    const connected = firstOnConnection
      ? beginLiveToolConnection(liveInputs, event.submissionId)
      : liveInputs;
    const next = admitLiveToolInputs(
      acceptLiveToolEvent(connected, event),
      recordFactsOf(observation.getSnapshot().conversation),
    );
    if (next === liveInputs) return;
    setLiveInputs(next);
    parsePending();
  };

  /**
   * Opens `submissionId`'s live stream; `reopen` runs when the stream ends
   * or fails after it gave an event the observation had not taken before.
   * The input an earlier stream gathered stays shown until this one gives its
   * first event, and from then on only what this one starts.
   */
  const openLiveStream = (submissionId: string, reopen: () => void) => {
    const stream = { stop: new AbortController(), delivered: false };
    liveStreams.set(submissionId, stream);
    let firstOnConnection = true;
    const ended = () => {
      if (stream.stop.signal.aborted) return;
      liveStreams.delete(submissionId);
      if (stream.delivered) reopen();
    };
    readLiveToolStream({
      conversationUrl: client.url,
      onEvent: (event) => {
        acceptLive(event, firstOnConnection);
        firstOnConnection = false;
        let taken = takenEvents.get(submissionId);
        if (taken === undefined) {
          taken = new Set();
          takenEvents.set(submissionId, taken);
        }
        if (takeEvent(taken, event)) stream.delivered = true;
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
   * kept, from which the input is gathered again.
   */
  const openLiveStreams = (state: FlueConversationState | undefined) => {
    const settled = recordFactsOf(state).settledSubmissionIds;
    for (const submissionId of takenEvents.keys()) {
      if (settled.has(submissionId)) takenEvents.delete(submissionId);
    }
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
    setLiveInputs(admitLiveToolInputs(liveInputs, recordFactsOf(state)));
    publish();
  });
  openLiveStreams(observation.getSnapshot().conversation);

  let committedSource: AgentConversationObservationSnapshot | undefined;
  let committedSnapshot: CommittedObservation | undefined;
  const committedSnapshotOf = (): CommittedObservation => {
    const observed = observation.getSnapshot();
    if (observed !== committedSource || committedSnapshot === undefined) {
      committedSource = observed;
      committedSnapshot = {
        phase: observed.phase,
        messages: observed.conversation?.messages,
        ...(observed.conversation === undefined
          ? {}
          : { settlements: observed.conversation.settlements }),
        error: observed.error,
      };
    }
    return committedSnapshot;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh: () => observation.refresh(),
    // Flue's own: it shows itself closed to its listeners once, then drops them.
    committed: {
      getSnapshot: committedSnapshotOf,
      subscribe: (listener) => observation.subscribe(listener),
    },
    close: () => {
      if (closing.signal.aborted) return;
      closing.abort();
      for (const stream of liveStreams.values()) stream.stop.abort();
      liveStreams.clear();
      parsedInputs.clear();
      unsubscribe();
      observation.close();
      listeners.clear();
    },
  };
};
