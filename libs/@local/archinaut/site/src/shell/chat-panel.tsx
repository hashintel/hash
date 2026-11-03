/**
 * The chat's frame: a column on the right, under the header and the map,
 * that slides in over the page. Offered only when an agent answers behind
 * the site; a static build has none. Mounted on first open and kept, so
 * the chat's chunk loads once and its conversation survives closing and
 * moving between pages; inert while closed.
 */

import { Suspense, lazy, useState } from "react";

import { ChatIcon } from "./icons";

import type { AgentState } from "../chat/agent-store";

const Chat = lazy(() =>
  import("../chat").then((module) => ({ default: module.Chat })),
);

/** The header's way into the chat, and out of it. */
export const ChatToggle = ({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) => (
  <button
    type="button"
    className="pnd-map-toggle"
    aria-pressed={open}
    aria-controls="pnd-chat"
    onClick={onToggle}
    title={open ? "Close the chat (Esc)" : "Ask the docs"}
  >
    <ChatIcon size="1.25em" />
    <span className="sl-hidden md:sl-block">Ask</span>
  </button>
);

export const ChatPanel = ({
  agent,
  open,
  onClose,
}: {
  agent: AgentState;
  open: boolean;
  onClose: () => void;
}) => {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) {
    setMounted(true);
  }
  if (!mounted || agent.status !== "ready") {
    return null;
  }
  return (
    <aside
      id="pnd-chat"
      className="pnd-chat"
      data-open={open ? "" : undefined}
      inert={!open}
      aria-label="Ask the docs"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onClose();
          // Focus would stay in a panel gone inert; give it to the toggle.
          document
            .querySelector<HTMLElement>('[aria-controls="pnd-chat"]')
            ?.focus();
        }
      }}
    >
      <Suspense
        fallback={<div className="pnd-chat-loading">Loading the chat…</div>}
      >
        <Chat agent={agent} onClose={onClose} />
      </Suspense>
    </aside>
  );
};
