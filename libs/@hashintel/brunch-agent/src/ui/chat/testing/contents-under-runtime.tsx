/**
 * Mounts the panel's contents under `ConversationRuntimeProvider` over a
 * source built from the contents' own props, as the panel's bridge builds one
 * from its controller, so a suite can keep mounting the contents from props.
 */

import { useAui } from "@assistant-ui/react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  ConversationRuntimeProvider,
  type ConversationRuntimeProviderProps,
} from "../../conversation-runtime";
import {
  AiAssistantContents,
  type AiAssistantContentsProps,
  type OnInteractiveToolSubmit,
} from "../ai-assistant-panel/ai-assistant-contents";
import { useBrunchThreadRuntime } from "../ai-assistant-panel/brunch-thread-runtime";
import {
  conversationViewOf,
  createConversationSourceStore,
  responseIndexOf,
  type BridgeHandlers,
  type BridgeViewInputs,
} from "../ai-assistant-panel/use-panel-conversation/conversation-source";
import { suggestionOf, type PromptChip } from "../prompt-chips";

export type ContentsUnderRuntimeProps = AiAssistantContentsProps &
  Pick<ConversationRuntimeProviderProps, "resendPrompt"> & {
    /** The host's chips, which reach the runtime as its suggestions. */
    promptChips?: readonly PromptChip[];
    /** The composer's text at mount; the composer holds it from then on. */
    input?: string;
    /** A typed send reached the source, with its text. */
    onSubmit?: (text: string) => void;
    /** Stop reached the source. */
    onStop?: () => void;
    /** The turn ended because a tool follow-up came back with nothing. */
    noReply?: boolean;
    /** Tools whose calls the transcript leaves out, as the panel's hidden automatic tools. */
    hiddenToolNames?: ConversationRuntimeProviderProps["hiddenToolNames"];
    /** An interactive tool's answer reached the panel's submit. */
    onInteractiveToolSubmit?: OnInteractiveToolSubmit;
    /** This page's browser calls and the approval gate's word on them; none by default. */
    browserCalls?: BridgeViewInputs["calls"];
    /** The failure the source's notice shows, as the panel's latest error. */
    notice?: Error;
    /** The conversation is reconnecting and shows the last record it had. */
    outOfDate?: boolean;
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

const noInteractiveTools: NonNullable<
  AiAssistantContentsProps["interactiveTools"]
> = [];

const noBrowserCalls: BridgeViewInputs["calls"] = {
  isBrowserTool: () => false,
  waiting: new Set(),
  deliveredHere: () => false,
  approvals: undefined,
};

/**
 * The bridge's inputs the props describe: a Stop, a failure and a reply-less
 * ending are anchored to the turn's response, as the panel anchors a Stop to
 * the last message it holds and resolves a reply-less ending against the
 * messages under any spoken line.
 */
const inputsOf = (props: ContentsUnderRuntimeProps): BridgeViewInputs => {
  const response = props.messages[responseIndexOf(props.messages)];
  return {
    messages: props.messages,
    isRunning: props.status === "submitted" || props.status === "streaming",
    stoppedMessageId: props.stopped ? (response?.id ?? null) : null,
    noReplyMessageId: props.noReply ? (response?.id ?? null) : null,
    failedMessageId: props.status === "error" ? (response?.id ?? null) : null,
    sendingMessageId: null,
    awaitingReplyToSend: false,
    unconfirmedMessageId: null,
    stopPending: false,
    calls: props.browserCalls ?? noBrowserCalls,
    outOfDate: props.outOfDate ?? false,
    notice: props.notice,
  };
};

export const AiAssistantContentsUnderRuntime = ({
  resendPrompt,
  promptChips,
  noReply,
  input,
  onSubmit,
  onStop,
  hiddenToolNames,
  onInteractiveToolSubmit,
  browserCalls,
  notice,
  outOfDate,
  ...props
}: ContentsUnderRuntimeProps) => {
  // The source takes its view while this renders, as the panel's bridge does.
  "use no memo";
  const propsRef = useRef({ ...props, onSubmit, onStop });
  // The handlers read the latest props when they run, in an event.
  useLayoutEffect(() => {
    propsRef.current = { ...props, onSubmit, onStop };
  });
  // Counts typed sends that reach the source, as the bridge counts this
  // page's sends for the thread.
  const [typedSendCount, setTypedSendCount] = useState(0);
  const inputs = inputsOf({
    ...props,
    noReply,
    browserCalls,
    notice,
    outOfDate,
  });
  const [store] = useState(() =>
    createConversationSourceStore(
      (): BridgeHandlers => ({
        isRunning: () =>
          propsRef.current.status === "submitted" ||
          propsRef.current.status === "streaming",
        refuseBusySend: () => {},
        submitTypedText: (text) => {
          setTypedSendCount((count) => count + 1);
          propsRef.current.onSubmit?.(text);
        },
        stop: () => propsRef.current.onStop?.(),
        resolveApproval: () => {},
        retrySend: () => {},
        dismissNotice: () => {},
      }),
      conversationViewOf(inputs),
    ),
  );
  const suggestions = useMemo(
    () => promptChips?.map(suggestionOf),
    [promptChips],
  );
  store.update(conversationViewOf(inputs));
  useLayoutEffect(() => store.publish());
  const threadRuntime = useBrunchThreadRuntime({
    interactiveTools: props.interactiveTools ?? noInteractiveTools,
    hiddenToolNames,
    onInteractiveToolSubmit,
  });
  return (
    <ConversationRuntimeProvider
      source={store.source}
      resendPrompt={resendPrompt}
      suggestions={suggestions}
      {...threadRuntime}
    >
      <SeedDraft text={input} />
      <AiAssistantContents
        {...props}
        sendCount={props.sendCount ?? typedSendCount}
      />
    </ConversationRuntimeProvider>
  );
};
