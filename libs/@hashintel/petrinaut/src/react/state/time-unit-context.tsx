import { createContext, use, useCallback, useMemo, useState } from "react";

import { SDCPNContext } from "./sdcpn-context";

import type { ReactNode } from "react";

/**
 * PROTOTYPE. The real-world unit a net's rates and durations are written in,
 * and which parameters measure a time or a rate. The simulation does not read
 * any of this: it labels inputs, tables and chart axes only. Kept per net in
 * localStorage so a reload keeps the choice; nothing is written to the model.
 */

export const TIME_UNITS = [
  "second",
  "minute",
  "hour",
  "day",
  "week",
  "month",
  "year",
] as const;

export type TimeUnit = (typeof TIME_UNITS)[number];

export const DEFAULT_TIME_UNIT: TimeUnit = "week";

/** What a parameter's number stands for, relative to the net's time unit. */
export const PARAMETER_MEASURES = ["none", "time", "rate"] as const;

export type ParameterMeasure = (typeof PARAMETER_MEASURES)[number];

export const isParameterMeasure = (value: unknown): value is ParameterMeasure =>
  typeof value === "string" &&
  (PARAMETER_MEASURES as readonly string[]).includes(value);

export const PARAMETER_MEASURE_LABELS: Record<ParameterMeasure, string> = {
  none: "Not time",
  time: "Time",
  rate: "Rate",
};

const PLURALS: Record<TimeUnit, string> = {
  second: "seconds",
  minute: "minutes",
  hour: "hours",
  day: "days",
  week: "weeks",
  month: "months",
  year: "years",
};

/** The short form used on chart axes and tooltips, where the word would not fit. */
const ABBREVIATIONS: Record<TimeUnit, string> = {
  second: "s",
  minute: "min",
  hour: "h",
  day: "d",
  week: "wk",
  month: "mo",
  year: "yr",
};

export type TimeUnitLabels = {
  /** "week" */
  singular: string;
  /** "weeks" */
  plural: string;
  /** "per week" */
  per: string;
  /** "wk" */
  short: string;
};

export const timeUnitLabels = (unit: TimeUnit): TimeUnitLabels => ({
  singular: unit,
  plural: PLURALS[unit],
  per: `per ${unit}`,
  short: ABBREVIATIONS[unit],
});

/** The suffix a parameter's value carries: "weeks", "per week", or none. */
export const parameterUnitSuffix = (
  measure: ParameterMeasure,
  unit: TimeUnit,
): string | null => {
  switch (measure) {
    case "time":
      return timeUnitLabels(unit).plural;
    case "rate":
      return timeUnitLabels(unit).per;
    case "none":
      return null;
  }
};

/** Seconds in one of each unit; a month and a year are their calendar averages. */
const UNIT_SECONDS: Record<TimeUnit, number> = {
  second: 1,
  minute: 60,
  hour: 3600,
  day: 86_400,
  week: 604_800,
  month: 2_629_800,
  year: 31_557_600,
};

/** A duration in one unit, read in another. */
export const convertTime = (value: number, from: TimeUnit, to: TimeUnit) =>
  (value * UNIT_SECONDS[from]) / UNIT_SECONDS[to];

/**
 * How much model time one second of playback shows at 1x: "1 second = 1
 * week". The playback speed multiplies it.
 */
export type PlaybackMapping = { amount: number; unit: TimeUnit };

/** Model time units per second of playback at 1x, for the playback engine. */
export const playbackTimeScale = (
  mapping: PlaybackMapping,
  modelUnit: TimeUnit,
): number => convertTime(mapping.amount, mapping.unit, modelUnit);

/** A value for a chart axis tick or tooltip: "12 wk". */
export const formatTimeWithUnit = (value: number | string, unit: TimeUnit) =>
  `${value} ${ABBREVIATIONS[unit]}`;

export type TimeUnitContextValue = {
  unit: TimeUnit;
  labels: TimeUnitLabels;
  setUnit: (unit: TimeUnit) => void;
  measureOf: (parameterId: string) => ParameterMeasure;
  setMeasure: (parameterId: string, measure: ParameterMeasure) => void;
  /** One second of playback at 1x; one model unit until the user sets it. */
  playbackMapping: PlaybackMapping;
  setPlaybackMapping: (mapping: PlaybackMapping) => void;
};

export const TimeUnitContext = createContext<TimeUnitContextValue>({
  unit: DEFAULT_TIME_UNIT,
  labels: timeUnitLabels(DEFAULT_TIME_UNIT),
  setUnit: () => {},
  measureOf: () => "none",
  setMeasure: () => {},
  playbackMapping: { amount: 1, unit: DEFAULT_TIME_UNIT },
  setPlaybackMapping: () => {},
});

export const useTimeUnit = () => use(TimeUnitContext);

/** The suffix for one parameter under the current unit, or null. */
export const useParameterUnitSuffix = (parameterId: string): string | null => {
  const { unit, measureOf } = use(TimeUnitContext);
  return parameterUnitSuffix(measureOf(parameterId), unit);
};

type Stored = {
  unit: TimeUnit;
  measures: Record<string, ParameterMeasure>;
  /** Null until set: one second of playback then shows one model unit. */
  playbackMapping: PlaybackMapping | null;
};

const STORAGE_KEY = "petrinaut:time-unit";

export const isTimeUnit = (value: unknown): value is TimeUnit =>
  typeof value === "string" &&
  (TIME_UNITS as readonly string[]).includes(value);

const isPlaybackMapping = (value: unknown): value is PlaybackMapping =>
  typeof value === "object" &&
  value !== null &&
  "amount" in value &&
  "unit" in value &&
  typeof value.amount === "number" &&
  value.amount > 0 &&
  isTimeUnit(value.unit);

const readStored = (netId: string): Stored => {
  const fallback: Stored = {
    unit: DEFAULT_TIME_UNIT,
    measures: {},
    playbackMapping: null,
  };
  if (typeof localStorage === "undefined") {
    return fallback;
  }
  try {
    const all = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<
      string,
      Partial<Stored> | undefined
    >;
    const entry = all[netId];
    return {
      unit: isTimeUnit(entry?.unit) ? entry.unit : DEFAULT_TIME_UNIT,
      measures: entry?.measures ?? {},
      playbackMapping: isPlaybackMapping(entry?.playbackMapping)
        ? entry.playbackMapping
        : null,
    };
  } catch {
    return fallback;
  }
};

const writeStored = (netId: string, stored: Stored) => {
  if (typeof localStorage === "undefined") {
    return;
  }
  try {
    const all = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<
      string,
      Stored
    >;
    all[netId] = stored;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: the choice lives for this session only.
  }
};

export const TimeUnitProvider = ({ children }: { children: ReactNode }) => {
  const { petriNetId } = use(SDCPNContext);
  const netId = petriNetId ?? "unsaved";
  const [stored, setStored] = useState<Stored>(() => readStored(netId));
  const [storedNetId, setStoredNetId] = useState(netId);
  if (storedNetId !== netId) {
    // Another net was loaded into the same editor: read its own choice.
    setStoredNetId(netId);
    setStored(readStored(netId));
  }

  const update = useCallback(
    (fn: (previous: Stored) => Stored) => {
      setStored((previous) => {
        const next = fn(previous);
        writeStored(netId, next);
        return next;
      });
    },
    [netId],
  );

  const value = useMemo<TimeUnitContextValue>(
    () => ({
      unit: stored.unit,
      labels: timeUnitLabels(stored.unit),
      setUnit: (unit) => update((previous) => ({ ...previous, unit })),
      measureOf: (parameterId) => stored.measures[parameterId] ?? "none",
      setMeasure: (parameterId, measure) =>
        update((previous) => ({
          ...previous,
          measures: { ...previous.measures, [parameterId]: measure },
        })),
      playbackMapping: stored.playbackMapping ?? {
        amount: 1,
        unit: stored.unit,
      },
      setPlaybackMapping: (playbackMapping) =>
        update((previous) => ({ ...previous, playbackMapping })),
    }),
    [stored, update],
  );

  return <TimeUnitContext value={value}>{children}</TimeUnitContext>;
};
