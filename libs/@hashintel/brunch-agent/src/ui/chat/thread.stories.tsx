import { action, type Story, type StoryDefault } from "@lunelson/aesop";
import { useRef } from "react";

import { ConversationRuntimeProvider } from "../conversation-runtime";
import { Composer } from "./composer";
import { Thread } from "./thread";

import type {
  ConversationSource,
  ConversationView,
} from "../../client/conversation/conversation-view";

const finishedReply: ConversationView = {
  messages: [
    {
      id: "user-1",
      role: "user",
      parts: [{ type: "text", text: "Model a coffee shop's order queue." }],
    },
    {
      id: "assistant-1",
      role: "assistant",
      status: { type: "complete" },
      parts: [
        {
          type: "text",
          text: "Orders arrive, wait in a queue, and a barista serves them one at a time.",
        },
      ],
    },
  ],
  isRunning: false,
  stopPending: false,
  mayStop: false,
  calls: {},
  outOfDate: false,
  notice: undefined,
};

const fixedSource = (view: ConversationView): ConversationSource => ({
  subscribe: () => () => {},
  getView: () => view,
  actions: {
    send: action("send"),
    stop: action("stop"),
    respondToApproval: action("respondToApproval"),
    retrySend: action("retrySend"),
    dismissNotice: action("dismissNotice"),
  },
});

const finishedReplySource = fixedSource(finishedReply);

export default { title: "Chat / Thread" } satisfies StoryDefault;

export const FinishedReply: Story = () => {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  return (
    <ConversationRuntimeProvider source={finishedReplySource}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100vh",
          maxWidth: 480,
        }}
      >
        <Thread />
        <Composer inputRef={inputRef} textEntry isOpen />
      </div>
    </ConversationRuntimeProvider>
  );
};
