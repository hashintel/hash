import { describe, expect, test } from "vitest";

import { type MessageSpan, parseSpans } from "./parse-spans.ts";

const reservoir =
  "Level sat at 3.5 m. I read it as the town going quiet, and inflow runs 15-25 l/s from about 4:10. RheinGate says the pump did not stop. Does it reset on its own?";

const spanHolding = (spans: readonly MessageSpan[], words: string) => {
  const span = spans.find((each) => each.text.includes(words));
  if (span === undefined) throw new Error(`No span holds "${words}".`);
  return span;
};

describe("parseSpans", () => {
  const spans = parseSpans(reservoir);

  test("numbers the spans from 1 in message order, without overlap", () => {
    expect(spans.map(({ n }) => n)).toEqual(
      spans.map((_span, index) => index + 1),
    );
    for (const [earlier, later] of spans
      .slice(0, -1)
      .map((span, index) => [span, spans[index + 1]] as const))
      expect(earlier.end).toBeLessThanOrEqual(later?.start ?? Infinity);
  });

  test("cuts every quote from the message by its offsets", () => {
    for (const span of spans)
      expect(span.text).toBe(reservoir.slice(span.start, span.end));
  });

  test("joining the spans and the gaps between them gives back the message, and only whitespace falls between", () => {
    let joined = "";
    let cursor = 0;
    for (const span of spans) {
      const gap = reservoir.slice(cursor, span.start);
      expect(gap.trim()).toBe("");
      joined += gap + reservoir.slice(span.start, span.end);
      cursor = span.end;
    }
    expect(reservoir.slice(cursor).trim()).toBe("");
    expect(joined + reservoir.slice(cursor)).toBe(reservoir);
  });

  test("a unit abbreviation before a full stop still ends the sentence, and the quantity keeps no full stop", () => {
    const level = spanHolding(spans, "Level sat");
    expect(level.text).toBe("Level sat at 3.5 m.");
    expect(level.marks.quantities).toEqual(["3.5 m"]);
    expect(spanHolding(spans, "I read it as").start).toBeGreaterThan(level.end);
  });

  test("marks a range with a unit as one quantity", () => {
    expect(spanHolding(spans, "inflow").marks.quantities).toEqual([
      "15-25 l/s",
    ]);
  });

  test("marks a hedged time, and the hedge", () => {
    const inflow = spanHolding(spans, "inflow");
    expect(inflow.marks.times).toEqual(["about 4:10"]);
    expect(inflow.marks.hedges).toEqual(["about"]);
    expect(spanHolding(spans, "I read it as").marks.hedges).toEqual([
      "I read it as",
    ]);
  });

  test.each([
    ["The level is about 5.25 m.", "about 5.25 m"],
    ["The pipe is 5.25 km long.", "5.25 km"],
    ["Losses are 5.25% a day.", "5.25% a day"],
  ])(
    "marks a decimal with a unit after it as a quantity and no time: %s",
    (message, quantity) => {
      const [span] = parseSpans(message);
      expect(span?.marks.quantities).toEqual([quantity]);
      expect(span?.marks.times.filter((time) => /\d/.test(time))).toEqual([]);
    },
  );

  test.each([
    ["It ends at 16.30 pm.", "at 16.30 pm"],
    ["It opens at 9.15 am.", "at 9.15 am"],
    ["We stop about 16.30.", "about 16.30"],
    ["We stop at 16.30.", "at 16.30"],
    ["Level hits around 5:25 m.", "around 5:25"],
  ])("still marks the clock time in %s", (message, time) => {
    const [span] = parseSpans(message);
    expect(span?.marks.times).toEqual([time]);
  });

  test("marks reported speech and negation", () => {
    const report = spanHolding(spans, "RheinGate");
    expect(report.marks.reported).toEqual(["RheinGate says"]);
    expect(report.marks.negations).toEqual(["not"]);
  });

  test("marks a question, and only the question", () => {
    expect(
      spans.filter(({ marks }) => marks.question).map(({ text }) => text),
    ).toEqual(["Does it reset on its own?"]);
  });

  test("a span with nothing to mark carries empty marks", () => {
    const [span] = parseSpans("The town goes quiet.");
    expect(span?.marks).toEqual({
      quantities: [],
      times: [],
      hedges: [],
      negations: [],
      reported: [],
      question: false,
    });
  });

  test("every line of a list is its own span", () => {
    expect(
      parseSpans("Two pumps\nOne reservoir\n\nA float switch").map(
        ({ text }) => text,
      ),
    ).toEqual(["Two pumps", "One reservoir", "A float switch"]);
  });
});

describe("parseSpans across wide whitespace", () => {
  test("a long run of spaces between words leaves the marks on the words", () => {
    const [span] = parseSpans(`Stock${" ".repeat(24)}12 pallets.`);
    expect(span?.marks.quantities).toEqual(["12 pallets"]);
  });

  test("a table with aligned columns marks each row's number", () => {
    const table = `Item${" ".repeat(22)}Qty\nPallets${" ".repeat(19)}12\nCrates${" ".repeat(20)}30\n`;
    expect(
      parseSpans(table).map(({ text, marks }) => [text, marks.quantities]),
    ).toEqual([
      [`Item${" ".repeat(22)}Qty`, []],
      [`Pallets${" ".repeat(19)}12`, ["12"]],
      [`Crates${" ".repeat(20)}30`, ["30"]],
    ]);
  });

  test("an indented list after blank lines marks each line's quantity and time", () => {
    const list = `Notes:${"\n".repeat(22)}${" ".repeat(30)}- the truck holds 26 pallets\n${" ".repeat(30)}- unloading takes 40 minutes`;
    expect(
      parseSpans(list).map(({ text, marks }) => [
        text,
        marks.quantities,
        marks.times,
      ]),
    ).toEqual([
      ["Notes:", [], []],
      ["- the truck holds 26 pallets", ["26 pallets"], []],
      ["- unloading takes 40 minutes", [], ["40 minutes"]],
    ]);
  });
});

describe("parseSpans on a long message", () => {
  /** Short lines and questions, with a quantity on every other line. */
  const shortLines = (chars: number) => "1 m?\na\n".repeat(chars / 7);

  /** The fastest of three runs, so a pause elsewhere counts once at most. */
  const fastestMs = (message: string) =>
    Math.min(
      ...[0, 1, 2].map(() => {
        const started = performance.now();
        parseSpans(message);
        return performance.now() - started;
      }),
    );

  // Measured at about 50 ms for 32,000 characters. Four times the
  // characters take four times as long when the parse is linear; the ratio
  // allows twice that, and a parse quadratic in the message exceeds it.
  test("parses 32,000 characters of short lines within 1 s, in time linear in the message", () => {
    parseSpans("Load the tagger first.");
    const quarterMs = fastestMs(shortLines(8_008));
    const fullMs = fastestMs(shortLines(32_004));
    expect(fullMs).toBeLessThan(1_000);
    expect(fullMs).toBeLessThan(8 * quarterMs);
  });
});
