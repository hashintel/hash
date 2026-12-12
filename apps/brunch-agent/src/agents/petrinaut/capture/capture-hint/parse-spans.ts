import {
  type Range,
  splitClauses,
  splitSentences,
  tokensBySentence,
} from "./parse-spans/clauses.ts";
import { findMarks, type Mark, type MarkKind } from "./parse-spans/marks.ts";
import { tagText } from "./parse-spans/tagger.ts";

/** What code found in a span, each quoted from the message by offset. */
export interface SpanMarks {
  readonly quantities: readonly string[];
  readonly times: readonly string[];
  readonly hedges: readonly string[];
  readonly negations: readonly string[];
  /** Who or what the person is reporting: "RheinGate says". */
  readonly reported: readonly string[];
  /** Whether the span sits in a sentence that ends with a question mark. */
  readonly question: boolean;
}

/** One clause of the person's message, numbered from 1 in message order. */
export interface MessageSpan {
  readonly n: number;
  /** Exactly `message.slice(start, end)`. */
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly marks: SpanMarks;
}

/**
 * Join overlapping marks of one kind into one, so a time the tagger found
 * ("4:10") and the same time a pattern found with its preposition ("about
 * 4:10") are quoted once.
 */
const mergeOverlapping = (marks: readonly Range[]): Range[] => {
  const merged: Range[] = [];
  for (const mark of marks.toSorted(
    (left, right) => left.start - right.start || right.end - left.end,
  )) {
    const last = merged.at(-1);
    if (last && mark.start < last.end)
      merged[merged.length - 1] = {
        start: last.start,
        end: Math.max(last.end, mark.end),
      };
    else merged.push(mark);
  }
  return merged;
};

/**
 * The tagger keeps a sentence's full stop on a unit abbreviation ("5.4 m."),
 * so a mark ends before any closing punctuation.
 */
const withoutClosingPunctuation = (
  text: string,
  start: number,
  end: number,
): number => {
  let to = end;
  while (to > start && /[.,;:!?)]/.test(text[to - 1] ?? "")) to--;
  return to;
};

const within = (inner: Range, outer: Range): boolean =>
  inner.start >= outer.start && inner.end <= outer.end;

/**
 * The quantities that no time holds, in one pass over both: `times` are
 * merged, so the only time that can hold a quantity is the last to start at
 * or before it.
 */
const outsideTimes = (
  quantities: readonly Range[],
  times: readonly Range[],
): Range[] => {
  let next = 0;
  return quantities.filter((quantity) => {
    while ((times[next + 1]?.start ?? Infinity) <= quantity.start) next++;
    const time = times[next];
    return time === undefined || !within(quantity, time);
  });
};

/**
 * The marks that start within each span, in one pass over both: the spans
 * are in message order and do not overlap.
 */
const marksBySpan = (
  spans: readonly Range[],
  marks: readonly Mark[],
): Mark[][] => {
  const sorted = marks.toSorted((left, right) => left.start - right.start);
  let next = 0;
  return spans.map((span) => {
    while ((sorted[next]?.start ?? Infinity) < span.start) next++;
    const starting: Mark[] = [];
    for (
      let mark = sorted[next];
      mark !== undefined && mark.start < span.end;
      mark = sorted[++next]
    )
      starting.push(mark);
    return starting;
  });
};

/**
 * Split the person's words into numbered clauses and mark each one's
 * quantities, times, hedges, negation, reported speech and questions.
 * Sentences come from `Intl.Segmenter`, clauses from rules over the tagger's
 * word classes, marks from word lists and patterns joined with the tagger's
 * number and time entities. Every quote is cut from `message` by offset.
 * Each step is one pass over the message, so the work grows linearly with it.
 */
export const parseSpans = (message: string): MessageSpan[] => {
  const { tokens, measures } = tagText(message);
  const sentences = splitSentences(message);
  const sentenceTokens = tokensBySentence(sentences, tokens);
  const clauses = sentences.flatMap((sentence, index) => {
    const question = /\?\s*$/.test(message.slice(sentence.start, sentence.end));
    return splitClauses(message, sentence, sentenceTokens[index] ?? []).map(
      ({ start, end }) => ({ start, end, question }),
    );
  });
  const spanMarks = marksBySpan(clauses, [...findMarks(message), ...measures]);

  return clauses.map((span, index) => {
    const marks = spanMarks[index] ?? [];
    const quoted = (kind: MarkKind): Range[] =>
      mergeOverlapping(
        marks
          .filter((mark) => mark.kind === kind)
          .map((mark) => ({
            start: mark.start,
            end: withoutClosingPunctuation(
              message,
              mark.start,
              Math.min(mark.end, span.end),
            ),
          }))
          .filter((mark) => mark.end > mark.start),
      );
    const quote = ({ start, end }: Range) => message.slice(start, end);
    const times = quoted("time");
    return {
      n: index + 1,
      text: quote(span),
      start: span.start,
      end: span.end,
      marks: {
        quantities: outsideTimes(quoted("quantity"), times).map(quote),
        times: times.map(quote),
        hedges: quoted("hedge").map(quote),
        negations: quoted("negation").map(quote),
        reported: quoted("reported").map(quote),
        question: span.question,
      },
    };
  });
};
