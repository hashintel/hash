/**
 * An edit the agent proposed: the file, its reason, the change as a
 * diff, and under `archinaut dev` the author's accept and reject. The dev
 * server writes an accepted edit; nothing is committed.
 */

import { useState } from "react";

import { diffLines, hunksOf } from "../line-diff";
import { AnswerText } from "./answer-text";
import { useChatServices } from "./chat-context";

import type { Proposal } from "../protocol";

const marks = { same: " ", removed: "-", added: "+" } as const;

const statusLabel: Record<Proposal["status"], string> = {
  open: "Proposed edit",
  accepted: "Edit written",
  rejected: "Edit rejected",
};

export const ProposalCard = ({ proposal }: { proposal: Proposal }) => {
  const { mode, decide } = useChatServices();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hunks = hunksOf(diffLines(proposal.before, proposal.after));

  const onDecide = async (decision: "accept" | "reject"): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await decide(proposal.id, decision);
      setPending(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setPending(false);
    }
  };

  return (
    <section className="pnd-chat-proposal" data-status={proposal.status}>
      <header>
        <span className="pnd-chat-proposal-status">
          {statusLabel[proposal.status]}
        </span>
        <code>{proposal.path}</code>
      </header>
      <AnswerText text={proposal.reason} />
      <div className="pnd-chat-diff">
        {hunks.map((hunk) => (
          <pre key={`${hunk.lines[0]?.kind}-${hunk.lines[0]?.line}`}>
            {hunk.lines.map((line) => (
              <span
                key={`${line.kind}-${line.line}`}
                className="pnd-chat-diff-line"
                data-kind={line.kind}
              >
                {marks[line.kind]} {line.text}
                {"\n"}
              </span>
            ))}
          </pre>
        ))}
      </div>
      {error === null ? null : (
        <p className="pnd-chat-error" role="alert">
          {error}
        </p>
      )}
      {proposal.status === "open" && mode === "dev" ? (
        <div className="pnd-chat-proposal-actions">
          <button
            type="button"
            className="pnd-chat-button"
            data-variant="primary"
            disabled={pending}
            onClick={() => void onDecide("accept")}
          >
            Accept and write
          </button>
          <button
            type="button"
            className="pnd-chat-button"
            disabled={pending}
            onClick={() => void onDecide("reject")}
          >
            Reject
          </button>
        </div>
      ) : null}
    </section>
  );
};
