import type { ToolApprovalState } from "../tools/tool-approval-state";
import type { ApprovalOptionKind } from "./conversation-view";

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
  /**
   * Whether the person answered the call with Deny. A call stopped or closed
   * before anyone answered is refused in `approvalState` but not here.
   */
  readonly refusedByPerson: (toolCallId: string) => boolean;
  readonly optionsFor: (toolName: string) => readonly ApprovalOptionKind[];
  /**
   * Returns whether a call awaiting consent took the answer: `false` when no
   * call waits or the waiting call doesn't offer it.
   */
  readonly resolve: (toolCallId: string, kind: ApprovalOptionKind) => boolean;
};

/** What the view reads of the gate. */
export type ConversationApprovalsView = Pick<
  ConversationApprovals,
  "getPendingSnapshot" | "approvalState" | "refusedByPerson" | "optionsFor"
>;
