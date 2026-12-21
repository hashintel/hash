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

import { createReadableStore } from "@hashintel/petrinaut-core";

import { approvalOptionsFor } from "../../tools/approval-policy";
import { AiAssistantContentsUnderRuntime as AiAssistantContents } from "../testing/contents-under-runtime";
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

// The thread draws inside the plugin's assistant panel; a stand-in draws it here.
vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("../testing/test-assistant-panel")).assistantPanelMocks,
}));

afterEach(cleanup);

// The card reads experiment records through the chat's plugin `api`.
const records = createReadableStore<readonly ExperimentRecord[]>([]);
const api = createTestEditorApi(undefined, { records });
const WithApi = ({ children }: { children: ReactNode }) => (
  <TestEditorApi api={api}>{children}</TestEditorApi>
);
const render = (ui: ReactNode) => {
  records.set([]);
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
  args: completeArgs(request),
};
const result: PetrinautExperimentResult = {
  status: "complete",
  experimentId: "experiment",
  name: "Population",
  runsCompleted: 8,
  metrics: [{ id: "count", label: "Count", value: 12 }],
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
    metricSpecs: [],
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
  fireEvent.click(screen.getByRole("button", { name: /View experiment/u }));
  expect(reveal).toHaveBeenCalledExactlyOnceWith({
    kind: "simulateView",
    mode: "experiments",
    itemId: "experiment",
  });
  act(() => records.set([]));
  view.rerender(card);
  expect(screen.queryByRole("button", { name: /View experiment/u })).toBeNull();
  expect(screen.getByText("12")).toBeTruthy();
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
      <AiAssistantContents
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
      <AiAssistantContents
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
      <AiAssistantContents
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        browserCalls={{
          isBrowserTool: (toolName) => toolName === "removePlace",
          waiting: new Set(),
          deliveredHere: () => true,
          approvals: {
            pending: new Set(["removal"]),
            optionsFor: approvalOptionsFor,
            approvalState: () => "awaiting",
            refusedByPerson: () => false,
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
      <AiAssistantContents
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
      <AiAssistantContents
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
});
