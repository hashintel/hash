import { ThreadPrimitive } from "@assistant-ui/react";
import { action, type Story, type StoryDefault } from "@lunelson/aesop";
import { useRef, useState } from "react";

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
import {
  anotherPagesTurn,
  closingCommitInNextStep,
  closingCommitInSameStep,
  sendAndReply,
  stopAReply,
} from "../conversation-runtime/testing/scripted-conversations";
import {
  createScriptedSource,
  type ScriptedConversation,
} from "../conversation-runtime/testing/scripted-source";
import { resolveBrunchToolPresentation } from "../tools/brunch-tool-presentation";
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

/** Brunch's title for a running tool, as the panel names it under an answer. */
const toolStatusLabel = (toolName: string) =>
  resolveBrunchToolPresentation({
    toolName,
    state: "pending",
    input: undefined,
    output: undefined,
    error: undefined,
  })?.title;

/**
 * The thread over its composer, as the panel lays them out: one container,
 * which assistant-ui's `ThreadPrimitive.Root` takes as the thread's root.
 */
const Chat = ({
  source,
  sendCount,
}: {
  readonly source: ConversationSource;
  readonly sendCount?: number;
}) => {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  return (
    <ConversationRuntimeProvider source={source}>
      <ThreadPrimitive.Root asChild>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            height: "100vh",
            maxWidth: 480,
          }}
        >
          <Thread toolStatusLabel={toolStatusLabel} sendCount={sendCount} />
          <Composer inputRef={inputRef} textEntry isOpen />
        </div>
      </ThreadPrimitive.Root>
    </ConversationRuntimeProvider>
  );
};

/**
 * Plays a script from its start each time the story mounts: the source is
 * made once per mount, so leaving and coming back starts afresh. It counts
 * the sends the script takes up, as the panel counts its person's sends, so
 * the thread goes to the end on each one; the script's own steps and a send
 * it refuses move nobody.
 */
const Played = ({ script }: { readonly script: ScriptedConversation }) => {
  const [sendCount, setSendCount] = useState(0);
  const [source] = useState(() => {
    const send = script.on?.send;
    return createScriptedSource({
      ...script,
      on:
        send === undefined
          ? script.on
          : {
              ...script.on,
              send: (message, moment) => {
                const steps = send(message, moment);
                if (steps !== undefined) setSendCount((count) => count + 1);
                return steps;
              },
            },
      log: actions,
    });
  });
  return <Chat source={source} sendCount={sendCount} />;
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

export const SendAndReply: Story = () => <Played script={sendAndReply} />;

export const StopAReply: Story = () => <Played script={stopAReply} />;

export const AnotherPagesTurn: Story = () => (
  <Played script={anotherPagesTurn} />
);

export const ClosingCommitInSameStep: Story = () => (
  <Played script={closingCommitInSameStep} />
);

export const ClosingCommitInNextStep: Story = () => (
  <Played script={closingCommitInNextStep} />
);
