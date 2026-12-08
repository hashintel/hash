/**
 * Mounts the panel's contents under `ConversationRuntimeProvider` over a
 * source built from the contents' own props, as the panel's bridge builds one
 * from its controller, so a suite can keep mounting the contents from props.
 */

import { useAui } from "@assistant-ui/react";
import { useLayoutEffect, useRef, useState } from "react";

import { ConversationRuntimeProvider } from "../../conversation-runtime";
import {
  AiAssistantContents,
  type AiAssistantContentsProps,
} from "../ai-assistant-panel/ai-assistant-contents";
import {
  conversationViewOf,
  createConversationSourceStore,
  responseIndexOf,
  type BridgeHandlers,
  type BridgeViewInputs,
} from "../ai-assistant-panel/use-panel-conversation/conversation-source";

export type ContentsUnderRuntimeProps = AiAssistantContentsProps & {
  /** The composer's text at mount; the composer holds it from then on. */
  input?: string;
  /** A typed send reached the source. */
  onSubmit?: () => void;
  /** Stop reached the source. */
  onStop?: () => void;
  /** The turn ended because a tool follow-up came back with nothing. */
  noReply?: boolean;
};

/** Writes the initial draft into the composer once, and never reads it back. */
const SeedDraft = ({ text }: { text: string | undefined }) => {
  const aui = useAui();
  const [initial] = useState(text);
  useLayoutEffect(() => {
    if (initial) aui.composer().setText(initial);
  }, [aui, initial]);
  return null;
};

const noBrowserCalls: BridgeViewInputs["calls"] = {
  isBrowserTool: () => false,
  waiting: new Set(),
  deliveredHere: () => false,
  approvals: undefined,
};

/**
 * The bridge's inputs the props describe: a Stop and a failure are anchored to
 * the turn's response, as the panel anchors a Stop to the last message it
 * holds, and a reply-less ending to the last assistant message.
 */
const inputsOf = (props: ContentsUnderRuntimeProps): BridgeViewInputs => {
  const response = props.messages[responseIndexOf(props.messages)];
  const lastAssistant = props.messages.findLast(
    (message) => message.role === "assistant",
  );
  return {
    messages: props.messages,
    isRunning: props.status === "submitted" || props.status === "streaming",
    stoppedMessageId: props.stopped ? (response?.id ?? null) : null,
    noReplyMessageId: props.noReply ? (lastAssistant?.id ?? null) : null,
    failedMessageId: props.status === "error" ? (response?.id ?? null) : null,
    sendingMessageId: null,
    unconfirmedMessageId: null,
    stopPending: false,
    calls: noBrowserCalls,
    outOfDate: false,
    notice: undefined,
  };
};

export const AiAssistantContentsUnderRuntime = ({
  noReply,
  input,
  onSubmit,
  onStop,
  ...props
}: ContentsUnderRuntimeProps) => {
  // The source takes its view while this renders, as the panel's bridge does.
  "use no memo";
  const propsRef = useRef({ ...props, onSubmit, onStop });
  // The handlers read the latest props when they run, in an event.
  useLayoutEffect(() => {
    propsRef.current = { ...props, onSubmit, onStop };
  });
  const inputs = inputsOf({ ...props, noReply });
  const [store] = useState(() =>
    createConversationSourceStore(
      (): BridgeHandlers => ({
        isRunning: () =>
          propsRef.current.status === "submitted" ||
          propsRef.current.status === "streaming",
        refuseBusySend: () => {},
        submitTypedText: () => propsRef.current.onSubmit?.(),
        stop: () => propsRef.current.onStop?.(),
        resolveApproval: () => {},
        retrySend: () => {},
        dismissNotice: () => {},
      }),
      conversationViewOf(inputs),
    ),
  );
  store.update(conversationViewOf(inputs));
  useLayoutEffect(() => store.publish());
  return (
    <ConversationRuntimeProvider source={store.source}>
      <SeedDraft text={input} />
      <AiAssistantContents {...props} />
    </ConversationRuntimeProvider>
  );
};
