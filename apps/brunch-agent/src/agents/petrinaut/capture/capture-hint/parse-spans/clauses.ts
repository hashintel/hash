import type { TaggedToken } from "./tagger.ts";

/** A stretch of the message by its offsets. */
export interface Range {
  readonly start: number;
  readonly end: number;
}

/** Narrow a range so it neither starts nor ends with whitespace. */
export const trimRange = (text: string, { start, end }: Range): Range => {
  let from = start;
  let to = end;
  while (from < to && /\s/.test(text[from] ?? "")) from++;
  while (to > from && /\s/.test(text[to - 1] ?? "")) to--;
  return { start: from, end: to };
};

const sentenceSegmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/**
 * Sentences by `Intl.Segmenter`, with every line break also ending one:
 * people send lists as one item per line or paragraph.
 */
export const splitSentences = (text: string): Range[] =>
  [...sentenceSegmenter.segment(text)].flatMap(({ index, segment }) => {
    const sentence = trimRange(text, {
      start: index,
      end: index + segment.length,
    });
    const parts: Range[] = [];
    let cursor = sentence.start;
    for (const lineBreak of text
      .slice(sentence.start, sentence.end)
      .matchAll(/\n+/g)) {
      parts.push(
        trimRange(text, {
          start: cursor,
          end: sentence.start + lineBreak.index,
        }),
      );
      cursor = sentence.start + lineBreak.index + lineBreak[0].length;
    }
    parts.push(trimRange(text, { start: cursor, end: sentence.end }));
    return parts.filter((part) => part.end > part.start);
  });

/**
 * The tokens that lie wholly within each sentence, in one pass over both.
 * Both are in message order and neither overlaps itself.
 */
export const tokensBySentence = (
  sentences: readonly Range[],
  tokens: readonly TaggedToken[],
): TaggedToken[][] => {
  let next = 0;
  return sentences.map((sentence) => {
    while ((tokens[next]?.start ?? Infinity) < sentence.start) next++;
    const within: TaggedToken[] = [];
    for (
      let token = tokens[next];
      token !== undefined && token.end <= sentence.end;
      token = tokens[++next]
    )
      within.push(token);
    return within;
  });
};

const isVerb = (token: TaggedToken | undefined): boolean =>
  token?.pos === "VERB" || token?.pos === "AUX";

const subjectTags = new Set(["PRON", "DET", "PROPN", "NOUN", "NUM"]);

/**
 * Cut one sentence into clauses by rules over word classes. A cut falls at
 * `;`, a spaced dash, or a colon with at least two words after it; at a comma
 * followed by a subject and a verb within four words, by a verb ("sent by
 * radio"), by "which", by "and", "but", "so" or "then" leading into a verb,
 * or by a verbless fragment holding a number ("6 m deep"); and at "and",
 * "but" or "so" leading into a verb or a subject and a verb. Commas between
 * the items of a list are not cut.
 */
export const splitClauses = (
  text: string,
  sentence: Range,
  /** The tokens wholly within the sentence, in order. */
  tokens: readonly TaggedToken[],
): Range[] => {
  /** Whether a comma falls between token `index` and the one before it. */
  const commaBefore = (index: number): boolean =>
    text.slice(tokens[index - 1]?.end, tokens[index]?.start).includes(",");
  const subjectThenVerb = (index: number): boolean =>
    subjectTags.has(tokens[index]?.pos ?? "") &&
    tokens.slice(index + 1, index + 5).some(isVerb);

  const cuts: number[] = [];
  for (const [index, token] of tokens.entries()) {
    const previous = tokens[index - 1];
    const gapBefore = previous ? text.slice(previous.end, token.start) : "";
    const punctuation =
      gapBefore.replace(/\s/g, "") ||
      (/^[,;:]$/.test(previous?.value ?? "") ? (previous?.value ?? "") : "");
    const word = token.value.toLowerCase();
    let cut = false;
    if (
      punctuation.includes(";") ||
      /^[-–]$/.test(punctuation) ||
      (punctuation.includes(":") && tokens.length - index >= 2)
    )
      cut = true;
    else if (punctuation.includes(",")) {
      let fragmentEnd = index + 1;
      while (fragmentEnd < tokens.length && !commaBefore(fragmentEnd))
        fragmentEnd++;
      const fragment = tokens.slice(index, fragmentEnd);
      if (word === "which" || subjectThenVerb(index) || isVerb(token))
        cut = true;
      else if (
        /^(?:and|but|so|then)$/.test(word) &&
        (isVerb(tokens[index + 1]) ||
          isVerb(tokens[index + 2]) ||
          subjectThenVerb(index + 1))
      )
        cut = true;
      else if (
        fragment.some((each) => each.pos === "NUM") &&
        !fragment.some(isVerb)
      )
        cut = true;
    } else if (
      /^(?:and|but|so)$/.test(word) &&
      index > 1 &&
      (isVerb(tokens[index + 1]) ||
        (isVerb(tokens[index + 2]) && tokens[index + 1]?.pos === "ADV") ||
        subjectThenVerb(index + 1))
    )
      cut = true;
    if (cut) cuts.push(token.start);
  }

  const edges = [sentence.start, ...cuts, sentence.end];
  return edges
    .slice(0, -1)
    .map((start, index) =>
      trimRange(text, { start, end: edges[index + 1] ?? sentence.end }),
    )
    .filter(
      (clause) =>
        clause.end > clause.start &&
        /\w/.test(text.slice(clause.start, clause.end)),
    );
};
