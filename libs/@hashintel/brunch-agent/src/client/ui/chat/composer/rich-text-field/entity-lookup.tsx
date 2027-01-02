// Named as a hook, so the React compiler calls it on every render rather than
// caching its first result as it would a plain function's.
import {
  unstable_useTriggerPopoverScopeContext as useTriggerPopoverScope,
  useAuiState,
} from "@assistant-ui/react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { boundDirectiveLabel } from "@hashintel/brunch-agent";

import { matchReferenceTrigger, ReferenceTrigger } from "./references";

import type {
  TriggerAdapter,
  TriggerItem,
  TriggerMatcher,
} from "@assistant-ui/react";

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

/** How long the text after `#` must rest before the host is asked. */
const entityLookupDebounceMs = 150;

/** What one lookup answered, for the query and lookup it was asked. */
type Answer = {
  readonly lookup: EntityLookup;
  readonly query: string;
} & ({ readonly items: readonly TriggerItem[] } | { readonly failed: true });

/**
 * A trigger the lookup found nothing for. Entities are matched by the text
 * they contain, so a longer query at the same trigger finds nothing either.
 */
type EmptyTrigger = {
  /** The `#`'s index in the whole draft. */
  readonly offset: number;
  readonly query: string;
};

/** The triggers `lookup` found nothing for, placed in the draft `text`. */
type EmptyTriggerState = {
  readonly lookup: EntityLookup;
  readonly text: string;
  readonly triggers: readonly EmptyTrigger[];
};

/** One trigger `lookup` found nothing for, placed in the draft `text`. */
type EmptyAnswer = EmptyTrigger & {
  readonly lookup: EntityLookup;
  readonly text: string;
};

const noTriggers: readonly EmptyTrigger[] = [];

/** Whether `text` has a `#` trigger at `offset` with `query` after it. */
const holdsTriggerAt = (text: string, offset: number, query: string): boolean =>
  offset >= 0 &&
  text.startsWith(`#${query}`, offset) &&
  matchReferenceTrigger(text, "#", offset + 1 + query.length)?.offset ===
    offset;

/**
 * `triggers`, placed in `previousText`, as they stand in `nextText`. The two
 * are taken to differ by one edit: a trigger before it stays, one after it
 * moves with the text, and one it touches is forgotten. Repeated text can
 * leave the edit's place ambiguous, so what matches before it and what matches
 * after it are measured apart and may overlap. Triggers that land on one `#`
 * become one, with the shortest query.
 */
const reconcileEmptyTriggers = (
  previousText: string,
  nextText: string,
  triggers: readonly EmptyTrigger[],
): readonly EmptyTrigger[] => {
  if (triggers.length === 0 || previousText === nextText) return triggers;

  const minLength = Math.min(previousText.length, nextText.length);
  let prefix = 0;
  while (prefix < minLength && previousText[prefix] === nextText[prefix])
    prefix++;
  let suffix = 0;
  while (
    suffix < minLength &&
    previousText[previousText.length - 1 - suffix] ===
      nextText[nextText.length - 1 - suffix]
  )
    suffix++;
  const oldEditEnd = previousText.length - suffix;
  const delta = nextText.length - previousText.length;

  const queries = new Map<number, string>();
  for (const { offset, query } of triggers) {
    let nextOffset: number;
    if (offset + 1 + query.length <= prefix) nextOffset = offset;
    else if (offset >= oldEditEnd) nextOffset = offset + delta;
    else continue;
    if (!holdsTriggerAt(nextText, nextOffset, query)) continue;
    const existing = queries.get(nextOffset);
    if (existing === undefined || query.length < existing.length)
      queries.set(nextOffset, query);
  }
  return queries.size === 0
    ? noTriggers
    : Array.from(queries, ([offset, query]) => ({ offset, query }));
};

/**
 * `state` with `answer` added where its trigger now stands, in place of a
 * longer query at the same trigger. An answer from another lookup, or whose
 * trigger is gone, adds nothing.
 */
const withEmptyAnswer = (
  state: EmptyTriggerState,
  { lookup, text, offset, query }: EmptyAnswer,
): EmptyTriggerState => {
  if (state.lookup !== lookup) return state;
  const [added] = reconcileEmptyTriggers(text, state.text, [{ offset, query }]);
  if (
    added === undefined ||
    state.triggers.some(
      (existing) =>
        existing.offset === added.offset &&
        added.query.startsWith(existing.query),
    )
  ) {
    return state;
  }
  return {
    ...state,
    triggers: [
      ...state.triggers.filter((existing) => existing.offset !== added.offset),
      added,
    ],
  };
};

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
 * Asks `lookup` for the open popover's query once it has rested, each time
 * the popover opens, its query changes or the lookup is replaced, cancelling
 * the request before and forgetting its answer at once. A cancelled request's
 * answer is never kept.
 * Each answered label is bounded to what a directive carries, so a picked
 * entity's directive always reads back as its chip.
 */
const EntityLookupRequest = ({
  lookup,
  openTrigger,
  onAnswer,
  onEmpty,
}: {
  lookup: EntityLookup;
  /** Where the open popover's trigger is, and in which draft. */
  openTrigger: RefObject<{ readonly text: string; readonly offset: number }>;
  onAnswer: (answer: Answer | null) => void;
  onEmpty: (answer: EmptyAnswer) => void;
}) => {
  const { open, query } = useTriggerPopoverScope();
  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      lookup(query, signal).then(
        (items) => {
          if (signal.aborted) return;
          if (items.length === 0) {
            const { text, offset } = openTrigger.current;
            onEmpty({ lookup, text, offset, query });
            return;
          }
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
    }, entityLookupDebounceMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
      onAnswer(null);
    };
  }, [open, query, lookup, openTrigger, onAnswer, onEmpty]);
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
  return answered !== null && "failed" in answered
    ? "Couldn't search entities"
    : "Searching…";
};

/**
 * The `#` trigger over a host's asynchronous lookup. The popover offers only
 * what the lookup answered for its current query and the current lookup:
 * while a newer request is pending, or after it failed, it has nothing to
 * pick. Once the lookup finds nothing, the popover closes, so Enter sends, and
 * stays closed while that `#` and query stand in the draft.
 */
export const EntityTrigger = ({ lookup }: { lookup: EntityLookup }) => {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [emptyState, setEmptyState] = useState<EmptyTriggerState>({
    lookup,
    text: "",
    triggers: noTriggers,
  });
  const openTrigger = useRef({ text: "", offset: 0 });
  const text = useAuiState((state) => state.composer.text);
  const emptyTriggers =
    emptyState.lookup === lookup
      ? reconcileEmptyTriggers(emptyState.text, text, emptyState.triggers)
      : noTriggers;
  if (emptyState.lookup !== lookup || emptyState.text !== text) {
    setEmptyState({ lookup, text, triggers: emptyTriggers });
  }
  const recordEmpty = useCallback((answer: EmptyAnswer) => {
    setEmptyState((current) => withEmptyAnswer(current, answer));
  }, []);

  const matcher: TriggerMatcher = (draft, triggerChar, cursorPosition) => {
    const match = matchReferenceTrigger(draft, triggerChar, cursorPosition);
    if (match === null) return null;
    // The popover opens on the whole draft. The editor also matches within one
    // text node, whose offsets are not the draft's, to place a picked item.
    if (draft === text) {
      if (
        emptyTriggers.some(
          (empty) =>
            empty.offset === match.offset &&
            match.query.startsWith(empty.query),
        )
      ) {
        return null;
      }
      openTrigger.current = { text: draft, offset: match.offset };
    }
    return match;
  };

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
      matcher={matcher}
      emptyStatus={<EntityLookupStatus answer={answer} lookup={lookup} />}
    >
      <EntityLookupRequest
        lookup={lookup}
        openTrigger={openTrigger}
        onAnswer={setAnswer}
        onEmpty={recordEmpty}
      />
    </ReferenceTrigger>
  );
};
