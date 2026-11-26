import type { SDCPN, TimeUnit } from "../types/sdcpn";

/** Every unit a document can name, in the order a picker lists them. */
export const timeUnits = [
  "second",
  "minute",
  "hour",
  "day",
  "week",
  "month",
  "year",
] as const satisfies readonly TimeUnit[];

/** The unit of a document that names none. */
export const defaultTimeUnit: TimeUnit = "second";

const secondsPerDay = 86_400;
const daysPerYear = 365.25;

/**
 * How many seconds one of each unit lasts. The calendar's months and years
 * vary in length, so these two are means: a year of 365.25 days and a month
 * of a twelfth of it.
 */
export const secondsPerTimeUnit: Readonly<Record<TimeUnit, number>> = {
  second: 1,
  minute: 60,
  hour: 3_600,
  day: secondsPerDay,
  week: 7 * secondsPerDay,
  month: (daysPerYear / 12) * secondsPerDay,
  year: daysPerYear * secondsPerDay,
};

export type TimeUnitName = {
  /** "day", as in "1 day". */
  singular: string;
  /** "days", as in "12 days". */
  plural: string;
  /** "Days", as a picker lists it or a label starts with it. */
  title: string;
  /** "d", as a readout or an axis writes it after a number. */
  symbol: string;
};

export const timeUnitNames: Readonly<Record<TimeUnit, TimeUnitName>> = {
  second: {
    singular: "second",
    plural: "seconds",
    title: "Seconds",
    symbol: "s",
  },
  minute: {
    singular: "minute",
    plural: "minutes",
    title: "Minutes",
    symbol: "min",
  },
  hour: { singular: "hour", plural: "hours", title: "Hours", symbol: "h" },
  day: { singular: "day", plural: "days", title: "Days", symbol: "d" },
  week: { singular: "week", plural: "weeks", title: "Weeks", symbol: "wk" },
  month: { singular: "month", plural: "months", title: "Months", symbol: "mo" },
  year: { singular: "year", plural: "years", title: "Years", symbol: "yr" },
};

/** What one unit of model time stands for in `sdcpn`. */
export const timeUnitOf = (sdcpn: Pick<SDCPN, "timeUnit">): TimeUnit =>
  sdcpn.timeUnit ?? defaultTimeUnit;

/** The model time that `milliseconds` of wall-clock time cover. */
export const modelTimeOfMilliseconds = (
  milliseconds: number,
  timeUnit: TimeUnit,
): number => milliseconds / (secondsPerTimeUnit[timeUnit] * 1_000);

/** A model time with its unit's symbol after it: "12.500 d". */
export const withTimeUnitSymbol = (text: string, timeUnit: TimeUnit): string =>
  `${text} ${timeUnitNames[timeUnit].symbol}`;
