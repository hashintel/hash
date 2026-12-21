import type { ApprovalOptionKind } from "./view";
import type { ThreadMessageLike } from "@assistant-ui/react";

type ThreadToolCallPart = Extract<
  Exclude<ThreadMessageLike["content"], string>[number],
  { type: "tool-call" }
>;

/** Whether answering with an option of each kind Brunch offers approves the call. */
export const approvedByKind: Record<ApprovalOptionKind, boolean> = {
  "allow-once": true,
  "allow-always": true,
  "reject-once": false,
};

export const isApprovalOptionKind = (
  kind: string,
): kind is ApprovalOptionKind => Object.hasOwn(approvedByKind, kind);

/**
 * Whether a tool-call part waits on the person's answer, as assistant-ui's core
 * reads it: an approval with no decision and no resolution. The core accepts
 * an answer through a part only then, and a message requires action when one
 * of its parts does, unless it is still writing.
 */
export const hasPendingApproval = ({
  approval,
}: Pick<ThreadToolCallPart, "approval">) =>
  approval !== undefined &&
  approval.approved === undefined &&
  approval.resolution === undefined;
