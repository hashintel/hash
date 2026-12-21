import type {
  MessageStatus,
  ToolCallMessagePartStatus,
} from "@assistant-ui/react";

/** A message's status, or a tool call's. */
type Status = MessageStatus | ToolCallMessagePartStatus;

/** Still being written: running, or waiting on a decision. */
export const isActive = (status: Status | undefined) =>
  status?.type === "running" || status?.type === "requires-action";

export const isStopped = (status: Status | undefined) =>
  status?.type === "incomplete" && status.reason === "cancelled";
