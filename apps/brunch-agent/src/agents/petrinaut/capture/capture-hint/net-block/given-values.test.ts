import { describe, expect, test } from "vitest";

import { readGivenValue } from "./given-values.ts";

const readings = (quote: string) => readGivenValue(quote)?.readings;

describe("readGivenValue", () => {
  test.each([
    ["5.25 m", 5.25],
    ["£3.75", 3.75],
    ["125.50 kg", 125.5],
    ["3002.15 vs", 3002.15],
  ])("reads the decimal quantity %s as its number", (quote, value) => {
    expect(readings(quote)).toEqual([[value]]);
  });

  test("reads a decimal duration as its number in every time unit", () => {
    const [reading] = readings("1.25 hours") ?? [];
    expect(reading).toEqual(expect.arrayContaining([1.25, 75, 4500]));
  });

  test.each([
    ["at 4:10", 250],
    ["at 16.30", 990],
    ["4 pm", 960],
    ["at 9.15 am", 555],
    ["by 16:30 Monday", 990],
    ["Tuesday 05:28", 328],
    ["8 to 10 am", 480],
  ])(
    "reads the clock time %s as hours, minutes and seconds past midnight",
    (quote, minutes) => {
      expect(readings(quote)).toEqual([[minutes / 60, minutes, minutes * 60]]);
    },
  );
});
