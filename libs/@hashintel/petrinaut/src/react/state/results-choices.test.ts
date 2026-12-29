import { describe, expect, it } from "vitest";

import { DEFAULT_METRIC_VIEW_SETTINGS } from "./metric-view-settings";
import {
  cardChoiceOf,
  chooseCard,
  chooseSurface,
  type ResultsChoices,
  surfaceChoiceOf,
} from "./results-choices";

const none: ResultsChoices = new Map();
const median = {
  ...DEFAULT_METRIC_VIEW_SETTINGS,
  aggregateRuns: true,
  runAggregation: "median" as const,
};

describe("cardChoiceOf", () => {
  it("answers the default for a card the user has not changed", () => {
    expect(cardChoiceOf(none, "sweep", "infected")).toEqual({
      view: DEFAULT_METRIC_VIEW_SETTINGS,
      large: false,
    });
  });

  it("answers the same object while nothing changes", () => {
    expect(cardChoiceOf(none, "sweep", "infected")).toBe(
      cardChoiceOf(none, "other", "recovered"),
    );
    const chosen = chooseCard(none, "sweep", "infected", { large: true });
    expect(cardChoiceOf(chosen, "sweep", "infected")).toBe(
      cardChoiceOf(
        chooseCard(chosen, "sweep", "recovered", { large: true }),
        "sweep",
        "infected",
      ),
    );
  });
});

describe("chooseCard", () => {
  it("changes one card of one experiment, and leaves its other choice", () => {
    const enlarged = chooseCard(none, "sweep", "infected", { large: true });
    const chosen = chooseCard(enlarged, "sweep", "infected", { view: median });

    expect(cardChoiceOf(chosen, "sweep", "infected")).toEqual({
      view: median,
      large: true,
    });
    expect(cardChoiceOf(chosen, "sweep", "recovered").large).toBe(false);
    expect(cardChoiceOf(chosen, "other", "infected").large).toBe(false);
    expect(cardChoiceOf(none, "sweep", "infected").large).toBe(false);
  });
});

describe("chooseSurface", () => {
  it("changes one part of one experiment's surface, and leaves its cards", () => {
    const chosen = chooseSurface(
      chooseSurface(
        chooseCard(none, "sweep", "infected", { large: true }),
        "sweep",
        { xAxisId: "rate" },
      ),
      "sweep",
      { metricId: "recovered" },
    );

    expect(surfaceChoiceOf(chosen, "sweep")).toEqual({
      xAxisId: "rate",
      metricId: "recovered",
    });
    expect(surfaceChoiceOf(chosen, "other")).toEqual({});
    expect(cardChoiceOf(chosen, "sweep", "infected").large).toBe(true);
  });
});
