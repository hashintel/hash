/**
 * Mounts the panel's contents under `ThreadRuntimeProvider` over a test
 * source (`thread/testing/source`), so a suite can keep mounting the contents
 * from props. The source's view is built from the contents' chat messages
 * with the obvious display defaults; a scenario whose ending those defaults
 * can't say (a Stop before any reply, a reply-less ending) passes its thread
 * messages whole, and browser calls, the notice and `outOfDate` are passed as
 * the view's own fields.
 */

import { useAui } from "@assistant-ui/react";
import { isDataUIPart, isFileUIPart, isTextUIPart } from "ai";
import { useLayoutEffect, useMemo, useState } from "react";

import { responseIndexOf } from "../../thread/reading";
import { source as threadSource } from "../../thread/testing/source";
import { suggestionOf, type PromptChip } from "../chat/prompt-chips";
import { useBrunchThreadRuntime } from "../panel/brunch-thread-runtime";
import {
  PanelContents,
  type PanelContentsProps,
  type OnInteractiveToolSubmit,
} from "../panel/panel-contents";
import {
  ThreadRuntimeProvider,
  type ThreadRuntimeProps,
} from "../thread-runtime";

import type { PetrinautAiMessage } from "../../hosts/petrinaut/chat-message";
import type {
  ThreadActions,
  ThreadView,
  ViewMessage,
  ViewMessagePart,
  ViewMessageStatus,
  ViewUserPart,
} from "../../thread/view";

export type ContentsUnderRuntimeProps = PanelContentsProps &
  Pick<ThreadRuntimeProps, "resendPrompt"> & {
    /** The host's chips, which reach the runtime as its suggestions. */
    promptChips?: readonly PromptChip[];
    /** The composer's text at mount; the composer holds it from then on. */
    input?: string;
    /** A typed send reached the source, with its text. */
    onSubmit?: (text: string) => void;
    /** Stop reached the source. */
    onStop?: () => void;
    /** Tools whose calls the transcript leaves out, as the panel's hidden automatic tools. */
    hiddenToolNames?: ThreadRuntimeProps["hiddenToolNames"];
    /** An interactive tool's answer reached the panel's submit. */
    onInteractiveToolSubmit?: OnInteractiveToolSubmit;
    /**
     * The thread's messages, in place of those built from `messages`, for an
     * ending the defaults don't give: a Stop before any reply or a reply-less
     * ending.
     */
    threadMessages?: ThreadView["messages"];
    /** This page's browser calls by `toolCallId`; none by default. */
    calls?: ThreadView["calls"];
    /** The failure the source's notice shows; a new object is a new failure. */
    notice?: ThreadView["notice"];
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

const noInteractiveTools: NonNullable<PanelContentsProps["interactiveTools"]> =
  [];

const noCalls: ThreadView["calls"] = {};

const isUserPart = (part: ViewMessagePart): part is ViewUserPart =>
  isTextUIPart(part) || isFileUIPart(part) || isDataUIPart(part);

type ViewInputs = Pick<
  ContentsUnderRuntimeProps,
  "messages" | "status" | "stopped" | "threadMessages" | "calls" | "notice"
> & { readonly outOfDate: boolean };

/** Each fixture message's view message, kept while its status holds. */
type MessageCache = WeakMap<
  PetrinautAiMessage,
  { readonly status: string | undefined; readonly message: ViewMessage }
>;

/**
 * An assistant message's status: its durable ending, else the chat's ending
 * or its running state on the turn's response, else complete.
 */
const assistantStatusOf = (
  message: PetrinautAiMessage,
  isResponse: boolean,
  inputs: ViewInputs,
): ViewMessageStatus => {
  if (message.metadata?.stopped || (isResponse && inputs.stopped)) {
    return { type: "incomplete", reason: "cancelled" };
  }
  if (message.metadata?.failed || (isResponse && inputs.status === "error")) {
    return { type: "incomplete", reason: "error" };
  }
  return isResponse &&
    (inputs.status === "submitted" || inputs.status === "streaming")
    ? { type: "running" }
    : { type: "complete" };
};

const viewMessageOf = (
  message: PetrinautAiMessage,
  isResponse: boolean,
  inputs: ViewInputs,
  cache: MessageCache,
): ViewMessage => {
  const status =
    message.role === "assistant"
      ? assistantStatusOf(message, isResponse, inputs)
      : undefined;
  const statusKey = status && JSON.stringify(status);
  const cached = cache.get(message);
  if (cached !== undefined && cached.status === statusKey) {
    return cached.message;
  }
  const {
    stopped: _stopped,
    failed: _failed,
    ...metadata
  } = message.metadata ?? {};
  const base = {
    id: message.id,
    ...(message.metadata === undefined ? {} : { metadata }),
  };
  const viewMessage: ViewMessage =
    message.role === "system"
      ? { ...base, role: "system", parts: message.parts }
      : status === undefined
        ? { ...base, role: "user", parts: message.parts.filter(isUserPart) }
        : { ...base, role: "assistant", parts: message.parts, status };
  cache.set(message, { status: statusKey, message: viewMessage });
  return viewMessage;
};

const sameItems = <Item,>(left: readonly Item[], right: readonly Item[]) =>
  left.length === right.length &&
  left.every((item, index) => item === right[index]);

/** The calls, keeping each earlier entry that says the same thing. */
const keptCallsOf = (
  calls: ThreadView["calls"],
  previous: ThreadView["calls"],
): ThreadView["calls"] => {
  const kept: Record<string, ThreadView["calls"][string]> = {};
  for (const [toolCallId, entry] of Object.entries(calls)) {
    const earlier = previous[toolCallId];
    kept[toolCallId] =
      earlier !== undefined && JSON.stringify(earlier) === JSON.stringify(entry)
        ? earlier
        : entry;
  }
  const ids = Object.keys(kept);
  return ids.length === Object.keys(previous).length &&
    ids.every((toolCallId) => kept[toolCallId] === previous[toolCallId])
    ? previous
    : kept;
};

/**
 * The view the inputs describe, keeping the previous view's objects for
 * everything that did not change, as a real source must.
 */
const viewOf = (
  inputs: ViewInputs,
  cache: MessageCache,
  previous: ThreadView | undefined,
): ThreadView => {
  const isRunning =
    inputs.status === "submitted" || inputs.status === "streaming";
  const responseIndex = responseIndexOf(inputs.messages);
  const built =
    inputs.threadMessages ??
    inputs.messages.map((message, index) =>
      viewMessageOf(message, index === responseIndex, inputs, cache),
    );
  const messages =
    previous !== undefined && sameItems(built, previous.messages)
      ? previous.messages
      : built;
  const calls = keptCallsOf(inputs.calls ?? noCalls, previous?.calls ?? {});
  const next: ThreadView = {
    messages,
    isRunning,
    stopPending: false,
    mayStop: isRunning,
    calls,
    outOfDate: inputs.outOfDate ? "reconnecting" : false,
    notice: inputs.notice,
  };
  return previous !== undefined &&
    previous.messages === next.messages &&
    previous.calls === next.calls &&
    previous.isRunning === next.isRunning &&
    previous.outOfDate === next.outOfDate &&
    previous.notice === next.notice
    ? previous
    : next;
};

type Handlers = Pick<
  ContentsUnderRuntimeProps,
  "status" | "onSubmit" | "onStop"
>;

/**
 * One mount's source and message cache. Its actions read the handlers last
 * set, so they stay bound to the latest props after a rerender.
 */
const createHarness = (
  initial: (cache: MessageCache) => ThreadView,
  initialHandlers: Handlers,
  countTypedSend: () => void,
) => {
  let handlers = initialHandlers;
  const cache: MessageCache = new WeakMap();
  const actions: ThreadActions = {
    send: ({ text }) => {
      // A source refuses a send while a reply runs.
      if (handlers.status === "submitted" || handlers.status === "streaming") {
        return;
      }
      countTypedSend();
      handlers.onSubmit?.(text);
    },
    stop: () => handlers.onStop?.(),
    respondToApproval: () => {},
    retrySend: () => {},
    reconnect: () => {},
    dismissNotice: () => {},
  };
  return {
    cache,
    source: threadSource(initial(cache), actions),
    setHandlers: (next: Handlers) => {
      handlers = next;
    },
  };
};

export const PanelContentsUnderRuntime = ({
  resendPrompt,
  promptChips,
  input,
  onSubmit,
  onStop,
  hiddenToolNames,
  onInteractiveToolSubmit,
  threadMessages,
  calls,
  notice,
  outOfDate = false,
  ...props
}: ContentsUnderRuntimeProps) => {
  const inputs: ViewInputs = {
    messages: props.messages,
    status: props.status,
    stopped: props.stopped,
    threadMessages,
    calls,
    notice,
    outOfDate,
  };
  // Counts typed sends that reach the source, as the panel counts this
  // page's sends for the thread.
  const [typedSendCount, setTypedSendCount] = useState(0);
  const [harness] = useState(() =>
    createHarness(
      (cache) => viewOf(inputs, cache, undefined),
      { status: props.status, onSubmit, onStop },
      () => setTypedSendCount((count) => count + 1),
    ),
  );
  const { source } = harness;
  // The actions read the latest handlers and status when they run.
  useLayoutEffect(() => {
    harness.setHandlers({ status: props.status, onSubmit, onStop });
  });
  // Each commit sets the view its props describe; an unchanged view keeps
  // its object, so the source publishes nothing new.
  useLayoutEffect(() => {
    const previous = source.getView();
    const next = viewOf(inputs, harness.cache, previous);
    if (next !== previous) source.set(next);
  });
  const suggestions = useMemo(
    () => promptChips?.map(suggestionOf),
    [promptChips],
  );
  const threadRuntime = useBrunchThreadRuntime({
    interactiveTools: props.interactiveTools ?? noInteractiveTools,
    hiddenToolNames,
    onInteractiveToolSubmit,
  });
  return (
    <ThreadRuntimeProvider
      source={source}
      resendPrompt={resendPrompt}
      suggestions={suggestions}
      {...threadRuntime}
    >
      <SeedDraft text={input} />
      <PanelContents {...props} sendCount={props.sendCount ?? typedSendCount} />
    </ThreadRuntimeProvider>
  );
};
