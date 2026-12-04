/**
 * The read-back pruning write (fold 2a): after every tool round, every net
 * read-back but the latest visible view's loses its read-back, as one stored
 * edit, so the model sees the net's structure after its changes once.
 *
 * An `afterTools` hook runs once per round, after every result is durable.
 * When one of the round's results shows the net (a read or a read-back, as
 * `netEventOf` classifies it), it asks for one `PruneReadBacks` task; other
 * rounds ask for nothing, so they store no task. The generation creates the
 * task as its child and waits for it before the commit that places the round's
 * `postTools` boundary. The task reads its conversation's committed effective
 * context (current, since queued writes wait for the boundary), decides
 * `pruneEdits` over it, and admits one `brunch.prune` write under the round's
 * request ID in the commit that completes it, which the boundary places
 * before the next request. So the decision follows outcomes: a failed or
 * no-op sibling keeps the earlier read-back.
 *
 * Only a newer view can supersede a read-back, and in practice that view is
 * one of the round's own results. A newer view from elsewhere, such as a
 * hand-edit note, prunes nothing until the next round that shows the net:
 * the model sees an extra read-back meanwhile, never none.
 *
 * - Replay: a crash before the task exists asks the hook again; a crash
 *   inside the task reruns its phase, whose write and completion are one
 *   commit, and the request ID makes the write land once in any case.
 * - Fail-safe: a throwing hook is reported and asks for no task; a throwing
 *   task ends `faulted` and is reported, not retried, and the round ends
 *   without the write; a task the process keeps dying in ends at Pi Durable's
 *   `restartLimit`. Either way the model sees an extra read-back, never none.
 * - Abort: an abort before the round ends aborts the task with the run, and
 *   nothing is written; the next round that shows the net prunes.
 */
import {
  type ContextEdit,
  defineExtension,
  defineTask,
  type EntryId,
  GenerationTask,
  hook,
  hookTask,
} from "@earendil-works/pi-durable";

import { netEventOf, pruneEdits } from "../../net-state/visible-net-view";

/** The kind of the entry a pruning write appends. */
export const pruneEntryKind = "brunch.prune";

/** The request ID of a round's pruning write: one per issuing assistant entry. */
export const pruneRequestId = (assistant: EntryId) =>
  `${pruneEntryKind}:${assistant}`;

/** What a pruning entry carries. */
export type PruneEntryData = { readonly assistant: EntryId };

export const readBackPruningExtensionName = "brunch.read-back-pruning";

/** Prunes the read-backs after the round `assistant` issued, as the generation's `afterTools` child. */
export const PruneReadBacks = defineTask<
  { assistant: EntryId },
  { phase: "prune" },
  null
>({
  name: "brunch.read-back-pruning.prune",
  version: 1,
  initial: () => ({ phase: "prune" }),
  phases: {
    prune: async (task, runtime, context) => {
      const { assistant } = task.input;
      // Outside the commit: a read inside one waits on the line it holds.
      const [view, conversation] = await Promise.all([
        runtime.context(runtime.conversationId, context),
        runtime.conversation(runtime.conversationId, context),
      ]);
      if (conversation === undefined)
        throw new Error("The pruning task's conversation is gone.");
      const edits: ContextEdit[] = pruneEdits(view);
      await runtime.commit(async (tx) => {
        if (edits.length > 0)
          await conversation.admit(tx, {
            type: "write",
            requestId: pruneRequestId(assistant),
            entry: {
              kind: pruneEntryKind,
              data: { assistant } satisfies PruneEntryData,
              edits,
            },
          });
        return {
          status: "terminal",
          outcome: { status: "completed", result: null },
        };
      }, context);
    },
  },
  abort: (_task, runtime, context) =>
    runtime.commit(
      () => ({ status: "terminal", outcome: { status: "aborted" } }),
      context,
    ),
});

export const readBackPruningExtension = defineExtension({
  name: readBackPruningExtensionName,
  tasks: [PruneReadBacks],
  hooks: [
    hook(GenerationTask, {
      afterTools: async (assistant, results, api, context) => {
        const entries = await Promise.all(
          results.map((id) => api.entry(id, context)),
        );
        const showsNet = entries.some((entry) => {
          const message = entry?.model?.[0];
          return (
            message !== undefined && netEventOf(message, entry)?.type === "view"
          );
        });
        return showsNet
          ? { tasks: [hookTask(PruneReadBacks, { assistant })] }
          : undefined;
      },
    }),
  ],
});
