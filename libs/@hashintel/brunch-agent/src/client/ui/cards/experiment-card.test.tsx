/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render as renderWithoutApi,
  screen,
  within,
} from "@testing-library/react";
import { parsePartialJsonObject } from "assistant-stream/utils";
import { type ReactNode } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { hashProcessEditorId } from "@hashintel/brunch-agent";
import { createReadableStore } from "@hashintel/petrinaut-core";

import { approvalOptionsFor } from "../../tools/approval-policy";
import { PanelContentsUnderRuntime as PanelContents } from "../testing/contents-under-runtime";
import {
  createTestEditorApi,
  TestEditorApi,
} from "../testing/create-test-editor-api";
import { TestAssistantPanel } from "../testing/test-assistant-panel";
import { ExperimentCard } from "./experiment-card";

import type { PetrinautAiMessage } from "../../hosts/petrinaut/chat-message";
import type { ExperimentToolCall } from "./experiment-card";
import type {
  PetrinautExperimentRequest,
  PetrinautExperimentResult,
} from "@hashintel/petrinaut-core";
import type { ExperimentRecord } from "@hashintel/petrinaut/react";
import type { PluginOpenWindow } from "@hashintel/petrinaut/ui/plugin";

// The thread draws inside the plugin's assistant panel; a stand-in draws it here.
vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("../testing/test-assistant-panel")).assistantPanelMocks,
}));

afterEach(cleanup);

// The card reads experiment records through the chat's plugin `api`.
const records = createReadableStore<readonly ExperimentRecord[]>([]);
const openWindows = createReadableStore<readonly PluginOpenWindow[]>([]);
const notify = vi.fn(() => "");
const api = createTestEditorApi(undefined, { records, openWindows, notify });
const WithApi = ({ children }: { children: ReactNode }) => (
  <TestEditorApi api={api}>{children}</TestEditorApi>
);
const render = (ui: ReactNode) => {
  records.set([]);
  openWindows.set([]);
  notify.mockClear();
  return renderWithoutApi(ui, { wrapper: WithApi });
};

const request: PetrinautExperimentRequest = {
  name: "Population",
  scenarioId: "scenario",
  scenarioParameterValues: {},
  runCount: 8,
  seed: 1,
  dt: 1,
  maxTime: 10,
  metricIds: ["count"],
  execution: { mode: "simulate" },
};
/** A call's input as the thread hands it on once it is available: marked complete. */
const completeArgs = (input: object) =>
  parsePartialJsonObject(JSON.stringify(input)) ?? {};
const part: ExperimentToolCall = {
  toolCallId: "tool",
  toolName: "createExperiment",
  args: completeArgs(request),
};
const result: PetrinautExperimentResult = {
  status: "complete",
  experimentId: "experiment",
  name: "Population",
  runsCompleted: 8,
  metrics: [{ id: "count", label: "Count", value: 12 }],
};

const record: ExperimentRecord = {
  id: "experiment",
  name: "Population",
  createdAt: 0,
  scenarioId: "scenario",
  scenarioName: "Scenario",
  runCount: 8,
  seed: 1,
  dt: 1,
  clock: "time",
  maxTime: 10,
  status: "complete",
  error: null,
  metricSpecs: [
    { kind: "expression", id: "count", label: "Count", code: "return 1;" },
    { kind: "expression", id: "wait", label: "Wait", code: "return 2;" },
  ],
  computeBackend: "cpu",
  computeBackendFallbackReason: null,
  simulatorLabel: "JS fixed step",
  startedAt: 0,
  finishedAt: 1,
  progress: null,
  metricFrames: [],
  latestMetricFramesById: {},
  parameterAxes: [],
  sweep: null,
  sweepBatches: [],
  scenarioParameterValues: {},
  constraints: [],
  constraintPolicy: null,
  scenario: null,
};

it("reports actual run progress and removes active indicators when finished", () => {
  const progress = {
    experimentId: "experiment",
    name: "Population",
    phase: "running" as const,
    runsCompleted: 3,
    runsTarget: 8,
  };
  const view = render(
    <ExperimentCard part={part} state={{ active: true, progress }} />,
  );
  const card = screen.getByRole("region", { name: "Experiment: Population" });
  expect(card.getAttribute("data-tone")).toBe("simulation");
  expect(card.getAttribute("aria-busy")).toBe("true");
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "3",
  );
  expect(screen.getByRole("progressbar").getAttribute("aria-valuemax")).toBe(
    "8",
  );
  view.rerender(
    <ExperimentCard
      part={part}
      state={{ active: true, progress: { ...progress, runsCompleted: 5 } }}
    />,
  );
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "5",
  );
  view.rerender(<ExperimentCard part={{ ...part, result }} />);
  expect(card.getAttribute("aria-busy")).toBe("false");
  expect(card.getAttribute("data-pending")).toBe("false");
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("Finished");
});

it("keeps optimization identity while validating and after cancellation", () => {
  const optimizationPart: ExperimentToolCall = {
    ...part,
    args: completeArgs({
      ...request,
      scenarioParameterValues: { rate: { mode: "range", min: 0, max: 1 } },
      execution: {
        mode: "optimize",
        objectiveMetricId: "count",
        direction: "maximize",
        steps: 3,
        runsPerStep: 4,
      },
    }),
  };
  const view = render(
    <ExperimentCard part={optimizationPart} state={{ active: true }} />,
  );
  const card = screen.getByRole("region", { name: "Experiment: Population" });
  expect(card.getAttribute("data-tone")).toBe("optimization");
  expect(screen.getByRole("status").textContent).toBe("Validating");
  view.rerender(
    <ExperimentCard
      part={optimizationPart}
      state={{
        active: false,
        result: { ...result, status: "cancelled", metrics: [] },
      }}
    />,
  );
  expect(card.getAttribute("data-tone")).toBe("optimization");
  expect(card.getAttribute("data-pending")).toBe("false");
  expect(screen.getByRole("status").textContent).toBe("Cancelled");
});

it("shows a failed tool without a pending validation label or progress", () => {
  render(
    <ExperimentCard
      part={{
        ...part,
        isError: true,
        result: "The metric did not compile",
      }}
    />,
  );
  expect(screen.getByRole("status").textContent).toBe("Failed");
  expect(screen.queryByText("Checking the model")).toBeNull();
  expect(screen.queryByRole("progressbar")).toBeNull();
});

it("only offers cancellation while this panel owns a running request", () => {
  const onCancel = vi.fn();
  const view = render(<ExperimentCard part={part} onCancel={onCancel} />);
  const card = screen.getByRole("region", { name: "Experiment: Population" });
  expect(card.getAttribute("aria-busy")).toBe("false");
  expect(screen.getByRole("status").textContent).toBe("Not running");
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  expect(
    screen.getByText(/Ask the assistant to run a new experiment/),
  ).not.toBeNull();

  view.rerender(
    <ExperimentCard part={part} state={{ active: true }} onCancel={onCancel} />,
  );
  expect(screen.getByRole("status").textContent).toBe("Validating");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalledWith(part.toolCallId);

  view.rerender(
    <ExperimentCard
      part={part}
      state={{ active: false }}
      onCancel={onCancel}
    />,
  );
  expect(card.getAttribute("aria-busy")).toBe("false");
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
});

it("opens only the matching record on explicit request, preferring the tool result to stale progress", () => {
  const reveal = vi.fn();
  const card = (
    <ExperimentCard
      part={{ ...part, result }}
      state={{
        active: true,
        result: { ...result, experimentId: "stale", status: "error" },
      }}
      onSelectToolTarget={reveal}
    />
  );
  const view = render(card);
  act(() => records.set([record]));
  expect(screen.getByRole("status").textContent).toBe("Finished");
  expect(reveal).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Show in Simulate/u }));
  expect(reveal).toHaveBeenCalledExactlyOnceWith({
    kind: "simulateView",
    mode: "experiments",
    itemId: "experiment",
  });
  act(() => records.set([]));
  view.rerender(card);
  expect(
    screen.queryByRole("button", { name: /Show in Simulate/u }),
  ).toBeNull();
  expect(screen.getByText("12")).toBeTruthy();
});

const metricButton = (metric: string, name: string) =>
  within(screen.getByRole("group", { name: metric })).getByRole("button", {
    name,
  });

const metricWindow = (
  metricId: string,
  mine: boolean,
  distributionView: "heatmap" | "bands",
): PluginOpenWindow => ({
  key: `experiment-card:experiment:${metricId}`,
  kind: "petrinaut.experiment-card",
  params: { experimentId: "experiment", metricId, view: { distributionView } },
  mine,
});

it("opens the experiment's window, and each metric's as a heatmap or bands, while its record is there", () => {
  render(<ExperimentCard part={{ ...part, result }} />);
  act(() => records.set([record]));

  fireEvent.click(screen.getByRole("button", { name: "Open window" }));
  fireEvent.click(metricButton("Count", "Heatmap"));
  fireEvent.click(metricButton("Wait", "Bands"));
  expect(openWindows.get()).toMatchObject([
    { kind: "petrinaut.experiment", params: { experimentId: "experiment" } },
    {
      kind: "petrinaut.experiment-card",
      params: { metricId: "count", view: { distributionView: "heatmap" } },
    },
    {
      kind: "petrinaut.experiment-card",
      params: { metricId: "wait", view: { distributionView: "bands" } },
    },
  ]);

  fireEvent.click(metricButton("Count", "Bands"));
  expect(openWindows.get()).toHaveLength(3);
  expect(openWindows.get().at(-1)).toMatchObject({
    params: { metricId: "count", view: { distributionView: "bands" } },
  });
  expect(notify).not.toHaveBeenCalled();
});

it.each([
  ["Heatmap", "heatmap"],
  ["Bands", "bands"],
])("shows %s in a window whose chart is aggregated", (name, view) => {
  render(<ExperimentCard part={{ ...part, result }} />);
  act(() => {
    records.set([record]);
    openWindows.set([
      {
        key: "experiment-card:experiment:count",
        kind: "petrinaut.experiment-card",
        params: {
          experimentId: "experiment",
          metricId: "count",
          view: {
            distributionView: view === "bands" ? "heatmap" : "bands",
            aggregateRuns: true,
            aggregateTime: true,
            runAggregation: "max",
          },
        },
        mine: true,
      },
    ]);
  });
  fireEvent.click(metricButton("Count", name));
  expect(openWindows.get()).toMatchObject([
    {
      params: {
        view: {
          distributionView: view,
          aggregateRuns: false,
          aggregateTime: false,
          runAggregation: "max",
        },
      },
    },
  ]);
});

it("offers the experiment's actions and Cancel before each metric's", () => {
  render(
    <ExperimentCard
      part={part}
      state={{
        active: true,
        progress: {
          experimentId: "experiment",
          name: "Population",
          phase: "running",
          runsCompleted: 3,
          runsTarget: 8,
        },
      }}
      onCancel={vi.fn()}
      onSelectToolTarget={vi.fn()}
    />,
  );
  act(() => records.set([record]));
  expect(
    screen.getAllByRole("button").map((button) => button.textContent),
  ).toEqual([
    "Open window",
    expect.stringContaining("Show in Simulate"),
    "Cancel",
    "Heatmap",
    "Bands",
    "Heatmap",
    "Bands",
  ]);
});

it("raises a metric window the user opened, leaves its view and says so", () => {
  const update = vi.spyOn(api.windows, "update");
  render(<ExperimentCard part={{ ...part, result }} />);
  const theirs = metricWindow("count", false, "heatmap");
  const other = metricWindow("wait", false, "heatmap");
  act(() => {
    records.set([record]);
    openWindows.set([theirs, other]);
  });
  fireEvent.click(metricButton("Count", "Bands"));
  expect(openWindows.get()).toEqual([other, theirs]);
  expect(update).not.toHaveBeenCalled();
  update.mockRestore();
  expect(notify).toHaveBeenCalledExactlyOnceWith({
    message: "Brunch can only raise this window. Change the chart there.",
    tone: "warning",
  });
});

it("closes Brunch's own window of the experiment, and no other, before showing it in Simulate", () => {
  const experimentWindow = (
    experimentId: string,
    mine: boolean,
  ): PluginOpenWindow => ({
    key: `experiment:${experimentId}`,
    kind: "petrinaut.experiment",
    params: { experimentId },
    mine,
  });
  const openAtReveal: (readonly PluginOpenWindow[])[] = [];
  render(
    <ExperimentCard
      part={{ ...part, result }}
      onSelectToolTarget={() => openAtReveal.push(openWindows.get())}
    />,
  );
  const others = [
    metricWindow("count", true, "heatmap"),
    metricWindow("wait", false, "bands"),
    experimentWindow("another", true),
  ];
  const theirs = experimentWindow("experiment", false);
  act(() => {
    records.set([record]);
    openWindows.set([...others, experimentWindow("experiment", true)]);
  });
  const show = screen.getByRole("button", { name: /Show in Simulate/u });
  fireEvent.click(show);
  act(() => openWindows.set([...others, theirs]));
  fireEvent.click(show);
  expect(openAtReveal).toEqual([others, [...others, theirs]]);
  expect(openWindows.get()).toEqual([...others, theirs]);
});

it("tells the user when too many windows are open", () => {
  render(<ExperimentCard part={{ ...part, result }} />);
  const six = Array.from({ length: 6 }, (_, index) =>
    metricWindow(`metric-${index}`, true, "heatmap"),
  );
  act(() => {
    records.set([record]);
    openWindows.set(six);
  });
  fireEvent.click(screen.getByRole("button", { name: "Open window" }));
  expect(openWindows.get()).toEqual(six);
  expect(notify).toHaveBeenCalledExactlyOnceWith({
    message:
      "Brunch has too many windows open. Close one of them, then try again.",
    tone: "warning",
  });
});

it.each([
  ["completed", result, ["Open window", "Heatmap", "Bands"]],
  [
    "cancelled",
    { ...result, status: "cancelled", metrics: [] },
    ["Open window"],
  ],
  [
    "failed",
    { ...result, status: "error", metrics: [], message: "Worker failed" },
    ["Open window"],
  ],
] satisfies [string, PetrinautExperimentResult, string[]][])(
  "keeps a %s run's results and disables its window actions once the experiment is gone",
  (_, settled, names) => {
    const open = vi.spyOn(api.windows, "open");
    render(<ExperimentCard part={{ ...part, result: settled }} />);
    expect(screen.queryAllByText("12")).toHaveLength(settled.metrics.length);
    expect(
      screen.getByText("This run is no longer available in the editor."),
    ).toBeTruthy();
    const buttons = screen.getAllByRole("button");
    expect(buttons.map(({ textContent }) => textContent)).toEqual(names);
    for (const button of buttons) {
      expect(button).toHaveProperty("disabled", true);
      fireEvent.click(button);
    }
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  },
);

describe("a call to HASH's experiment tool", () => {
  const optimization = {
    editor_id: hashProcessEditorId,
    ...request,
    scenarioParameterValues: { rate: { mode: "range", min: 0, max: 1 } },
    execution: {
      mode: "optimize",
      objectiveMetricId: "count",
      direction: "maximize",
      steps: 3,
      runsPerStep: 4,
    },
  };
  const hashPart = {
    toolCallId: "tool",
    toolName: "petrinaut_create_experiment",
  };

  it("names the experiment and its kind before the first progress", () => {
    render(
      <ExperimentCard
        part={{ ...hashPart, args: completeArgs(optimization) }}
        state={{ active: true }}
      />,
    );
    const card = screen.getByRole("region", { name: "Experiment: Population" });
    expect(card.getAttribute("data-tone")).toBe("optimization");
    expect(within(card).getByText("Optimization")).toBeTruthy();
  });

  it.each([
    ["invalid", completeArgs({ ...optimization, metricIds: [] })],
    [
      "incomplete",
      parsePartialJsonObject(JSON.stringify(optimization).slice(0, -1)) ?? {},
    ],
  ])("draws no request from %s input", (_, args) => {
    render(<ExperimentCard part={{ ...hashPart, args }} />);
    expect(
      screen.getByRole("region", { name: "Experiment: Experiment" }),
    ).toBeTruthy();
  });

  it("shows no result from an output that isn't one", () => {
    render(
      <ExperimentCard
        part={{
          ...hashPart,
          args: completeArgs(optimization),
          result: { status: "complete" },
        }}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("Not running");
  });
});

describe("a call whose input is not a complete request", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        public disconnect() {}
        public observe() {}
        public unobserve() {}
      },
    );
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  const renderThread = (ui: ReactNode) =>
    renderWithoutApi(ui, {
      wrapper: ({ children }) => (
        <TestEditorApi api={createTestEditorApi()}>
          <TestAssistantPanel>{children}</TestAssistantPanel>
        </TestEditorApi>
      ),
    });
  const noop = () => {};
  // The model's input cut off before its last field, `execution`.
  const { execution: _execution, ...partialInput } = request;
  const partialCall: PetrinautAiMessage["parts"][number] = {
    type: "tool-createExperiment",
    toolCallId: "partial",
    state: "input-streaming",
    input: partialInput,
  };
  const expectNoExecution = (card: HTMLElement) => {
    expect(card.getAttribute("aria-busy")).toBe("false");
    expect(card.getAttribute("data-tone")).toBe("simulation");
    expect(within(card).queryByRole("progressbar")).toBeNull();
    expect(within(card).queryByRole("button")).toBeNull();
  };

  it("draws no request for input cut off when the reply stopped", async () => {
    renderThread(
      <PanelContents
        onStop={noop}
        onSubmit={noop}
        status="ready"
        stopped
        messages={[{ id: "stopped", role: "assistant", parts: [partialCall] }]}
      />,
    );
    const card = await screen.findByRole("region", {
      name: "Experiment: Experiment",
    });
    expectNoExecution(card);
    expect(within(card).getByRole("status").textContent).toBe("Not running");
  });

  it("draws no request for input still streaming when the reply stopped, even once it reads as a complete request", async () => {
    renderThread(
      <PanelContents
        onStop={noop}
        onSubmit={noop}
        status="ready"
        stopped
        messages={[
          {
            id: "stopped",
            role: "assistant",
            parts: [{ ...partialCall, input: request }],
          },
        ]}
      />,
    );
    const card = await screen.findByRole("region", {
      name: "Experiment: Experiment",
    });
    expectNoExecution(card);
    expect(within(card).getByRole("status").textContent).toBe("Not running");
  });

  it("draws no request for input held while another call's approval waits", async () => {
    renderThread(
      <PanelContents
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        calls={{
          removal: {
            status: "awaiting-consent",
            approval: { options: approvalOptionsFor("removePlace") },
          },
        }}
        messages={[
          {
            id: "held",
            role: "assistant",
            parts: [
              {
                type: "dynamic-tool",
                toolName: "removePlace",
                toolCallId: "removal",
                state: "input-available",
                input: { placeId: "queue" },
              },
              partialCall,
            ],
          },
        ]}
      />,
    );
    const card = await screen.findByRole("region", {
      name: "Experiment: Experiment",
    });
    expectNoExecution(card);
    expect(within(card).getByRole("status").textContent).toBe("Not running");
  });

  it.each([
    ["no input", undefined],
    // The message's type holds a failed call to its tool's input; the model's
    // input can still be one the tool rejected.
    ["input that is not a request", partialInput as PetrinautExperimentRequest],
  ])("shows the tool error for a rejected call with %s", async (_, input) => {
    renderThread(
      <PanelContents
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "rejected",
            role: "assistant",
            parts: [
              {
                type: "tool-createExperiment",
                toolCallId: "rejected",
                state: "output-error",
                input,
                errorText: "Invalid input for createExperiment",
              },
            ],
          },
        ]}
      />,
    );
    const card = await screen.findByRole("region", {
      name: "Experiment: Experiment",
    });
    expectNoExecution(card);
    expect(within(card).getByRole("status").textContent).toBe("Failed");
    expect(
      within(card).getByText("Invalid input for createExperiment"),
    ).not.toBeNull();
  });

  it("draws a complete request", async () => {
    renderThread(
      <PanelContents
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "complete",
            role: "assistant",
            parts: [
              {
                type: "tool-createExperiment",
                toolCallId: "complete",
                state: "input-available",
                input: request,
              },
            ],
          },
        ]}
      />,
    );
    const card = await screen.findByRole("region", {
      name: "Experiment: Population",
    });
    expect(within(card).getByRole("status").textContent).toBe("Not running");
  });

  it("draws HASH's experiment tool as the card, from its settled output", async () => {
    renderThread(
      <PanelContents
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "hash",
            role: "assistant",
            parts: [
              {
                type: "dynamic-tool",
                toolName: "petrinaut_create_experiment",
                toolCallId: "hash",
                state: "output-available",
                input: { editor_id: hashProcessEditorId, ...request },
                output: { ...result, summary: "**Population**, 8 runs." },
              },
            ],
          },
        ]}
      />,
    );
    const card = await screen.findByRole("region", {
      name: "Experiment: Population",
    });
    expect(within(card).getByRole("status").textContent).toBe("Finished");
    expect(within(card).getByText("12")).toBeTruthy();
  });
});
