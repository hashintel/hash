/**
 * An edit to a text as the ranges that differ, so that a patch says what was
 * typed and leaves the rest of the text alone.
 *
 * An index counts UTF-16 code units, as `String.prototype.slice` and
 * Automerge do.
 */

/** One range of a text, and what is there instead. */
export type TextEdit = {
  /** Where the range starts, in the text before any edit of its list. */
  readonly index: number;
  readonly removed: string;
  readonly inserted: string;
};

/**
 * How many characters two texts can differ by and still be compared one by
 * one. The time that takes grows with the square of the difference.
 */
const mostSteps = 500;

const isHighSurrogate = (unit: number): boolean =>
  unit >= 0xd800 && unit < 0xdc00;
const isLowSurrogate = (unit: number): boolean =>
  unit >= 0xdc00 && unit < 0xe000;

/**
 * The code points of a text, none of which is stored in halves. An emoji made
 * of several, such as a family, counts as several.
 */
const charactersOf = (text: string): string[] => Array.from(text);

/** One character removed or inserted, `at` a character of the text before. */
type Step = { at: number; removed: string; inserted: string };

/**
 * The fewest characters to remove and insert that turn `before` into `after`,
 * the last one first, or `null` when there are more than `mostSteps`.
 *
 * This is Myers' algorithm. A diagonal is a number of characters removed less
 * a number inserted, and after each step it keeps how far into `before` every
 * diagonal can get.
 */
const stepsBetween = (
  before: readonly string[],
  after: readonly string[],
): Step[] | null => {
  const limit = Math.min(mostSteps, before.length + after.length);
  const middle = limit + 1;
  const furthest = new Int32Array(2 * limit + 3).fill(-1);
  furthest[middle + 1] = 0;
  const inserts = (reached: Int32Array, diagonal: number, count: number) =>
    diagonal === -count ||
    (diagonal !== count &&
      reached[middle + diagonal - 1]! < reached[middle + diagonal + 1]!);

  /** How far each diagonal got before each step. */
  const trace: Int32Array[] = [];
  const isReached = (count: number): boolean => {
    for (let diagonal = -count; diagonal <= count; diagonal += 2) {
      let at = inserts(furthest, diagonal, count)
        ? furthest[middle + diagonal + 1]!
        : furthest[middle + diagonal - 1]! + 1;
      while (at < before.length && before[at] === after[at - diagonal]) {
        at++;
      }
      furthest[middle + diagonal] = at;
      if (at >= before.length && at - diagonal >= after.length) {
        return true;
      }
    }
    return false;
  };
  for (let count = 0; ; count++) {
    if (count > limit) {
      return null;
    }
    trace.push(furthest.slice());
    if (isReached(count)) {
      break;
    }
  }

  const steps: Step[] = [];
  let diagonal = before.length - after.length;
  for (let count = trace.length - 1; count > 0; count--) {
    const reached = trace[count]!;
    if (inserts(reached, diagonal, count)) {
      diagonal++;
      const at = reached[middle + diagonal]!;
      steps.push({ at, removed: "", inserted: after[at - diagonal]! });
    } else {
      diagonal--;
      const at = reached[middle + diagonal]!;
      steps.push({ at, removed: before[at]!, inserted: "" });
    }
  }
  return steps;
};

/**
 * The edits that turn `before` into `after`, from the first to the last. They
 * are ranges of whole characters, so none cuts an emoji in two. Two texts
 * with little in common are one edit.
 */
export const diffTexts = (before: string, after: string): TextEdit[] => {
  if (before === after) {
    return [];
  }
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (
    start < shorter &&
    before.charCodeAt(start) === after.charCodeAt(start)
  ) {
    start++;
  }
  if (start > 0 && isHighSurrogate(before.charCodeAt(start - 1))) {
    start--;
  }
  let sameAtEnd = 0;
  while (
    sameAtEnd < shorter - start &&
    before.charCodeAt(before.length - 1 - sameAtEnd) ===
      after.charCodeAt(after.length - 1 - sameAtEnd)
  ) {
    sameAtEnd++;
  }
  if (
    sameAtEnd > 0 &&
    isLowSurrogate(before.charCodeAt(before.length - sameAtEnd))
  ) {
    sameAtEnd--;
  }

  const removed = before.slice(start, before.length - sameAtEnd);
  const inserted = after.slice(start, after.length - sameAtEnd);
  const whole = [{ index: start, removed, inserted }];
  if (removed === "" || inserted === "") {
    return whole;
  }
  const characters = charactersOf(removed);
  const steps = stepsBetween(characters, charactersOf(inserted));
  if (steps === null) {
    return whole;
  }

  /** Where each character starts in `before`. */
  const starts = [start];
  for (const character of characters) {
    starts.push(starts.at(-1)! + character.length);
  }
  const edits: TextEdit[] = [];
  for (const step of steps.reverse()) {
    const index = starts[step.at]!;
    const last = edits.at(-1);
    if (last !== undefined && last.index + last.removed.length === index) {
      edits[edits.length - 1] = {
        index: last.index,
        removed: last.removed + step.removed,
        inserted: last.inserted + step.inserted,
      };
    } else {
      edits.push({ index, removed: step.removed, inserted: step.inserted });
    }
  }
  return edits;
};

/** `text` with `edits` made, or `null` when it does not hold what they remove. */
export const applyTextEdits = (
  text: string,
  edits: readonly TextEdit[],
): string | null => {
  let written = "";
  let copiedTo = 0;
  for (const { index, removed, inserted } of edits) {
    if (
      index < copiedTo ||
      index > text.length ||
      !text.startsWith(removed, index)
    ) {
      return null;
    }
    written += text.slice(copiedTo, index) + inserted;
    copiedTo = index + removed.length;
  }
  return written + text.slice(copiedTo);
};

/** The edits that undo `edits`, on the text they made. */
export const invertTextEdits = (edits: readonly TextEdit[]): TextEdit[] => {
  let shift = 0;
  return edits.map(({ index, removed, inserted }) => {
    const inverse = {
      index: index + shift,
      removed: inserted,
      inserted: removed,
    };
    shift += inserted.length - removed.length;
    return inverse;
  });
};

/**
 * `edits`, made on the text `madeOn`, where they belong in `text`, which
 * others made of it. `null` when others changed the same characters, or left
 * nothing of what was on either side of an insertion.
 */
export const moveTextEdits = (
  edits: readonly TextEdit[],
  madeOn: string,
  text: string,
): TextEdit[] | null => {
  const others = diffTexts(madeOn, text);
  const moved: TextEdit[] = [];
  for (const edit of edits) {
    const end = edit.index + edit.removed.length;
    let shift = 0;
    let isStartGone = edit.index === 0;
    let isEndGone = end === madeOn.length;
    for (const other of others) {
      const otherEnd = other.index + other.removed.length;
      if (otherEnd <= edit.index) {
        shift += other.inserted.length - other.removed.length;
      } else if (other.index < end) {
        return null;
      }
      if (other.removed !== "") {
        isStartGone ||= otherEnd === edit.index;
        isEndGone ||= other.index === end;
      }
    }
    if (edit.removed === "" && isStartGone && isEndGone && others.length > 0) {
      return null;
    }
    moved.push({ ...edit, index: edit.index + shift });
  }
  return moved;
};
