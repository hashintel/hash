/**
 * What the slot editor can undo and redo: the texts it had before each of
 * its edits, as plain data and the two steps that change it.
 */
import type { Span } from "./operations";

/** The text of the field at one moment, with what was selected in it. */
export type Moment = { text: string; selected: Span | null };

export type History = {
  /** What undo goes back to, the last edit last. */
  past: readonly Moment[];
  /** What redo goes forward to, the last undone edit last. */
  future: readonly Moment[];
};

export const emptyHistory: History = { past: [], future: [] };

/** How many edits back the field remembers. */
const longest = 200;

/** The history after an edit: `before` is one more step to go back to, and nothing is left to redo. */
export const recorded = (history: History, before: Moment): History => ({
  past: [...history.past, before].slice(-longest),
  future: [],
});

/**
 * One step back or forward from `now`: the moment to show, and the history
 * once it is shown. Null where there is no such step.
 */
export const stepped = (
  history: History,
  now: Moment,
  back: boolean,
): { moment: Moment; history: History } | null => {
  const steps = back ? history.past : history.future;
  const moment = steps.at(-1);
  if (!moment) {
    return null;
  }
  const rest = steps.slice(0, -1);
  return {
    moment,
    history: back
      ? { past: rest, future: [...history.future, now] }
      : { past: [...history.past, now], future: rest },
  };
};
