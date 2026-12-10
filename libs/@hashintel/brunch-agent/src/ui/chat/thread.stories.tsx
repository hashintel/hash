import { action, type Story, type StoryDefault } from "@lunelson/aesop";
import { useRef } from "react";

import { ConversationRuntimeProvider } from "../conversation-runtime";
import { fixedSource } from "../conversation-runtime/testing/fixed-source";
import {
  emptyThread,
  failedTurn,
  finishedReply,
  longConversation,
  noReply,
  stoppedReply,
} from "../conversation-runtime/testing/fixed-views";
import { Composer } from "./composer";
import { Thread } from "./thread";

import type {
  ConversationActions,
  ConversationSource,
} from "../../client/conversation/conversation-view";

const actions: ConversationActions = {
  send: action("send"),
  stop: action("stop"),
  respondToApproval: action("respondToApproval"),
  retrySend: action("retrySend"),
  dismissNotice: action("dismissNotice"),
};

const emptyThreadSource = fixedSource(emptyThread, actions);
const longConversationSource = fixedSource(longConversation, actions);
const finishedReplySource = fixedSource(finishedReply, actions);
const stoppedReplySource = fixedSource(stoppedReply, actions);
const failedTurnSource = fixedSource(failedTurn, actions);
const noReplySource = fixedSource(noReply, actions);

/** The thread over its composer, as the panel lays them out. */
const Chat = ({ source }: { readonly source: ConversationSource }) => {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  return (
    <ConversationRuntimeProvider source={source}>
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

export default { title: "Chat / Thread" } satisfies StoryDefault;

export const EmptyThread: Story = () => <Chat source={emptyThreadSource} />;

export const LongConversation: Story = () => (
  <Chat source={longConversationSource} />
);

export const FinishedReply: Story = () => <Chat source={finishedReplySource} />;

export const StoppedReply: Story = () => <Chat source={stoppedReplySource} />;

export const FailedTurn: Story = () => <Chat source={failedTurnSource} />;

export const NoReply: Story = () => <Chat source={noReplySource} />;
