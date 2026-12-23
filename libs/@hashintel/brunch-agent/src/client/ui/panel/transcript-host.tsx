/**
 * The pieces of Brunch's transcript the thread doesn't draw from the
 * runtime: what earlier Voice turns left, and the host's system notes. The thread places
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
} from "../chat/thread";
import {
  getMessageRenderItems,
  type MessageRenderItems,
} from "./transcript-host/get-message-render-items";
import { StreamingWords } from "./transcript-host/streaming-words";
import { VoiceInputProvenance } from "./transcript-host/voice-input-provenance";

import type { PetrinautAiMessage } from "../../hosts/petrinaut/chat-message";
import type { BrunchPanelConfig } from "./petrinaut";

/** What the host hands the pieces on each render. */
type TranscriptHostInputs = {
  /** The display messages the thread's messages came from, by the same ids. */
  readonly messages: readonly PetrinautAiMessage[];
  readonly renderSystemMessage?: BrunchPanelConfig["renderSystemMessage"];
};

type HostMessage = {
  readonly message: PetrinautAiMessage;
  readonly items: MessageRenderItems;
};

/**
 * The host's side of the transcript. Starts with the initial inputs and
 * publishes updates after commit; `getMessage` returns the same entry while
 * the source message keeps its identity.
 */
const createTranscriptHost = (initial: TranscriptHostInputs) => {
  const listeners = new Set<() => void>();
  const entries = new WeakMap<PetrinautAiMessage, HostMessage>();
  let inputs = initial;
  let messagesById = new Map(
    initial.messages.map((message) => [message.id, message]),
  );
  return {
    publish: (next: TranscriptHostInputs) => {
      if (
        next.messages === inputs.messages &&
        next.renderSystemMessage === inputs.renderSystemMessage
      ) {
        return;
      }
      if (next.messages !== inputs.messages) {
        messagesById = new Map(
          next.messages.map((message) => [message.id, message]),
        );
      }
      inputs = next;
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
      const cached = entries.get(message);
      if (cached !== undefined) return cached;
      const entry: HostMessage = {
        message,
        items: getMessageRenderItems(message),
      };
      entries.set(message, entry);
      return entry;
    },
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
 * Gives the pieces below it the panel's messages. Publishes updates in a
 * layout effect after commit so the host never mutates store state during
 * render.
 */
export const BrunchTranscriptHost = ({
  children,
  messages,
  renderSystemMessage,
}: TranscriptHostInputs & {
  children: ReactNode;
}) => {
  const [host] = useState(() =>
    createTranscriptHost({ messages, renderSystemMessage }),
  );
  useLayoutEffect(() => {
    host.publish({ messages, renderSystemMessage });
  }, [host, messages, renderSystemMessage]);
  return <TranscriptHostContext value={host}>{children}</TranscriptHostContext>;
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

const BeforeAnswerPiece = ({ messageId }: { messageId: string }) => {
  const entry = useHostMessage(messageId);
  if (entry === undefined) return null;
  const { brief, voiceAgentReply } = entry.items;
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
    </>
  );
};

const AfterAnswerPiece = ({ messageId }: { messageId: string }) => {
  const entry = useHostMessage(messageId);
  if (entry === undefined) return null;
  const { voiceAgentWrapUp } = entry.items;
  return (
    <>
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
  ({ messageId, place }: ThreadPieceProps) => {
    switch (place) {
      case "system-note":
        return <SystemNotePiece messageId={messageId} />;
      case "after-user-text":
        return <UserPiece messageId={messageId} />;
      case "before-answer":
        return <BeforeAnswerPiece messageId={messageId} />;
      case "after-answer":
        return <AfterAnswerPiece messageId={messageId} />;
    }
  },
);
BrunchTranscriptPiece.displayName = "BrunchTranscriptPiece";
