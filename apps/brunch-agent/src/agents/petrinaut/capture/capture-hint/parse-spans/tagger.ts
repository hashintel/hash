import model from "wink-eng-lite-web-model";
import winkNlp, { type Detail, type WinkMethods } from "wink-nlp";

/** A word as the tagger read it, by its offsets into the message. */
export interface TaggedToken {
  readonly start: number;
  readonly end: number;
  readonly value: string;
  /** Universal part-of-speech tag: `NOUN`, `VERB`, `AUX`, `PRON`, … */
  readonly pos: string;
}

/** A number, time or date the tagger recognised, by its offsets. */
export interface TaggedMeasure {
  readonly kind: "quantity" | "time";
  readonly start: number;
  readonly end: number;
}

export interface TaggedText {
  readonly tokens: readonly TaggedToken[];
  readonly measures: readonly TaggedMeasure[];
}

/**
 * The model is about 4 MB and takes tens of milliseconds to load, so it loads
 * on the first message rather than when the server starts.
 */
let tagger: WinkMethods | undefined;

const loadTagger = (): WinkMethods => {
  tagger ??= winkNlp(model);
  return tagger;
};

const timeEntityTypes = new Set(["DATE", "TIME", "DURATION"]);
const quantityEntityTypes = new Set([
  "CARDINAL",
  "MONEY",
  "PERCENT",
  "ORDINAL",
]);
/** Unit tokens the tagger splits off a number: `m`, `³`, `l`, `/`, `s`, `°`, `C`, `%`. */
const unitTokenPattern = /^(?:m|³|l|\/|s|°|c|%|mm|kg|h)$/i;
const durationNounPattern = /^(?:hours?|minutes?|days?)$/;
/**
 * How far past the whitespace after the previous token a token's text may
 * start; one found further on is another occurrence of a token the tagger
 * normalised. The whitespace itself may be any length.
 */
const falseMatchDistance = 20;

/**
 * Word classes and the tagger's number and time entities for one message.
 * The tagger reports tokens, not offsets, so each token is found in the text
 * by searching forward from the previous one; a token the tagger normalised
 * past recognition is placed at the cursor.
 */
export const tagText = (text: string): TaggedText => {
  const nlp = loadTagger();
  const { its } = nlp;
  const doc = nlp.readDoc(text);
  // oxlint-disable-next-line typescript/unbound-method -- wink accepts only its own readers, checked by identity, so they go in unwrapped.
  const values = doc.tokens().out(its.value) as string[];
  // oxlint-disable-next-line typescript/unbound-method -- wink accepts only its own readers, checked by identity, so they go in unwrapped.
  const tags = doc.tokens().out(its.pos) as string[];

  const tokens: TaggedToken[] = [];
  let cursor = 0;
  for (const [index, value] of values.entries()) {
    let wordAt = cursor;
    while (wordAt < text.length && /\s/.test(text[wordAt] ?? "")) wordAt++;
    const found = text
      .slice(cursor, wordAt + falseMatchDistance + value.length)
      .indexOf(value);
    const at = found < 0 ? cursor : cursor + found;
    tokens.push({
      start: at,
      end: at + value.length,
      value,
      pos: tags[index] ?? "X",
    });
    cursor = at + value.length;
  }

  const unitFollows = (index: number): boolean => {
    const current = tokens[index];
    const next = tokens[index + 1];
    return (
      current !== undefined &&
      next !== undefined &&
      unitTokenPattern.test(next.value) &&
      next.start - current.end <= 1
    );
  };

  // oxlint-disable-next-line typescript/unbound-method -- wink accepts only its own readers, checked by identity, so they go in unwrapped.
  const details = doc.entities().out(its.detail) as Detail[];
  // oxlint-disable-next-line typescript/unbound-method -- wink accepts only its own readers, checked by identity, so they go in unwrapped.
  const spans = doc.entities().out(its.span) as number[][];
  const measures: TaggedMeasure[] = [];
  for (const [index, detail] of details.entries()) {
    const [first, last] = spans[index] ?? [];
    if (first === undefined || last === undefined) continue;
    const startToken = tokens[first];
    if (startToken === undefined) continue;
    if (timeEntityTypes.has(detail.type)) {
      const endToken = tokens[last];
      if (endToken)
        measures.push({
          kind: "time",
          start: startToken.start,
          end: endToken.end,
        });
      continue;
    }
    if (!quantityEntityTypes.has(detail.type)) continue;
    // Extend a number over the unit tokens right after it, or else over one
    // counted noun ("two agents"); take a euro sign before it.
    let end = last;
    while (unitFollows(end)) end++;
    const counted = tokens[end + 1];
    if (
      end === last &&
      counted?.pos === "NOUN" &&
      !durationNounPattern.test(counted.value)
    )
      end++;
    const start =
      first > 0 && tokens[first - 1]?.value === "€" ? first - 1 : first;
    const from = tokens[start];
    const to = tokens[end];
    if (from && to)
      measures.push({ kind: "quantity", start: from.start, end: to.end });
  }
  return { tokens, measures };
};
