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

  test.each([
    ["at 16.30", 990, 16.3],
    ["about 16.30", 990, 16.3],
    ["16.30 Monday", 990, 16.3],
    ["about 5.25", 325, 5.25],
    ["About 2.50", 170, 2.5],
    ["9.15 tomorrow", 555, 9.15],
    ["9.15 tonight", 555, 9.15],
    ["16.30 today", 990, 16.3],
    ["at 9.30 tomorrow", 570, 9.3],
  ])(
    "reads %s, written with a dot and no am or pm, as a clock time and as its decimal",
    (quote, minutes, decimal) => {
      expect(readings(quote)).toEqual([
        [minutes / 60, minutes, minutes * 60, decimal],
      ]);
    },
  );

  test("reads midnight written as 24:00 as a clock time", () => {
    expect(readings("at 24:00")).toEqual([[24, 1440, 86_400]]);
  });

  test("reads midnight written as 24.00 as a clock time and as its decimal", () => {
    expect(readings("at 24.00")).toEqual([[24, 1440, 86_400, 24]]);
  });

  test("reads a range written with dots by its first end, both ways", () => {
    expect(readings("8.30 to 9.30")).toEqual([[8.5, 510, 30_600, 8.3]]);
  });

  test.each([
    ["about 0.75", 0.75],
    ["about 1.75", 1.75],
    ["at 9.60", 9.6],
    ["at 24.30", 24.3],
    ["about 25.50", 25.5],
  ])("reads %s, which no clock shows, as its decimal only", (quote, value) => {
    expect(readings(quote)).toEqual([[value]]);
  });

  test.each([
    ["1 hour", [1, 60, 3600]],
    ["every 1 minute", [1, 60, 1 / 60]],
  ])("reads %s as a duration in every time unit", (quote, values) => {
    const [reading] = readings(quote) ?? [];
    expect(reading).toEqual(expect.arrayContaining(values));
  });

  test.each([
    ["50 an hour", 72, 180_000],
    ["6 a day", 14_400, 518_400],
    ["1.5 an hour", 2400, 5400],
    ["14 an hour", 3600 / 14, 50_400],
    ["50 per hour", 72, 180_000],
    ["6 times a day", 14_400, 518_400],
  ])(
    "reads %s as a rate, the interval between included, not as a duration",
    (quote, intervalSeconds, durationSeconds) => {
      const [reading = []] = readings(quote) ?? [];
      expect(reading).toContainEqual(expect.closeTo(intervalSeconds, 6));
      expect(reading).not.toContainEqual(durationSeconds);
    },
  );

  test.each([
    ["half an hour", 1800],
    ["half a day", 43_200],
    ["0.5 an hour", 1800],
  ])(
    "reads %s, a fraction of one before an article, as a duration",
    (quote, seconds) => {
      const [reading = []] = readings(quote) ?? [];
      expect(reading).toContain(seconds);
    },
  );

  test.each([
    ["1%", [1, 0.01]],
    ["1 m", [1]],
    ["1 pallet", [1]],
  ])("reads the quantity %s, a one written as a digit", (quote, reading) => {
    expect(readings(quote)).toEqual([reading]);
  });

  test.each([
    "one hour",
    "one week",
    "one agent",
    "one of the docks",
    "one at a time",
    "which one",
    "one",
    "three times",
  ])("does not read %s as a value", (quote) => {
    expect(readGivenValue(quote)).toBeUndefined();
  });
});
