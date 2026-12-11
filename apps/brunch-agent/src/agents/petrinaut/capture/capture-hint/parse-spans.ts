import {
  type Range,
  splitClauses,
  splitSentences,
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
 * Split the person's words into numbered clauses and mark each one's
 * quantities, times, hedges, negation, reported speech and questions.
 * Sentences come from `Intl.Segmenter`, clauses from rules over the tagger's
 * word classes, marks from word lists and patterns joined with the tagger's
 * number and time entities. Every quote is cut from `message` by offset.
 */
export const parseSpans = (message: string): MessageSpan[] => {
  const { tokens, measures } = tagText(message);
  const sentences = splitSentences(message);
  const marks: Mark[] = [...findMarks(message), ...measures];
  const questions = sentences.filter((sentence) =>
    /\?\s*$/.test(message.slice(sentence.start, sentence.end)),
  );

  return sentences
    .flatMap((sentence) => splitClauses(message, sentence, tokens))
    .map((span, index) => {
      const quoted = (kind: MarkKind): Range[] =>
        mergeOverlapping(
          marks
            .filter(
              (mark) =>
                mark.kind === kind &&
                mark.start >= span.start &&
                mark.start < span.end,
            )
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
          quantities: quoted("quantity")
            .filter((quantity) => !times.some((time) => within(quantity, time)))
            .map(quote),
          times: times.map(quote),
          hedges: quoted("hedge").map(quote),
          negations: quoted("negation").map(quote),
          reported: quoted("reported").map(quote),
          question: questions.some((sentence) => within(span, sentence)),
        },
      };
    });
};
