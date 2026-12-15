/** What a mark points at in a span; `question` marks a whole sentence. */
export type MarkKind =
  | "quantity"
  | "time"
  | "hedge"
  | "negation"
  | "reported"
  | "question";

/** One mark, by its offsets into the message. */
export interface Mark {
  readonly kind: MarkKind;
  readonly start: number;
  readonly end: number;
}

const hedgeWords = [
  "about",
  "around",
  "roughly",
  "approximately",
  "usually",
  "typically",
  "typical",
  "probably",
  "maybe",
  "perhaps",
  "sometimes",
  "fairly",
  "basically",
  "mainly",
  "mostly",
  "generally",
  "normally",
  "might",
  "may",
  "could",
  "possibly",
  "likely",
  "quiet-ish",
  "or so",
  "i think",
  "i'd say",
  "i'd assume",
  "i guess",
  "i suppose",
  "i believe",
  "from memory",
  "not sure",
  "i'm not sure",
  "i read it as",
  "my view is",
  "as far as i know",
  "more or less",
  "rough estimates",
  "rough",
  "estimates",
  "i reckon",
  "i expect",
  "seems",
  "apparently",
];

const unitWords =
  "m³|m3|m|mm|cm|km|l\\/s|l|litres?|liters?|°c|° c|c|°f|%|kg|g|t|tonnes?|kw|mw|kwh|bar|psi|metres?|meters?|percent";
const timeUnit =
  "seconds?|secs?|minutes?|mins?|hours?|hrs?|h|days?|weeks?|months?|years?|shifts?|nights?|mornings?";
const numberWord =
  "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|a hundred|half|a couple of|a few";
const number = `(?:€|£|\\$)?\\d+(?:[.,]\\d+)*(?:\\s\\d\\/\\d)?(?:\\s?(?:-|–|to)\\s?\\d+(?:[.,]\\d+)*)?|(?:${numberWord})(?:\\s(?:or|to)\\s(?:${numberWord}))?`;
const weekday =
  "monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekdays?|weekends?";
const month =
  "january|february|march|april|may|june|july|august|september|october|november|december";

const patterns: readonly (readonly [MarkKind, RegExp])[] = [
  [
    "time",
    new RegExp(
      `\\b(?:every|within|for|over|after|before|until|by|per|each|an|a|past|up to)?\\s?(?:${number})\\s?(?:${timeUnit})\\b(?:\\s(?:an?|per)\\s(?:${timeUnit}))?`,
      "gi",
    ),
  ],
  [
    "time",
    new RegExp(
      `\\b(?:at|from|until|by|before|after|around|about)?\\s?\\d{1,2}(?::\\d{2}\\b|\\.\\d{2}\\b(?!\\s?(?:${unitWords})(?![\\w])))(?:\\s?(?:am|pm))?(?:\\s(?:${weekday}))?`,
      "gi",
    ),
  ],
  [
    "time",
    /\b\d{1,2}(?:\s?(?:am|pm))\b|\b\d{1,2}\s(?:to|-)\s\d{1,2}(?:\s?(?:am|pm))?\b(?=\s(?:on|am|pm|in the))/gi,
  ],
  [
    "time",
    new RegExp(
      `\\b(?:(?:this|last|next|on|every|each|the)\\s)?(?:${weekday}|${month}|summer|winter|spring|autumn)(?:\\s(?:night|morning|afternoon|evening|nights|mornings))?\\b(?:\\s\\d{1,2})?`,
      "gi",
    ),
  ],
  ["time", new RegExp(`\\b\\d{1,2}\\s(?:${month})\\b`, "gi")],
  [
    "time",
    /\b(?:overnight|weekly|daily|hourly|today|tonight|yesterday|tomorrow|this morning|early in the morning|morning peak|night-time|afterwards|straight away)\b/gi,
  ],
  [
    "time",
    new RegExp(
      `\\b(?:${number})\\s(?:calls?|tickets?|emails?|lots?|wafers?|trucks?)\\s(?:an?|per)\\s(?:${timeUnit})\\b`,
      "gi",
    ),
  ],
  [
    "quantity",
    new RegExp(
      `(?:${number})\\s?(?:${unitWords})(?![\\w])(?:\\s(?:per|a|an)\\s(?:metre|meter|hour|day|minute)s?)?`,
      "gi",
    ),
  ],
  ["quantity", /(?:€|£|\$)\s?\d+(?:[.,]\d+)*/g],
  [
    "quantity",
    new RegExp(
      `\\b(?:${numberWord}|\\d+)\\s(?:agents?|lots?|chillers?|trucks?|tankers?|shippers?|callers?|calls?|minutes? average|starts?|good shipments?)\\b`,
      "gi",
    ),
  ],
  ...hedgeWords.map(
    (word) =>
      [
        "hedge",
        new RegExp(
          `(?<![\\w'])${word.replace(/[-']/g, (character) => `\\${character}`)}(?![\\w'])`,
          "gi",
        ),
      ] as const,
  ),
  [
    "negation",
    /\b(?:not|no|never|nothing|nobody|none|neither|nor|without|cannot)\b|\w+n['’]t\b/gi,
  ],
  [
    "reported",
    /\b(?:the\s)?(?:[A-Z]\w+|vendor|contractor|supplier|carrier|customer team|report|export|trend|instruction|clinic|customs|QA)(?:'s)?\s(?:\w+\s)?(?:says|said|reports|reported|shows|showed|told|acknowledged|claims)\b|\baccording to\s(?:the\s)?\w+/g,
  ],
];

/**
 * Quantities, times, hedges, negation and reported speech, found by word
 * lists and patterns. A pattern may take a space before its match, so each
 * mark is trimmed to the words it covers.
 */
export const findMarks = (text: string): Mark[] =>
  patterns.flatMap(([kind, pattern]) =>
    [...text.matchAll(pattern)].flatMap((match) => {
      const leading = match[0].length - match[0].trimStart().length;
      const start = match.index + leading;
      const end = match.index + match[0].trimEnd().length;
      return end > start ? [{ kind, start, end }] : [];
    }),
  );
