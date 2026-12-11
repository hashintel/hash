/**
 * The pieces of Brunch's transcript the thread doesn't draw from the
 * runtime: the Activity fold (reasoning, tool rows and approvals), cards, what
 * earlier Voice turns left, and the host's system notes. The thread places
 * them by message id; they read the panel's own messages through a host
 * store, which keeps each message's entry while that message is unchanged, so
 * a finished message's pieces don't render when another message streams.
 */

import {
  createContext,
  memo,
  type ReactNode,
  use,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";

import {
  answerStyle,
  ThreadSystemNote,
  type ThreadPieceProps,
} from "../../thread";
import { BrunchWorkFold } from "./brunch-transcript/brunch-work-fold";
import { VoiceInputProvenance } from "./brunch-transcript/voice-input-provenance";
import { ExperimentCard } from "./experiment-card";
import {
  getMessageRenderItems,
  type MessageRenderItems,
} from "./get-message-render-items";
import { AiAssistantReasoning } from "./reasoning";
import { StreamingWords } from "./streaming-words";
import { AiAssistantToolList } from "./tool-list";

import type { PetrinautAiInteractiveTool } from "../../ai-interactive-tool";
import type {
  PetrinautAiAssistant,
  PetrinautAiToolPresentationResolver,
} from "../../petrinaut";
import type { AiToolTarget } from "../tool-summaries";
import type { PetrinautAiMessage } from "../types";
import type { AiExperimentState } from "./experiment-card";
import type { OnInteractiveToolSubmit } from "./tool-list";

/** What the pieces call when the person acts, read only then. */
export type TranscriptHandlers = {
  readonly onInteractiveToolSubmit?: OnInteractiveToolSubmit;
  readonly onSelectToolTarget?: (target: AiToolTarget) => void;
  readonly onCancelExperiment?: (toolCallId: string) => void;
};

/** What the host hands the pieces on each render. */
export type TranscriptHostInputs = {
  /** The display messages the thread's messages came from, by the same ids. */
  readonly messages: readonly PetrinautAiMessage[];
  readonly interactiveTools: readonly PetrinautAiInteractiveTool[];
  readonly resolveToolPresentation?: PetrinautAiToolPresentationResolver;
  readonly hiddenToolNames?: ReadonlySet<string>;
  readonly experimentStates?: Record<string, AiExperimentState>;
  readonly renderSystemMessage?: PetrinautAiAssistant["renderSystemMessage"];
  /** An experiment card offers Cancel. */
  readonly offersExperimentCancel?: boolean;
};

type HostMessage = {
  readonly message: PetrinautAiMessage;
  readonly items: MessageRenderItems;
};

type CachedHostMessage = HostMessage & {
  readonly interactiveTools: TranscriptHostInputs["interactiveTools"];
  readonly resolveToolPresentation: TranscriptHostInputs["resolveToolPresentation"];
  readonly hiddenToolNames: TranscriptHostInputs["hiddenToolNames"];
};

const emptyInputs: TranscriptHostInputs = {
  messages: [],
  interactiveTools: [],
};

/**
 * The host's side of the transcript. `update` takes the inputs while the host
 * renders; `publish`, after commit, tells the pieces. `getMessage` returns the
 * same entry while the source message and the tool configuration keep their
 * identity.
 */
const createTranscriptHost = () => {
  const listeners = new Set<() => void>();
  const entries = new WeakMap<PetrinautAiMessage, CachedHostMessage>();
  let inputs = emptyInputs;
  let published = inputs;
  let messagesById = new Map<string, PetrinautAiMessage>();
  const handlers = { current: {} as TranscriptHandlers };
  return {
    handlers,
    setHandlers: (next: TranscriptHandlers) => {
      handlers.current = next;
    },
    update: (next: TranscriptHostInputs) => {
      if (next.messages !== inputs.messages) {
        messagesById = new Map(
          next.messages.map((message) => [message.id, message]),
        );
      }
      inputs = next;
    },
    publish: () => {
      if (published === inputs) return;
      published = inputs;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getMessage: (messageId: string): HostMessage | undefined => {
      const message = messagesById.get(messageId);
      if (message === undefined) return undefined;
      const { interactiveTools, resolveToolPresentation, hiddenToolNames } =
        inputs;
      const cached = entries.get(message);
      if (
        cached !== undefined &&
        cached.interactiveTools === interactiveTools &&
        cached.resolveToolPresentation === resolveToolPresentation &&
        cached.hiddenToolNames === hiddenToolNames
      ) {
        return cached;
      }
      const entry: CachedHostMessage = {
        message,
        items: getMessageRenderItems(
          message,
          interactiveTools,
          resolveToolPresentation,
          hiddenToolNames,
        ),
        interactiveTools,
        resolveToolPresentation,
        hiddenToolNames,
      };
      entries.set(message, entry);
      return entry;
    },
    getExperimentState: (toolCallId: string) =>
      inputs.experimentStates?.[toolCallId],
    offersExperimentCancel: () => inputs.offersExperimentCancel === true,
    getRenderSystemMessage: () => inputs.renderSystemMessage,
  };
};

type TranscriptHost = ReturnType<typeof createTranscriptHost>;

const TranscriptHostContext = createContext<TranscriptHost | null>(null);

const useTranscriptHost = () => {
  const host = use(TranscriptHostContext);
  if (host === null) {
    throw new Error(
      "A transcript piece should render inside BrunchTranscriptHost",
    );
  }
  return host;
};

const useHostMessage = (messageId: string) => {
  const host = useTranscriptHost();
  return useSyncExternalStore(host.subscribe, () => host.getMessage(messageId));
};

/**
 * Gives the pieces below it the panel's messages and tool configuration. The
 * store takes them while this renders, before the pieces below it do.
 */
export const BrunchTranscriptHost = ({
  handlers,
  children,
  ...inputs
}: TranscriptHostInputs & {
  handlers: TranscriptHandlers;
  children: ReactNode;
}) => {
  // The store takes its inputs during render, which the compiler would hold
  // to the first render's values.
  "use no memo";
  const [host] = useState(createTranscriptHost);
  host.update(inputs);
  useLayoutEffect(() => {
    host.setHandlers(handlers);
    host.publish();
  });
  return <TranscriptHostContext value={host}>{children}</TranscriptHostContext>;
};

const ExperimentCardPiece = ({
  part,
}: {
  part: Parameters<typeof ExperimentCard>[0]["part"];
}) => {
  const host = useTranscriptHost();
  const state = useSyncExternalStore(host.subscribe, () =>
    host.getExperimentState(part.toolCallId),
  );
  const cancellable = useSyncExternalStore(
    host.subscribe,
    host.offersExperimentCancel,
  );
  return (
    <ExperimentCard
      part={part}
      state={state}
      onCancel={
        cancellable
          ? (toolCallId) =>
              host.handlers.current.onCancelExperiment?.(toolCallId)
          : undefined
      }
      onSelectToolTarget={(target) =>
        host.handlers.current.onSelectToolTarget?.(target)
      }
    />
  );
};

const SystemNotePiece = ({ messageId }: { messageId: string }) => {
  const host = useTranscriptHost();
  const entry = useHostMessage(messageId);
  const renderSystemMessage = useSyncExternalStore(
    host.subscribe,
    host.getRenderSystemMessage,
  );
  if (entry === undefined) return null;
  const content = renderSystemMessage?.(entry.message);
  return content === undefined ? (
    <ThreadSystemNote
      text={entry.items.answers.map((item) => item.part.text).join("\n")}
    />
  ) : (
    <ThreadSystemNote>{content}</ThreadSystemNote>
  );
};

const UserPiece = ({ messageId }: { messageId: string }) => {
  const entry = useHostMessage(messageId);
  const brief = entry?.items.brief;
  return brief ? <VoiceInputProvenance brief={brief} /> : null;
};

const BeforeAnswerPiece = ({
  messageId,
  active,
  stopped,
}: Omit<ThreadPieceProps, "place">) => {
  const host = useTranscriptHost();
  const entry = useHostMessage(messageId);
  if (entry === undefined) return null;
  const { work, brief, voiceAgentReply } = entry.items;
  const awaitingApproval = work.tools.some(
    (tool) => tool.interactive && tool.state === "input-available",
  );
  const workStatus = stopped
    ? "stopped"
    : awaitingApproval
      ? "approval"
      : active
        ? "streaming"
        : "settled";
  // The thread's own indicator says a reply with nothing in it is working, so
  // the fold draws only when the reply has reasoning or calls to hold.
  const showWork = work.reasoning.length > 0 || work.tools.length > 0;
  return (
    <>
      {brief && <VoiceInputProvenance brief={brief} />}
      {voiceAgentReply && (
        <div
          className={answerStyle}
          data-answer="voice-reply"
          aria-busy={voiceAgentReply.state === "streaming"}
        >
          <StreamingWords
            text={voiceAgentReply.text}
            streaming={voiceAgentReply.state === "streaming"}
          />
        </div>
      )}
      {showWork && (
        <BrunchWorkFold status={workStatus} preserveOpen>
          {work.reasoning.map((item) => (
            <AiAssistantReasoning
              key={item.key}
              isStreaming={active && item.part.state === "streaming"}
              expandWhileStreaming
              part={item.part}
            />
          ))}
          <AiAssistantToolList
            tools={work.tools}
            active={active}
            stopped={stopped}
            preserveOpen
            onInteractiveToolSubmit={(params) =>
              host.handlers.current.onInteractiveToolSubmit?.(params)
            }
            onSelectToolTarget={(target) =>
              host.handlers.current.onSelectToolTarget?.(target)
            }
          />
        </BrunchWorkFold>
      )}
    </>
  );
};

const AfterAnswerPiece = ({ messageId }: { messageId: string }) => {
  const host = useTranscriptHost();
  const entry = useHostMessage(messageId);
  if (entry === undefined) return null;
  const { cards, voiceAgentWrapUp } = entry.items;
  return (
    <>
      {cards.map((item) =>
        item.type === "experiment" ? (
          <ExperimentCardPiece key={item.key} part={item.part} />
        ) : (
          <AiAssistantToolList
            key={item.key}
            tools={[item.tool]}
            producedCard
            onInteractiveToolSubmit={(params) =>
              host.handlers.current.onInteractiveToolSubmit?.(params)
            }
            onSelectToolTarget={(target) =>
              host.handlers.current.onSelectToolTarget?.(target)
            }
          />
        ),
      )}
      {voiceAgentWrapUp && (
        <div
          className={answerStyle}
          data-answer="voice-wrap-up"
          aria-busy={voiceAgentWrapUp.state === "streaming"}
        >
          <StreamingWords
            text={voiceAgentWrapUp.text}
            streaming={voiceAgentWrapUp.state === "streaming"}
          />
        </div>
      )}
    </>
  );
};

/** The thread's `HostPiece`: Brunch's component for each place. */
export const BrunchTranscriptPiece = memo(
  ({ messageId, place, active, stopped }: ThreadPieceProps) => {
    switch (place) {
      case "system-note":
        return <SystemNotePiece messageId={messageId} />;
      case "after-user-text":
        return <UserPiece messageId={messageId} />;
      case "before-answer":
        return (
          <BeforeAnswerPiece
            messageId={messageId}
            active={active}
            stopped={stopped}
          />
        );
      case "after-answer":
        return <AfterAnswerPiece messageId={messageId} />;
    }
  },
);
BrunchTranscriptPiece.displayName = "BrunchTranscriptPiece";
