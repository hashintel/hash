/**
 * How each value of the form is given: a number (the form's own
 * expression) or a distribution, the distribution set up by its family and
 * parameters or written as custom code. Keyed per value slot, held
 * above the form so a mode switch that remounts the form keeps them.
 *
 * PROTOTYPE: UI only. The created experiment and the simulation still use
 * the value's fixed expression.
 */
import { createContext, use, useState, type ReactNode } from "react";

import { defaultDistribution, familiesFor } from "./distribution";

import type { Distribution, ValueKind } from "./distribution";

export type ValueSourceMode = "number" | "distribution";

export type ValueSource =
  | { mode: "number" }
  | {
      mode: "distribution";
      distribution: Distribution;
      /** Custom code on: the code below replaces the family and parameters. */
      custom: boolean;
      /** The custom code; null until edited, read as the distribution's own code. */
      code: string | null;
    };

export const NUMBER_SOURCE: ValueSource = { mode: "number" };

export type ValueSourceStore = {
  get: (key: string) => ValueSource;
  set: (key: string, source: ValueSource) => void;
};

export const ValueSourcesContext = createContext<ValueSourceStore | null>(null);

const useStore = (): ValueSourceStore => {
  const [sources, setSources] = useState<ReadonlyMap<string, ValueSource>>(
    () => new Map(),
  );
  return {
    get: (key) => sources.get(key) ?? NUMBER_SOURCE,
    set: (key, source) =>
      setSources((previous) => new Map(previous).set(key, source)),
  };
};

/** Holds the value sources for everything beneath it. */
export const ValueSourcesProvider = ({ children }: { children: ReactNode }) => {
  const store = useStore();
  return <ValueSourcesContext value={store}>{children}</ValueSourcesContext>;
};

/**
 * Provides a store unless one is already above: a form used on its own
 * still remembers its value sources, one inside a host shares the host's.
 */
export const ValueSourcesBoundary = ({ children }: { children: ReactNode }) => {
  const outer = use(ValueSourcesContext);
  const local = useStore();
  return (
    <ValueSourcesContext value={outer ?? local}>{children}</ValueSourcesContext>
  );
};

/** The key of a value slot in the store. */
export const valueSourceKey = {
  variable: (name: string) => `variable:${name}`,
  parameter: (parameterId: string) => `parameter:${parameterId}`,
  count: (placeId: string) => `count:${placeId}`,
};

const defaultAround = (
  distribution: Distribution,
  centre: number,
): Distribution => {
  if (distribution.family === "normal") {
    const sd = Math.abs(centre) > 0 ? Math.abs(centre) * 0.25 : 0.25;
    return {
      family: "normal",
      parameters: [centre, sd],
      min: Number((centre - 4 * sd).toPrecision(4)),
      max: Number((centre + 4 * sd).toPrecision(4)),
    };
  }
  const mean = Math.max(centre, 0);
  return {
    family: "poisson",
    parameters: [mean],
    min: 0,
    max: Math.ceil(mean + 4 * Math.sqrt(mean) + 2),
  };
};

/** A fresh source of the given mode, seeded from the value's current text. */
export const sourceForMode = (
  mode: ValueSourceMode,
  kind: ValueKind,
  currentText: string,
): ValueSource => {
  switch (mode) {
    case "number":
      return NUMBER_SOURCE;
    case "distribution": {
      const [family] = familiesFor(kind);
      const distribution = defaultDistribution(family ?? "normal");
      const current = Number(currentText);
      // Centre the first parameter on the current value when it is a number.
      if (currentText.trim() !== "" && Number.isFinite(current)) {
        if (
          distribution.family === "normal" ||
          distribution.family === "poisson"
        ) {
          return {
            mode,
            distribution: defaultAround(distribution, current),
            custom: false,
            code: null,
          };
        }
      }
      return { mode, distribution, custom: false, code: null };
    }
  }
};

/** The store above, for a row that reads and writes its value's source. */
export const useValueSource = (
  key: string,
): [ValueSource, (source: ValueSource) => void] => {
  const store = use(ValueSourcesContext);
  if (store === null) {
    return [NUMBER_SOURCE, () => {}];
  }
  return [store.get(key), (source) => store.set(key, source)];
};

/**
 * The store for a table that reads several slots. Without a store above,
 * every value reads as a number and nothing is kept.
 */
export const useValueSourceAccess = (): ValueSourceStore =>
  use(ValueSourcesContext) ?? {
    get: () => NUMBER_SOURCE,
    set: () => {},
  };
