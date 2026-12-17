/**
 * The net view the model last saw, derived only from what it was sent: the
 * effective `ContextView.messages`, in order (Pi's call order, edits applied,
 * orphans dropped), and only the host-rendered content in them. Tool results
 * are recognised by role, tool name and the host's mark, sections by key, and
 * notes by their entry's kind; browser output, browser-call records,
 * summaries and model or user text count for nothing.
 *
 * - A tool result is a view only when the host marked it one as it rendered
 *   it (`NetViewMark`, in the result's `details`; `renderBrowserResult`
 *   decides the mark and the text together). Its revision is the mark's, its
 *   body the net its text shows. Browser output with a view's keys, and a
 *   read-back pruning left bare (it drops the mark), are not views.
 * - A marked result must also be successful, from a tool that may show the
 *   net, and complete: a result Pi's output bound cut is not one, so the
 *   earlier view stays; its entry's structured diagnostics say so (code
 *   `truncated`), whatever their rendered wording.
 * - A `net_view` section holding a complete `<net-view>` block is a view,
 *   while Pi's in-order replay of section patches still shows it: a later
 *   patch that replaces or deletes (`null`) the section removes its view.
 *   Pi leads with the post-compaction baseline, so it sits at the head and
 *   later events override it. Only the host writes system sections; the
 *   section restores the view the context before the compaction head showed
 *   (`contextBeforeCompaction`).
 * - A hand-edit note after a view records its revision; the latest note
 *   decides: the view is stale exactly when it names another revision.
 *   Revisions are content hashes with no order, so only the latest counts.
 *   A note before any view is ignored.
 *
 * Freshness takes the view's revision, the `net_view` section restores its
 * body, query basis takes the exact result it came from (the view's message),
 * and `pruneEdits` decides the read-back pruning write over the same view.
 */
import { CompactionEntry, ToolResultEntry } from "@earendil-works/pi-durable";

import { mayShowNet } from "@hashintel/brunch-agent";

import {
  handEditEntryKind,
  netViewMarkOf,
  netViewSectionKey,
  parseHandEditNote,
  parseNetResultText,
  parseNetViewSection,
  renderPlainResult,
  withoutNetViewMark,
} from "./visible-net-view/model-renderings";

import type { Context } from "@earendil-works/chord/context";
import type { Message, ToolResultMessage } from "@earendil-works/pi-ai";
import type {
  ContextEdit,
  ContextView,
  Conversation,
  EntryId,
  EntryRecord,
} from "@earendil-works/pi-durable";

export {
  handEditEntryKind,
  type NetResultText,
  type NetViewMark,
  netViewMarkOf,
  netViewSectionKey,
  parseHandEditNote,
  parseNetResultText,
  parseNetViewSection,
  renderBrowserResult,
  renderHandEditNote,
  renderNetChange,
  renderNetRead,
  renderNetViewSection,
  renderPlainResult,
  withNetViewMark,
  withoutNetViewMark,
} from "./visible-net-view/model-renderings";

export type NetViewKind = "read" | "read-back" | "section";

/** What one effective message says about the net, if anything. */
export type NetEvent =
  | {
      readonly type: "view";
      readonly kind: NetViewKind;
      readonly revision: string;
      /** The net as the view shows it: a read's output, a change's read-back, a section's block body. */
      readonly body: string;
    }
  | { readonly type: "note"; readonly revision: string };

export type VisibleNetView =
  | { readonly state: "none" }
  | {
      readonly state: "stale";
      /** The latest view's revision. */
      readonly seen: string;
      /** The revision the latest note after it names. */
      readonly edited: string;
      /** The latest view's message, as `ContextView.messages` holds it. */
      readonly message: Message;
    }
  | {
      readonly state: "current";
      readonly revision: string;
      readonly kind: NetViewKind;
      /** The net as the view shows it, as `NetEvent`'s `body`. */
      readonly body: string;
      /** The latest view's message, as `ContextView.messages` holds it. */
      readonly message: Message;
    };

/** Whether Pi's output bound cut the result `entry` stored: its diagnostics hold one with code `truncated`. */
const isCut = (entry: EntryRecord | undefined) =>
  ToolResultEntry.is(entry) &&
  entry.data.diagnostics.some(({ code }) => code === "truncated");

const textParts = (message: Message): string[] =>
  typeof message.content === "string"
    ? [message.content]
    : message.content.flatMap((part) =>
        part.type === "text" ? [part.text] : [],
      );

/**
 * A successful net-showing tool result, which `entry` contributed, that the
 * host marked a view and whose net content is complete: its mark's kind and
 * revision, its text parsed, and the net it shows.
 */
const toolView = (
  message: ToolResultMessage,
  entry: EntryRecord | undefined,
) => {
  if (message.isError || !mayShowNet(message.toolName) || isCut(entry))
    return undefined;
  const mark = netViewMarkOf(message.details);
  if (mark === undefined) return undefined;
  const [first] = textParts(message);
  if (first === undefined) return undefined;
  const parsed = parseNetResultText(first);
  if (parsed === undefined) return undefined;
  if (mark.kind === "read")
    return { ...mark, parsed, body: renderPlainResult(parsed.output) };
  return "netAfterChanges" in parsed
    ? { ...mark, parsed, body: renderPlainResult(parsed.netAfterChanges) }
    : undefined;
};

/** What `message`, which `entry` contributed, says about the net. */
export const netEventOf = (
  message: Message,
  entry: EntryRecord | undefined,
): NetEvent | undefined => {
  switch (message.role) {
    case "system": {
      const text = message.sections?.[netViewSectionKey];
      const section =
        typeof text === "string" ? parseNetViewSection(text) : undefined;
      return section && { type: "view", kind: "section", ...section };
    }
    case "toolResult": {
      const view = toolView(message, entry);
      return (
        view && {
          type: "view",
          kind: view.kind,
          revision: view.revision,
          body: view.body,
        }
      );
    }
    case "user": {
      if (entry?.kind !== handEditEntryKind) return undefined;
      const revision = parseHandEditNote(textParts(message).join(""));
      return revision === undefined ? undefined : { type: "note", revision };
    }
    default:
      return undefined;
  }
};

/** Each effective message's entry, by identity: `contributions` holds the same message objects. */
const entriesByMessage = (
  view: Pick<ContextView, "entries" | "contributions">,
): Map<Message, EntryRecord> => {
  const entries = new Map<Message, EntryRecord>();
  view.contributions.forEach((messages, index) => {
    const entry = view.entries[index];
    if (entry === undefined) return;
    for (const message of messages) entries.set(message, entry);
  });
  return entries;
};

/**
 * The one system message whose `net_view` patch is in effect after Pi
 * replays every patch in order (`replaySections`: a string sets the section,
 * `null` deletes it), or undefined when none sets it or the last deletes it.
 * Only that message's section can be a view: an earlier rendering the section
 * replaced or deleted is no longer shown.
 */
const shownSectionMessage = (
  messages: readonly Message[],
): Message | undefined => {
  let shown: Message | undefined;
  for (const message of messages) {
    if (message.role !== "system" || message.sections === undefined) continue;
    const value = message.sections[netViewSectionKey];
    if (value === null) shown = undefined;
    else if (value !== undefined) shown = message;
  }
  return shown;
};

/** The net view the model last saw in `view`'s effective messages. */
export const visibleNetView = (
  view: Pick<ContextView, "entries" | "contributions" | "messages">,
): VisibleNetView => {
  const entries = entriesByMessage(view);
  const section = shownSectionMessage(view.messages);
  let latest:
    | (Extract<NetEvent, { type: "view" }> & { readonly message: Message })
    | undefined;
  let note: string | undefined;
  for (const message of view.messages) {
    if (message.role === "system" && message !== section) continue;
    const event = netEventOf(message, entries.get(message));
    if (event === undefined) continue;
    if (event.type === "view") {
      latest = { ...event, message };
      note = undefined;
    } else if (latest !== undefined) note = event.revision;
  }
  if (latest === undefined) return { state: "none" };
  if (note !== undefined && note !== latest.revision)
    return {
      state: "stale",
      seen: latest.revision,
      edited: note,
      message: latest.message,
    };
  return {
    state: "current",
    revision: latest.revision,
    kind: latest.kind,
    body: latest.body,
    message: latest.message,
  };
};

/**
 * The read-back pruning write's edits: every complete read-back in the
 * effective context but the latest view's loses its read-back and its mark,
 * replaced by its effective message with the bare output, so earlier edits
 * are kept. Reads, sections and notes are never targeted, and nothing is
 * without a view, current or stale.
 */
export const pruneEdits = (
  view: Pick<ContextView, "entries" | "contributions" | "messages">,
): ContextEdit[] => {
  const latest = visibleNetView(view);
  if (latest.state === "none") return [];
  const entries = entriesByMessage(view);
  return view.messages.flatMap((message): ContextEdit[] => {
    if (message === latest.message || message.role !== "toolResult") return [];
    const target = entries.get(message);
    const shown = toolView(message, target);
    if (shown?.kind !== "read-back" || target === undefined) return [];
    const pruned = renderPlainResult(shown.parsed.output);
    const details = withoutNetViewMark(message.details);
    let replaced = false;
    return [
      {
        target: target.id,
        action: "replace",
        messages: [
          {
            ...message,
            ...(details === undefined ? {} : { details }),
            content: message.content.map((part) => {
              if (part.type !== "text" || replaced) return part;
              replaced = true;
              return { ...part, text: pruned };
            }),
          },
        ],
      },
    ];
  });
};

/**
 * The context as of the newest entry before `view`'s compaction head: the
 * context a `net_view` section in `view` restores its view from. Undefined
 * without a compaction head or an entry before it.
 */
export const contextBeforeCompaction = async (
  conversation: Conversation,
  view: Pick<ContextView, "head">,
  context: Context,
): Promise<ContextView | undefined> => {
  const { head } = view;
  if (!CompactionEntry.is(head)) return undefined;
  const before = (
    await conversation.entries(
      { maxEntryId: (head.id - 1) as EntryId, order: "descending" },
      1,
      undefined,
      context,
    )
  ).items[0]?.id;
  return before === undefined
    ? undefined
    : conversation.context(context, { at: before });
};
