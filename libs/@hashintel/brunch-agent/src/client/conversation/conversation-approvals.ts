import type { ToolApprovalState } from "../tools/tool-approval-state";
import type { ApprovalOptionKind } from "./conversation-view";

/** How the approval gate takes an answer: once, for every later call its policy allows, or not at all. */
export type ConversationApprovalChoice = "allow" | "always-allow" | "deny";

/**
 * The approval gate a conversation store shows and answers: the calls it
 * holds for consent, where each call stands at it, the answers its policy
 * offers for a tool, and how an answer reaches it. Consent lives in the gate,
 * not in the conversation's state: the gate's admission holds a browser call
 * before it runs, and an aborted call's signal settles its approval as
 * stopped, so its action never runs.
 */
export type ConversationApprovals = {
  readonly subscribe: (listener: () => void) => () => void;
  /** The calls awaiting consent; a new set whenever the gate changes. */
  readonly getPendingSnapshot: () => ReadonlySet<string>;
  readonly approvalState: (toolCallId: string) => ToolApprovalState | null;
  readonly optionsFor: (toolName: string) => readonly ApprovalOptionKind[];
  /** Returns whether a call awaiting consent took the answer. */
  readonly resolve: (
    toolCallId: string,
    choice: ConversationApprovalChoice,
  ) => boolean;
};

/** What the view reads of the gate. */
export type ConversationApprovalsView = Pick<
  ConversationApprovals,
  "getPendingSnapshot" | "approvalState" | "optionsFor"
>;

/** The gate's answer for an option the person picked. */
export const approvalChoiceOf = (
  kind: ApprovalOptionKind,
): ConversationApprovalChoice =>
  kind === "allow-always"
    ? "always-allow"
    : kind === "allow-once"
      ? "allow"
      : "deny";
