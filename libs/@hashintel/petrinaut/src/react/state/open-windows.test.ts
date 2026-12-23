import { describe, expect, it } from "vitest";

import {
  closeWindow,
  findWindow,
  isWindowOpen,
  type OpenWindow,
  openWindow,
  raiseWindow,
  replaceWindow,
  windowKey,
} from "./open-windows";

import type { MetricViewSettings } from "./metric-view-settings";

const experiment = (experimentId: string): OpenWindow => ({
  kind: "experiment",
  experimentId,
});

const view: MetricViewSettings = {
  aggregateRuns: false,
  runAggregation: "mean",
  distributionView: "heatmap",
  aggregateTime: false,
  timeTrace: "value",
  timeAggregation: "mean",
};

const card = (
  experimentId: string,
  metricId: string,
  cardView: MetricViewSettings = view,
): OpenWindow => ({
  kind: "experiment-card",
  experimentId,
  metricId,
  view: cardView,
});

describe("windowKey", () => {
  it("tells one experiment from another", () => {
    expect(windowKey(experiment("a"))).not.toBe(windowKey(experiment("b")));
    expect(windowKey(experiment("a"))).toBe(windowKey(experiment("a")));
  });

  it("tells a card from its experiment, from another card and from another experiment's card", () => {
    const keys = [
      experiment("a"),
      card("a", "infected"),
      card("a", "recovered"),
      card("b", "infected"),
    ].map(windowKey);

    expect(new Set(keys).size).toBe(keys.length);
  });

  it("gives a card one key whatever view it opened with", () => {
    expect(
      windowKey(card("a", "infected", { ...view, aggregateRuns: true })),
    ).toBe(windowKey(card("a", "infected")));
  });
});

describe("openWindow", () => {
  it("puts a new window in front", () => {
    const windows = openWindow([experiment("a")], experiment("b"));

    expect(windows.map(windowKey)).toEqual(["experiment:a", "experiment:b"]);
  });

  it("brings a window that is already open to the front, as it opened", () => {
    const opened = experiment("a");
    const windows = openWindow([opened, experiment("b")], experiment("a"));

    expect(windows.map(windowKey)).toEqual(["experiment:b", "experiment:a"]);
    expect(windows.at(-1)).toBe(opened);
  });

  it("keeps the list when the window is already in front", () => {
    const windows = [experiment("a"), experiment("b")];

    expect(openWindow(windows, experiment("b"))).toBe(windows);
  });
});

describe("openWindow for a card", () => {
  it("opens a card beside its experiment's window", () => {
    const windows = openWindow([experiment("a")], card("a", "infected"));

    expect(windows.map(windowKey)).toEqual([
      "experiment:a",
      "experiment-card:a:infected",
    ]);
  });

  it("keeps the view a card opened with when it is opened again with another", () => {
    const opened = card("a", "infected");
    const windows = openWindow(
      [opened, experiment("a")],
      card("a", "infected", { ...view, aggregateRuns: true }),
    );

    expect(windows.at(-1)).toBe(opened);
  });
});

describe("raiseWindow", () => {
  it("moves the window to the front and keeps the order of the others", () => {
    const windows = [experiment("a"), experiment("b"), experiment("c")];

    expect(raiseWindow(windows, "experiment:a").map(windowKey)).toEqual([
      "experiment:b",
      "experiment:c",
      "experiment:a",
    ]);
  });

  it("keeps the list when the window is in front, or not open", () => {
    const windows = [experiment("a"), experiment("b")];

    expect(raiseWindow(windows, "experiment:b")).toBe(windows);
    expect(raiseWindow(windows, "experiment:gone")).toBe(windows);
  });
});

describe("closeWindow", () => {
  it("removes the window and keeps the order of the others", () => {
    const windows = [experiment("a"), experiment("b"), experiment("c")];

    expect(closeWindow(windows, "experiment:b").map(windowKey)).toEqual([
      "experiment:a",
      "experiment:c",
    ]);
  });

  it("keeps the list when the window is not open", () => {
    const windows = [experiment("a")];

    expect(closeWindow(windows, "experiment:gone")).toBe(windows);
  });
});

describe("replaceWindow", () => {
  it("puts the entry in place of the one of its key and keeps the stack", () => {
    const median = card("a", "infected", { ...view, runAggregation: "median" });
    const windows = replaceWindow(
      [card("a", "infected"), experiment("a")],
      median,
    );

    expect(windows.map(windowKey)).toEqual([
      "experiment-card:a:infected",
      "experiment:a",
    ]);
    expect(windows[0]).toBe(median);
  });

  it("keeps the list when no window of that key is open", () => {
    const windows = [experiment("a")];

    expect(replaceWindow(windows, card("a", "infected"))).toBe(windows);
  });
});

describe("isWindowOpen", () => {
  it("answers for the key of a window", () => {
    const windows = [experiment("a"), experiment("b")];

    expect(isWindowOpen(windows, "experiment:a")).toBe(true);
    expect(isWindowOpen(windows, "experiment:c")).toBe(false);
  });
});

describe("findWindow", () => {
  it("finds the open window of a kind that shows something", () => {
    const infected = card("a", "infected");
    const windows = [experiment("a"), infected, card("b", "infected")];

    expect(
      findWindow(
        windows,
        "experiment-card",
        (window) =>
          window.experimentId === "a" && window.metricId === "infected",
      ),
    ).toBe(infected);
    expect(
      findWindow(
        windows,
        "experiment",
        (window) => window.experimentId === "b",
      ),
    ).toBeUndefined();
  });
});

describe("a plugin's windows", () => {
  const reading = (experimentIds: readonly string[]): OpenWindow => ({
    kind: "plugin",
    openedBy: "test.reader",
    name: "reading",
    params: { experimentIds },
  });

  it("has one key for each different set of parameters", () => {
    expect(windowKey(reading(["a"]))).toBe(windowKey(reading(["a"])));
    expect(windowKey(reading(["a"]))).not.toBe(windowKey(reading(["b"])));
  });

  it("leaves the user's window the user's when a plugin opens the same one", () => {
    const windows = [experiment("a")];

    expect(
      openWindow(windows, {
        kind: "experiment",
        experimentId: "a",
        openedBy: "test.reader",
      }),
    ).toEqual(windows);
  });
});
