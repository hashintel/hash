/**
 * The chat's one stateful piece: the thread, the turn in flight, and the
 * author's decisions on proposals. The turn itself runs outside React in
 * `turn.ts`; this holds its result and its stop.
 */

import { useRef, useState } from "react";

import { agentClient, type TurnOptions } from "./client";
import {
  ask,
  emptyThread,
  isRunning,
  settleProposal,
  type Thread,
} from "./thread";
import { runChatTurn } from "./turn";

export const useChat = () => {
  const [thread, setThread] = useState<Thread>(emptyThread);
  const turn = useRef<AbortController | null>(null);
  const running = isRunning(thread);

  const send = (options: TurnOptions): void => {
    if (running) {
      return;
    }
    const controller = new AbortController();
    turn.current = controller;
    setThread((current) => ask(current, options.text, crypto.randomUUID()));
    void runChatTurn({
      conversationId: thread.conversationId,
      options,
      signal: controller.signal,
      update: setThread,
    }).then(() => {
      if (turn.current === controller) {
        turn.current = null;
      }
    });
  };

  const stop = (): void => {
    turn.current?.abort();
  };

  /** Throws the server's reason when it refuses, for the card to show. */
  const decide = async (
    proposalId: string,
    decision: "accept" | "reject",
  ): Promise<void> => {
    if (thread.conversationId === null) {
      return;
    }
    const proposal = await agentClient.decide(
      thread.conversationId,
      proposalId,
      decision,
    );
    setThread((current) => settleProposal(current, proposal));
  };

  const reset = (): void => {
    stop();
    setThread(emptyThread);
  };

  return { thread, running, send, stop, decide, reset };
};
