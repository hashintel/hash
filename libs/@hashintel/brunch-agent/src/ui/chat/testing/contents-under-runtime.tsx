/**
 * Mounts the panel's contents under `ConversationRuntimeProvider` over a
 * source built from the contents' own props, as the panel's bridge builds one
 * from its controller, so a suite can keep mounting the contents from props.
 */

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
  /** The turn ended because a tool follow-up came back with nothing. */
  noReply?: boolean;
};

const noBrowserCalls: BridgeViewInputs["calls"] = {
  isBrowserTool: () => false,
  waiting: new Set(),
  deliveredHere: () => false,
  approvals: undefined,
};

/**
 * The bridge's inputs the props describe: a Stop is anchored to the turn's
 * response, as the panel anchors it to the last message it holds, and a
 * reply-less ending to the last assistant message.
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
    lastTurnFailed: props.status === "error",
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
  ...props
}: ContentsUnderRuntimeProps) => {
  // The source takes its view while this renders, as the panel's bridge does.
  "use no memo";
  const propsRef = useRef(props);
  propsRef.current = props;
  const inputs = inputsOf({ ...props, noReply });
  const [store] = useState(() =>
    createConversationSourceStore(
      (): BridgeHandlers => ({
        isRunning: () =>
          propsRef.current.status === "submitted" ||
          propsRef.current.status === "streaming",
        refuseBusySend: () => {},
        submitTypedText: () => propsRef.current.onSubmit(),
        stop: () => propsRef.current.onStop(),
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
      <AiAssistantContents {...props} />
    </ConversationRuntimeProvider>
  );
};
