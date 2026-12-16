/**
 * The numbers a quoted quantity or time could be written as in a net: each
 * of its values in every time unit a net may count in, and for a rate or an
 * interval its reciprocal. A quote with no number in it, a bare number, a date or a
 * lone "one" has none.
 */

const secondsPerUnit: readonly (readonly [RegExp, number])[] = [
  [/^(?:seconds?|secs?|s)$/, 1],
  [/^(?:minutes?|mins?)$/, 60],
  [/^(?:hours?|hrs?|h)$/, 3600],
  [/^(?:days?|nights?|mornings?)$/, 86_400],
  [/^weeks?$/, 604_800],
  [/^months?$/, 2_629_800],
  [/^years?$/, 31_557_600],
];

/** The units a net's time may be counted in, in seconds. */
const netTimeUnits = [1, 60, 3600, 86_400, 604_800];

const unitSeconds = (word: string): number | undefined =>
  secondsPerUnit.find(([pattern]) => pattern.test(word))?.[1];

const numberWords: Readonly<Record<string, number>> = {
  "a couple of": 2,
  "a hundred": 100,
  half: 0.5,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  hundred: 100,
};

const numberWordPattern = Object.keys(numberWords)
  .toSorted((left, right) => right.length - left.length)
  .join("|");

const numberPattern = new RegExp(
  `\\d+(?:[.,]\\d+)*|(?<![\\p{L}])(?:${numberWordPattern})(?![\\p{L}])`,
  "giu",
);

const monthPattern =
  /\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\b/i;

/**
 * A number as written: a comma before exactly three digits groups
 * thousands, any other comma is a decimal point.
 */
const readNumber = (written: string): number | undefined => {
  const word = numberWords[written.toLowerCase()];
  if (word !== undefined) return word;
  const normalised = written
    .replace(/,(?=\d{3}(?:\D|$))/g, "")
    .replace(",", ".");
  const value = Number(normalised);
  return Number.isFinite(value) ? value : undefined;
};

/**
 * A time unit right after a number, or after the other end of its range
 * ("8–14 hours"), and any article before it ("half an hour", "50 an hour").
 */
const timeUnitAfter = new RegExp(
  `^(?:\\s*(?:-|–|to|or)\\s*(?:\\d+(?:[.,]\\d+)*|${numberWordPattern}))?\\s*-?\\s*(an?\\s+)?(seconds?|secs?|minutes?|mins?|hours?|hrs?|h|days?|nights?|mornings?|weeks?|months?|years?)\\b`,
  "i",
);
const perUnit =
  /\b(?:per|an|a|each|every)\s+(seconds?|secs?|minutes?|mins?|hours?|hrs?|h|days?|nights?|weeks?|months?|years?)\b|\/\s*(s|min|h|hr|day|week)\b/i;
const clockPattern = /\b(\d{1,2})(?:[:.](\d{2}))?\s?(am|pm)?\b/i;
const clockPart = String.raw`\d{1,2}(?:[:.]\d{2})?(?:\s?(?:am|pm))?`;
const weekday =
  "monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekdays?|weekends?";
const dayWord = "today|tonight|yesterday|tomorrow";
/**
 * A quote that is a clock time and nothing more, in the forms the parser
 * marks one: "at 4:10", "16.30", "4 pm", "8 to 10 am", "by 16:30 Monday",
 * "Tuesday 05:28", "9.15 tomorrow". A number with a unit or a currency ("5.25 m",
 * "1.25 hours", "£3.75") is no clock time.
 */
const clockQuote = new RegExp(
  `^(?:(?:(?:on|this|last|next|every|each|the)\\s)?(?:${weekday})\\s)?(?:(?:at|from|until|by|before|after|around|about)\\s?)?${clockPart}(?:\\s?(?:-|–|to)\\s?${clockPart})?(?:\\s(?:${weekday}|${dayWord}))?$`,
  "i",
);

/**
 * A rate's unit after a quote the parser cut short ("50" in "50 an hour"),
 * so the value can be read whole.
 */
export const rateTailPattern =
  /^\s+(?:an?|per|each)\s+(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)\b/i;

/** A quoted value and the numbers a net could hold it as. */
export interface GivenValue {
  readonly quote: string;
  /** For each number in the quote, the forms it could take in a net. */
  readonly readings: readonly (readonly number[])[];
}

const inEveryTimeUnit = (seconds: number): number[] =>
  netTimeUnits.map((unit) => seconds / unit);

const withReciprocals = (values: readonly number[]): number[] => [
  ...values,
  ...values.filter((value) => value !== 0).map((value) => 1 / value),
];

/**
 * Clock times ("4:10", "4 am", "16.30") as hours, minutes and seconds past
 * midnight, reading a range by its first end. A time written with a dot and
 * no am or pm ("about 5.25") may as well be a decimal, so it is read as that
 * number too. Midnight written as "24:00" or "24.00" is a clock time; a
 * quote past 24 hours, or with 60 minutes or more ("about 0.75", "24.30"),
 * is not.
 */
const clockReadings = (quote: string): number[][] | undefined => {
  if (
    !clockQuote.test(quote) ||
    !/\d{1,2}[:.]\d{2}|\d\s?(?:am|pm)\b/i.test(quote)
  )
    return undefined;
  const match = clockPattern.exec(quote.slice(quote.search(/\d/)));
  if (!match) return undefined;
  const givenHours = Number(match[1]);
  const givenMinutes = Number(match[2] ?? 0);
  if (givenMinutes >= 60 || givenHours * 60 + givenMinutes > 1440)
    return undefined;
  const hours =
    (Number(match[1]) % 12) + (match[3]?.toLowerCase() === "pm" ? 12 : 0);
  const fullHours = match[3] === undefined ? Number(match[1]) : hours;
  const minutes = fullHours * 60 + Number(match[2] ?? 0);
  const clock = [minutes / 60, minutes, minutes * 60];
  return match[2] !== undefined &&
    match[3] === undefined &&
    match[0].includes(".")
    ? [[...clock, Number(`${match[1]}.${match[2]}`)]]
    : [clock];
};

/**
 * Read a quote the parser marked as a quantity or time. A duration is read
 * in every time unit; a rate ("50 calls an hour", "6 per day") per every
 * time unit and as the interval between; a percentage also as a fraction.
 */
export const readGivenValue = (quote: string): GivenValue | undefined => {
  // A bare number is a list's numeral, a count the quote doesn't say of, or a date.
  if (
    monthPattern.test(quote) ||
    quote.replace(numberPattern, "").replace(/[\s.,–-]/g, "") === ""
  )
    return undefined;
  const clock = clockReadings(quote);
  if (clock) return { quote, readings: clock };
  const numbers = [...quote.matchAll(numberPattern)].flatMap((match) => {
    const value = readNumber(match[0]);
    return value === undefined
      ? []
      : [
          {
            value,
            end: match.index + match[0].length,
            word: !/\d/.test(match[0]),
          },
        ];
  });
  if (numbers.length === 0) return undefined;
  const rate = perUnit.exec(quote);
  // How many times something happened ("three times") is no value a net
  // would hold; "six times an hour" is a rate. A one written as a word is not
  // read, with or without a unit ("one agent", "one hour"): the word is far
  // more often a determiner or pronoun than a number.
  if (
    rate === null &&
    (/\btimes\b/i.test(quote) ||
      numbers.every(({ value, word }) => value === 1 && word))
  )
    return undefined;

  const rateSeconds =
    rate === null
      ? undefined
      : unitSeconds((rate[1] ?? rate[2] ?? "").toLowerCase());
  const percent = /%|percent/i.test(quote);
  const readings = numbers.map(({ value, end }) => {
    const following = quote.slice(end);
    const [, article, unitWord] = timeUnitAfter.exec(following) ?? [];
    const seconds =
      unitWord === undefined ? undefined : unitSeconds(unitWord.toLowerCase());
    // A unit right after the number makes a duration ("every 5 minutes"),
    // and so does one after an article when the number is a fraction of one
    // ("half an hour"); a unit after "per", or after an article following
    // any other number, makes a rate ("50 an hour", "50 calls an hour").
    if (seconds !== undefined && (article === undefined || value < 1))
      return withReciprocals([value, ...inEveryTimeUnit(value * seconds)]);
    if (rateSeconds !== undefined)
      return withReciprocals([value, ...inEveryTimeUnit(rateSeconds / value)]);
    return percent ? [value, value / 100] : [value];
  });
  return { quote, readings };
};
