/** What the cards deep in a thread need from the chat, without threading props. */

import { createContext, use } from "react";

import type { AgentSettings } from "../protocol";

export interface ChatServices {
  mode: AgentSettings["mode"];
  decide: (proposalId: string, decision: "accept" | "reject") => Promise<void>;
}

export const ChatContext = createContext<ChatServices | null>(null);

export const useChatServices = (): ChatServices => {
  const services = use(ChatContext);
  if (services === null) {
    throw new Error("useChatServices should be called inside a ChatContext");
  }
  return services;
};
