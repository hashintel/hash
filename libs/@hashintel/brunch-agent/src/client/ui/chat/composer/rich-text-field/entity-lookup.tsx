// Named as a hook, so the React compiler calls it on every render rather than
// caching its first result as it would a plain function's.
import { unstable_useTriggerPopoverScopeContext as useTriggerPopoverScope } from "@assistant-ui/react";
import { useEffect, useMemo, useState } from "react";

import { boundDirectiveLabel } from "@hashintel/brunch-agent";

import { ReferenceTrigger } from "./references";

import type { TriggerAdapter, TriggerItem } from "@assistant-ui/react";

/**
 * `#`: the host's entities whose name matches what follows `#`, answered
 * asynchronously and cancelled through `signal` once that text changes, the
 * popover closes or the host's lookup is replaced. A rejection is a failed
 * (or cancelled) search; the host bounds how many entities it answers.
 */
export type EntityLookup = (
  query: string,
  signal: AbortSignal,
) => Promise<readonly TriggerItem[]>;

/** What one lookup answered, for the query and lookup it was asked. */
type Answer = {
  readonly lookup: EntityLookup;
  readonly query: string;
} & ({ readonly items: readonly TriggerItem[] } | { readonly failed: true });

const noItems: readonly TriggerItem[] = [];

/** `answer`, when it is the current lookup's answer for `query`. */
const answerTo = (
  answer: Answer | null,
  lookup: EntityLookup,
  query: string,
): Answer | null =>
  answer !== null && answer.lookup === lookup && answer.query === query
    ? answer
    : null;

/**
 * Asks `lookup` for the open popover's query each time the popover opens,
 * its query changes or the lookup is replaced, cancelling the request before
 * and forgetting its answer. A cancelled request's answer is never kept.
 * Each answered label is bounded to what a directive carries, so a picked
 * entity's directive always reads back as its chip.
 */
const EntityLookupRequest = ({
  lookup,
  onAnswer,
}: {
  lookup: EntityLookup;
  onAnswer: (answer: Answer | null) => void;
}) => {
  const { open, query } = useTriggerPopoverScope();
  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    lookup(query, signal).then(
      (items) => {
        if (!signal.aborted)
          onAnswer({
            lookup,
            query,
            items: items.map((item) => ({
              ...item,
              label: boundDirectiveLabel(item.label),
            })),
          });
      },
      () => {
        if (!signal.aborted) onAnswer({ lookup, query, failed: true });
      },
    );
    return () => {
      controller.abort();
      onAnswer(null);
    };
  }, [open, query, lookup, onAnswer]);
  return null;
};

/** Why the open popover has nothing to offer for its query. */
const EntityLookupStatus = ({
  answer,
  lookup,
}: {
  answer: Answer | null;
  lookup: EntityLookup;
}) => {
  const { query } = useTriggerPopoverScope();
  const answered = answerTo(answer, lookup, query);
  if (answered === null) return "Searching…";
  return "failed" in answered ? "Couldn't search entities" : "No matches";
};

/**
 * The `#` trigger over a host's asynchronous lookup. The popover offers only
 * what the lookup answered for its current query and the current lookup:
 * while a newer request is pending, or after it failed, it has nothing to
 * pick.
 */
export const EntityTrigger = ({ lookup }: { lookup: EntityLookup }) => {
  const [answer, setAnswer] = useState<Answer | null>(null);

  const adapter = useMemo<TriggerAdapter>(
    () => ({
      categories: () => [],
      categoryItems: () => [],
      search: (query) => {
        const answered = answerTo(answer, lookup, query);
        return answered !== null && "items" in answered
          ? answered.items
          : noItems;
      },
    }),
    [answer, lookup],
  );

  return (
    <ReferenceTrigger
      char="#"
      label="Entities"
      adapter={adapter}
      emptyStatus={<EntityLookupStatus answer={answer} lookup={lookup} />}
    >
      <EntityLookupRequest lookup={lookup} onAnswer={setAnswer} />
    </ReferenceTrigger>
  );
};
