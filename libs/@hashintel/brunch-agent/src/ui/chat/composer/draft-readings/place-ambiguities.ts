/**
 * Places a draft's readings in the editor's plain text: which quoted words a
 * person can be offered readings for, and where they sit.
 */

import type { HashDraftReadings } from "@hashintel/brunch-agent";

/** One quote of the draft and its readings, as the host answers them. */
export type DraftAmbiguity = HashDraftReadings["ambiguities"][number];

/** A run of plain text in the editor, at its place in the draft. */
export type DraftTextRun = {
  /** The editor node holding the run. */
  readonly key: string;
  /** Where the run starts in the draft. */
  readonly start: number;
  readonly text: string;
};

/** An ambiguity whose quote sits once, whole, in one run of plain text. */
export type PlacedAmbiguity = DraftAmbiguity & {
  /** Its index among the ambiguities given. */
  readonly index: number;
  /** Where the quote starts in the draft. */
  readonly start: number;
  readonly end: number;
  readonly key: string;
  /** Where the quote starts in its run. */
  readonly offset: number;
};

/**
 * The ambiguities a person can be offered in `draft`, the text `runs` make up
 * with whatever lies between them (references, line breaks). A quote is
 * placed only where it occurs exactly once in the whole draft, inside one run;
 * a quote that is missing, repeated, inside or across a reference, or across
 * lines is left out, and so are any two that overlap, since choosing one
 * would rewrite the other's words.
 */
export const placeAmbiguities = (
  draft: string,
  runs: readonly DraftTextRun[],
  ambiguities: readonly DraftAmbiguity[],
): PlacedAmbiguity[] => {
  const placed: PlacedAmbiguity[] = [];
  ambiguities.forEach((ambiguity, index) => {
    const { quote } = ambiguity;
    const start = draft.indexOf(quote);
    if (start === -1 || draft.indexOf(quote, start + 1) !== -1) {
      return;
    }
    const end = start + quote.length;
    const run = runs.find(
      (candidate) =>
        candidate.start <= start &&
        end <= candidate.start + candidate.text.length,
    );
    if (!run) {
      return;
    }
    placed.push({
      ...ambiguity,
      index,
      start,
      end,
      key: run.key,
      offset: start - run.start,
    });
  });
  return placed.filter(
    (ambiguity) =>
      !placed.some(
        (other) =>
          other !== ambiguity &&
          other.start < ambiguity.end &&
          ambiguity.start < other.end,
      ),
  );
};
