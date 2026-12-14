import { foldCommits, type FoldedLedger } from "@hashintel/brunch-agent";

import {
  captureHintMaxChars,
  captureHintMaxClaimChars,
  captureHintMaxClaims,
  captureHintMaxEntities,
  captureHintMaxEntityChars,
  captureHintMaxReflectionChars,
  captureHintMaxReflections,
} from "./limits.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

type LedgerState = FoldedLedger["state"];

/** How many records of one kind the hint read, of how many there are. */
export interface RecordsRead {
  readonly read: number;
  readonly of: number;
}

/** The part of the Ledger the hint reads, and how much of each kind that is. */
export interface LedgerRead {
  /** The Ledger with only the newest records of each kind within its budgets. */
  readonly state: LedgerState;
  readonly entities: RecordsRead;
  readonly claims: RecordsRead;
  readonly reflections: RecordsRead;
}

/** The summed length of `strings`, counted only until past `upTo`. */
const lengthsUpTo = (strings: unknown, upTo: number): number => {
  if (!Array.isArray(strings)) return 0;
  let sum = 0;
  for (let i = 0; i < strings.length && sum <= upTo; i++) {
    const item: unknown = strings[i];
    sum += typeof item === "string" ? item.length : 1;
  }
  return sum;
};

/**
 * The newest of `records`, in their order, that fit within `maxCount`
 * records and `maxChars` characters as `charsOf` counts each, stopping at
 * the first that does not fit. `charsOf` is told how many characters are
 * left, and may stop counting once past them.
 */
const newestWithin = <Item>(
  records: readonly Item[],
  {
    maxCount,
    maxChars,
    charsOf,
  }: {
    readonly maxCount: number;
    readonly maxChars: number;
    readonly charsOf: (record: Item, left: number) => number;
  },
): Item[] => {
  let chars = 0;
  let start = records.length;
  while (start > 0 && records.length - start < maxCount) {
    const record = records[start - 1];
    if (record === undefined) break;
    const size = charsOf(record, maxChars - chars);
    if (chars + size > maxChars) break;
    chars += size;
    start--;
  }
  return records.slice(start);
};

const lengthOf = (text: unknown): number =>
  typeof text === "string" ? text.length : 0;

/**
 * The newest entities, claims and reflections within the hint's budgets on
 * each ({@link captureHintMaxEntities}, {@link captureHintMaxClaims},
 * {@link captureHintMaxReflections} and their characters). The Ledger's
 * records are in the order they were made, so the newest are the last; the
 * work is bounded by the budgets, not by the Ledger.
 */
export const readLedgerWithin = (state: LedgerState): LedgerRead => {
  const entities = newestWithin(state.entities, {
    maxCount: captureHintMaxEntities,
    maxChars: captureHintMaxEntityChars,
    charsOf: ({ name, address }) => lengthOf(name) + lengthOf(address),
  });
  const claims = newestWithin(state.claims, {
    maxCount: captureHintMaxClaims,
    maxChars: captureHintMaxClaimChars,
    charsOf: ({ text, address, entities: named, supersedes }, left) => {
      const own =
        Math.min(lengthOf(text), captureHintMaxChars) + lengthOf(address);
      const withEntities = own + lengthsUpTo(named, left - own);
      return withEntities + lengthsUpTo(supersedes, left - withEntities);
    },
  });
  const reflections = newestWithin(state.reflections, {
    maxCount: captureHintMaxReflections,
    maxChars: captureHintMaxReflectionChars,
    charsOf: ({ address, netElements, claims: named }, left) => {
      let chars = lengthOf(address);
      const elements: unknown = netElements;
      if (Array.isArray(elements))
        for (let i = 0; i < elements.length && chars <= left; i++) {
          const element: unknown = elements[i];
          chars +=
            typeof element === "object" && element !== null && "id" in element
              ? Math.max(1, lengthOf(element.id))
              : 1;
        }
      return chars + lengthsUpTo(named, left - chars);
    },
  });
  return {
    state: { ...state, entities, claims, reflections },
    entities: { read: entities.length, of: state.entities.length },
    claims: { read: claims.length, of: state.claims.length },
    reflections: { read: reflections.length, of: state.reflections.length },
  };
};

/**
 * The Ledger's state as of `history`. The fold reads each message from the
 * person whole only for its turn's excerpt, which the hint does not read,
 * so it folds a view in which each of their text parts is cut to
 * {@link captureHintMaxChars}: the same entities, claims and reflections,
 * without the fold's work growing with what the person wrote.
 */
export const foldLedger = (history: FlueConversationSnapshot): LedgerState =>
  foldCommits({
    ...history,
    messages: history.messages.map((message) =>
      message.role === "user"
        ? {
            ...message,
            parts: message.parts.map((part) =>
              part.type === "text" && part.text.length > captureHintMaxChars
                ? { ...part, text: part.text.slice(0, captureHintMaxChars) }
                : part,
            ),
          }
        : message,
    ),
  }).state;
