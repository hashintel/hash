/**
 * The chat, loaded with the panel's first open: a thread with the agent
 * behind `/api/agent`, a composer, the model and effort it asks with, and
 * under `archinaut dev` the provider keys.
 */

import { useState } from "react";

import { readinessOf } from "./chat/models";
import { ChatContext } from "./chat/ui/chat-context";
import { Composer } from "./chat/ui/composer";
import { KeySettings } from "./chat/ui/key-settings";
import { EffortPicker, ModelPicker } from "./chat/ui/pickers";
import { ThreadView } from "./chat/ui/thread-view";
import { useChat } from "./chat/use-chat";
import { CloseIcon } from "./shell/icons";

import type { ReadyAgent } from "./chat/agent-store";
import type { Effort } from "./chat/protocol";

import "./chat/chat.css";

const examples = [
  "What are the main layers, and how do they depend on each other?",
  "Which rules does the architecture enforce?",
  "Draw the layers around the simulation.",
];

const Welcome = ({
  disabled,
  onAsk,
}: {
  disabled: boolean;
  onAsk: (text: string) => void;
}) => (
  <div className="pnd-chat-welcome">
    <p>
      Ask about this architecture. Answers cite the pages they come from, and
      can draw the part of the map that answers.
    </p>
    <ul>
      {examples.map((example) => (
        <li key={example}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onAsk(example)}
          >
            {example}
          </button>
        </li>
      ))}
    </ul>
  </div>
);

export const Chat = ({
  agent,
  onClose,
}: {
  agent: ReadyAgent;
  onClose: () => void;
}) => {
  const chat = useChat();
  const [model, setModel] = useState(agent.settings.model);
  const [effort, setEffort] = useState<Effort>(agent.settings.effort);
  const [showKeys, setShowKeys] = useState(false);
  const readiness = readinessOf(agent.models, model);
  const send = (text: string): void => {
    chat.send({ text, model, effort });
  };

  return (
    <ChatContext value={{ mode: agent.settings.mode, decide: chat.decide }}>
      <div className="pnd-chat-head">
        <h2>Ask the docs</h2>
        <button
          type="button"
          className="pnd-chat-icon-button"
          onClick={chat.reset}
          disabled={chat.thread.entries.length === 0}
          title="Start a new conversation"
        >
          New
        </button>
        {agent.settings.mode === "dev" ? (
          <button
            type="button"
            className="pnd-chat-icon-button"
            aria-pressed={showKeys}
            onClick={() => setShowKeys(!showKeys)}
            title="Model keys"
          >
            Keys
          </button>
        ) : null}
        <button
          type="button"
          className="pnd-chat-icon-button"
          onClick={onClose}
          aria-label="Close the chat"
          title="Close (Esc)"
        >
          <CloseIcon size="1.1em" />
        </button>
      </div>
      {showKeys && agent.settings.mode === "dev" ? (
        <KeySettings catalogue={agent.models} />
      ) : null}
      <ThreadView
        thread={chat.thread}
        empty={<Welcome disabled={!readiness.ready} onAsk={send} />}
      />
      {readiness.ready ? null : (
        <p className="pnd-chat-notice">
          {readiness.credentialEnv === null
            ? `The server cannot run ${readiness.provider} models.`
            : `No ${readiness.credentialEnv} on the server. Add a key under Keys, or pick the offline search.`}
        </p>
      )}
      <Composer
        running={chat.running}
        disabled={!readiness.ready}
        onSend={send}
        onStop={chat.stop}
      >
        <ModelPicker
          catalogue={agent.models}
          value={model}
          onChange={setModel}
        />
        <EffortPicker value={effort} onChange={setEffort} />
      </Composer>
    </ChatContext>
  );
};
