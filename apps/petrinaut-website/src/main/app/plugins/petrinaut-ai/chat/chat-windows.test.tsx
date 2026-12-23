/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import {
  createEmptyTestInstance,
  createTestPluginApi,
  type ExperimentRecord,
} from "../testing/create-test-plugin-api";
import { chatWindows } from "./chat-windows";

afterEach(cleanup);

/** The parts of a record the summary reads. */
const record = {
  id: "experiment",
  runCount: 4,
  progress: { completedRuns: 3 },
  metricSpecs: [
    { id: "infected", label: "Infected" },
    { id: "recovered", label: "Recovered" },
  ],
  metricFrames: [
    {
      metricId: "infected",
      outputType: "distribution",
      bins: [
        [10, 1],
        [20, 3],
      ],
    },
    // Every run ended before this frame.
    { metricId: "infected", outputType: "distribution", bins: [] },
  ],
} as unknown as ExperimentRecord;

it("says how far the run is, and leads to its charts and to Simulate", () => {
  const reveal = vi.fn();
  const openWindow = vi.fn(() => ({ applied: true }) as never);
  const api = createTestPluginApi(createEmptyTestInstance(), {
    records: [record],
    reveal,
    openWindow,
  });
  render(chatWindows(api)["run-summary"].render({ experimentId: record.id }));

  expect(screen.getByText("3 of 4 runs finished")).toBeTruthy();
  expect(screen.getByText("17.5")).toBeTruthy();
  // No frame has come for the other metric.
  expect(screen.getByText("–")).toBeTruthy();

  fireEvent.click(
    screen.getByRole("button", { name: "Open the chart of Infected" }),
  );
  expect(openWindow).toHaveBeenCalledExactlyOnceWith(
    "petrinaut.experiment-card",
    { experimentId: "experiment", metricId: "infected" },
  );

  fireEvent.click(screen.getByRole("button", { name: /Show in Simulate/u }));
  expect(reveal).toHaveBeenCalledExactlyOnceWith({
    kind: "simulateView",
    mode: "experiments",
    itemId: "experiment",
  });
});

it("gives the mean over the runs of a metric that charts their maximum", () => {
  const scalar = (count: number, sum: number, frameValue: number | null) => ({
    metricId: "infected",
    outputType: "scalar",
    frameValue,
    runAggregate: { count, sum },
  });
  const peak = {
    ...record,
    metricSpecs: [{ id: "infected", label: "Infected" }],
    metricFrames: [scalar(4, 50, 20), scalar(0, 0, null)],
  } as unknown as ExperimentRecord;
  const api = createTestPluginApi(createEmptyTestInstance(), {
    records: [peak],
  });
  render(chatWindows(api)["run-summary"].render({ experimentId: peak.id }));

  expect(screen.getByText("12.5")).toBeTruthy();
});

it("takes the middle of a bin that covers a range of values", () => {
  const binned = {
    ...record,
    metricSpecs: [{ id: "infected", label: "Infected" }],
    metricFrames: [
      {
        metricId: "infected",
        outputType: "distribution",
        bins: [
          [0, 1],
          [10, 1],
        ],
        binExtent: { below: 0, above: 10 },
      },
    ],
  } as unknown as ExperimentRecord;
  const api = createTestPluginApi(createEmptyTestInstance(), {
    records: [binned],
  });
  render(chatWindows(api)["run-summary"].render({ experimentId: binned.id }));

  expect(screen.getByText("10")).toBeTruthy();
});

it("counts the runs of a sweep's selected combination, with those of the batch that runs", () => {
  const sweep = {
    ...record,
    sweep: { runsCompleted: 1, runsSampled: 4 },
  } as ExperimentRecord;
  const api = createTestPluginApi(createEmptyTestInstance(), {
    records: [sweep],
  });
  render(chatWindows(api)["run-summary"].render({ experimentId: sweep.id }));

  expect(screen.getByText("4 of 4 runs finished")).toBeTruthy();
});
