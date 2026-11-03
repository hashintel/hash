/**
 * One question's turn against the API, outside React: open the turn, feed
 * each streamed event through the thread's transitions, and end the
 * answer however the stream ends. A conversation the server no longer
 * has, after a restart, is started again.
 */

import { AgentApiError, agentClient, type TurnOptions } from "./client";
import { applyEvent, failTurn, withConversation, type Thread } from "./thread";

import type { ServerEvent } from "./protocol";

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const openTurn = async (
  conversationId: string | null,
  options: TurnOptions,
  signal: AbortSignal,
): Promise<{
  conversationId: string;
  events: AsyncGenerator<ServerEvent>;
}> => {
  const id = conversationId ?? (await agentClient.createConversation());
  const events = agentClient.turn(id, options, signal);
  // The request goes out on the first pull, so a lost conversation shows here.
  const first = await events.next().catch((cause: unknown) => {
    if (
      conversationId !== null &&
      cause instanceof AgentApiError &&
      cause.status === 404
    ) {
      return null;
    }
    throw cause;
  });
  if (first === null) {
    return openTurn(null, options, signal);
  }
  const replay = async function* (): AsyncGenerator<ServerEvent> {
    if (first.done !== true) {
      yield first.value;
    }
    yield* events;
  };
  return { conversationId: id, events: replay() };
};

export interface ChatTurn {
  conversationId: string | null;
  options: TurnOptions;
  signal: AbortSignal;
  /** Applies a change to the thread the turn belongs to. */
  update: (change: (thread: Thread) => Thread) => void;
}

/** Runs to the end of the answer; never throws, a failure ends the answer. */
export const runChatTurn = async ({
  conversationId,
  options,
  signal,
  update,
}: ChatTurn): Promise<void> => {
  let ended = false;
  try {
    const opened = await openTurn(conversationId, options, signal);
    if (signal.aborted) {
      return;
    }
    update((thread) => withConversation(thread, opened.conversationId));
    for await (const event of opened.events) {
      ended ||= event.type === "done" || event.type === "error";
      update((thread) => applyEvent(thread, event));
    }
    if (!ended) {
      update((thread) =>
        failTurn(thread, "The answer stopped before it finished."),
      );
    }
  } catch (cause) {
    update((thread) =>
      failTurn(thread, signal.aborted ? "Stopped." : messageOf(cause)),
    );
  }
};
