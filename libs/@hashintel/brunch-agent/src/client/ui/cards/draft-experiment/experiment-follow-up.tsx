import { generateId } from "ai";
import { useEffect, useSyncExternalStore } from "react";

import { Button } from "@hashintel/ds-components";

import { editorDraftsFor, type EditorDraft } from "./drafts";

import type { HostSend } from "../../../flue/open-session";
import type { PetrinautAiComposerControlContext } from "../../../hosts/petrinaut/composer-control";
import type { BrunchEditorApi } from "../../../hosts/petrinaut/editor-api";

const sendResults = (
  drafts: ReturnType<typeof editorDraftsFor>,
  send: HostSend,
  draft: EditorDraft,
) => {
  if (draft.run.phase !== "finished") return;
  // Claim synchronously in the editor's draft store, including across remounts.
  const current = drafts.get();
  const latest = current.drafts.get(draft.toolCallId);
  if (
    latest?.followUp === "sent" ||
    [...current.drafts.values()].some((entry) => entry.followUp === "pending")
  )
    return;
  const followUpMessageId = latest?.followUpMessageId ?? generateId();
  // Once a send of this summary may have delivered it, a later failure of a
  // retry, whatever its kind, says nothing about that send.
  const mayHaveArrived = latest?.followUp === "unconfirmed";
  drafts.update(draft.toolCallId, { followUp: "pending", followUpMessageId });
  void send({
    messageId: followUpMessageId,
    text: `The experiment I chose to run has finished. Interpret these results and suggest the next decision; do not start another run.\n\n${JSON.stringify(draft.run.result)}`,
  }).then((outcome) =>
    drafts.update(
      draft.toolCallId,
      outcome === "admitted"
        ? { followUp: "sent" }
        : {
            followUp:
              mayHaveArrived || outcome === "unconfirmed"
                ? "unconfirmed"
                : "failed",
          },
    ),
  );
};

/** What the follow-up reads of the composer's state. */
type FollowUpContext = Pick<
  PetrinautAiComposerControlContext,
  "messages" | "status" | "stopped" | "reportExperimentRunning"
>;

const hasDraftToolCall = (context: FollowUpContext, draft: EditorDraft) =>
  context.messages.some((message) =>
    message.parts.some(
      (part) => "toolCallId" in part && part.toolCallId === draft.toolCallId,
    ),
  );

/**
 * Sends local run results as a new turn, never as a second draft-tool output.
 * It reads only the drafts issued to `owner`: another actor, endpoint or
 * conversation of the same editor neither sends their results nor offers a
 * Retry, even where a tool call id matches.
 */
export const BrunchExperimentFollowUp = ({
  context,
  owner,
  send,
  net,
}: {
  context: FollowUpContext;
  /** Whose turns these are beside the editor: the actor, endpoint and conversation. */
  owner: string;
  /** Sends the results as a turn of their own and answers how it ended. */
  send: HostSend;
  /** The open net, whose editor holds the drafts. */
  net: BrunchEditorApi["document"]["net"];
}) => {
  const drafts = editorDraftsFor(net, owner);
  const snapshot = useSyncExternalStore(drafts.subscribe, drafts.get);
  const running = [...snapshot.drafts.values()].some(
    (draft) =>
      draft.run.phase === "running" && hasDraftToolCall(context, draft),
  );
  const reportRunning = context.reportExperimentRunning;
  useEffect(() => reportRunning?.(running), [reportRunning, running]);
  const pending = [...snapshot.drafts.values()].some(
    (draft) => draft.followUp === "pending",
  );
  const completed = [...snapshot.drafts.values()].filter(
    (draft) =>
      draft.run.phase === "finished" &&
      draft.run.result.status === "complete" &&
      draft.followUp !== "sent" &&
      draft.followUp !== "pending" &&
      hasDraftToolCall(context, draft),
  );
  const unsent = completed.find((draft) => draft.followUp === undefined);
  const failed = completed.find(
    (draft) => draft.followUp === "failed" || draft.followUp === "unconfirmed",
  );

  useEffect(() => {
    if (!unsent || pending || context.status !== "ready" || context.stopped)
      return;
    sendResults(drafts, send, unsent);
  }, [unsent, pending, context, drafts, send]);

  return failed ? (
    <Button
      size="xs"
      variant="ghost"
      disabled={
        pending ||
        context.status === "submitted" ||
        context.status === "streaming"
      }
      tooltip={
        failed.followUp === "unconfirmed"
          ? "The experiment finished, but delivery of its results could not be confirmed. Retrying uses the same delivery identity."
          : "The experiment finished, but its results could not be sent to the AI assistant."
      }
      onClick={() => sendResults(drafts, send, failed)}
    >
      Retry result summary
    </Button>
  ) : null;
};
