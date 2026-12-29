/** @vitest-environment jsdom */
/**
 * HASH's experiment tool from the browser call to its card, against a real
 * mounted editor: the run, its windows and its place in Simulate are the
 * editor's own.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { parsePartialJsonObject } from "assistant-stream/utils";
import { useSyncExternalStore } from "react";
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from "vitest";

import { hashProcessEditorId } from "@hashintel/brunch-agent";
import { createJsonDocHandle, type SDCPN } from "@hashintel/petrinaut-core";
import { sirModel } from "@hashintel/petrinaut-core/examples";
import { createInProcessMonteCarloWorker } from "@hashintel/petrinaut-core/workers/monte-carlo";
import { Petrinaut } from "@hashintel/petrinaut/ui";

import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../../../testing/petrinaut-jsdom";
import { hashPetrinautHostTools } from "../../hosts/hash/hash-petrinaut-host-tools";
import {
  createCanonicalPetrinautHostTools,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
} from "../../hosts/petrinaut/brunch-petrinaut-tools";
import {
  brunchEditorPlugin,
  type BrunchEditorApi,
} from "../../hosts/petrinaut/editor-api";
import { ExperimentCard } from "../cards/experiment-card";
import { EditorApiContext } from "../editor-api";
import {
  createEditorBrowserCalls,
  type EditorBrowserCalls,
} from "./editor-browser-calls";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../../../testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  await preloadLanguageServer();
}, 30_000);

afterEach(cleanup);

const toolName = "petrinaut_create_experiment";
const toolCallId = "run-call";

const Card = ({
  api,
  experiments,
  input,
}: {
  api: BrunchEditorApi;
  experiments: EditorBrowserCalls["experiments"];
  input: object;
}) => {
  const states = useSyncExternalStore(
    experiments.subscribe,
    experiments.getSnapshot,
  );
  return (
    <EditorApiContext value={api}>
      <ExperimentCard
        part={{
          toolCallId,
          toolName,
          args: parsePartialJsonObject(JSON.stringify(input)) ?? {},
        }}
        state={states[toolCallId]}
        onSelectToolTarget={(target) => api.editor.reveal(target)}
      />
    </EditorApiContext>
  );
};

/** Mounts the editor over `net` and starts HASH's experiment call on it, with its card drawn beside. */
const startExperiment = async (net: SDCPN, metricIds: readonly string[]) => {
  let mounted: BrunchEditorApi | undefined;
  const plugin = brunchEditorPlugin((pluginApi) => {
    mounted = pluginApi;
    return { provides: pluginApi, assistant: { content: null } };
  });
  const handle = createJsonDocHandle({ initial: structuredClone(net) });
  render(
    <Petrinaut
      handle={handle}
      plugins={[plugin]}
      monteCarloWorkerFactory={createInProcessMonteCarloWorker}
    />,
  );
  const api = await waitFor(() => {
    if (!mounted || mounted.document.net.get().places.length === 0)
      throw new Error("The editor has not mounted the net yet.");
    return mounted;
  });
  const input = createCanonicalPetrinautHostTools({
    handle,
    readTitle: () => api.document.title.get(),
    replayReadiness: {
      status: "ready",
      replay: EMPTY_CANONICAL_PETRINAUT_REPLAY,
    },
  }).mapClientToolInput({
    toolCallId,
    toolName,
    input: {
      editor_id: hashProcessEditorId,
      name: "Outbreak",
      scenarioId: "scenario__seasonal_flu",
      scenarioParameterValues: {},
      runCount: 30,
      seed: 1,
      dt: 0.05,
      maxTime: 20,
      metricIds,
      execution: { mode: "simulate" },
    },
  }) as object;
  const calls = createEditorBrowserCalls({
    editor: { api, editRefusal: () => null },
    handle,
    automaticTools: () => hashPetrinautHostTools,
  });
  // The card's icons load lazily, so its first render suspends.
  await act(async () => {
    render(<Card api={api} experiments={calls.experiments} input={input} />);
  });
  const settled = calls.execute({
    submissionId: "submission",
    toolCallId,
    toolName,
    input,
    signal: new AbortController().signal,
  });
  return { api, calls, settled };
};

const metricId = "metric__infected_fraction";
const recoveredId = "metric__recovered_fraction";
const metricWindowName = "Infected Fraction of Outbreak";

const twoMetricNet: SDCPN = {
  ...sirModel.petriNetDefinition,
  metrics: [
    ...(sirModel.petriNetDefinition.metrics ?? []),
    {
      id: recoveredId,
      name: "RecoveredFraction",
      title: "Recovered Fraction",
      description: "Share of the population that has recovered.",
      expression: "RATIO(Recovered, Susceptible + Infected + Recovered)",
    },
  ],
};

const card = () =>
  within(screen.getByRole("region", { name: "Experiment: Outbreak" }));

// Starting a run takes longer than a query's default wait when suites run in parallel.
const slow = { timeout: 30_000 };
const findDialog = (name: string) =>
  screen.findByRole("dialog", { name }, slow);

/** The windows named `name` added to the document from here on, in order. */
const windowsAdded = (name: string): readonly Element[] => {
  const added: Element[] = [];
  const observer = new MutationObserver((mutations) => {
    for (const node of mutations.flatMap(({ addedNodes }) => [...addedNodes]))
      if (node instanceof Element)
        added.push(
          ...[node, ...node.querySelectorAll("*")].filter(
            (element) =>
              element.role === "dialog" && element.ariaLabel === name,
          ),
        );
  });
  observer.observe(document.body, { childList: true, subtree: true });
  onTestFinished(() => observer.disconnect());
  return added;
};

test("one metric's window opens once, as Brunch's heatmap, while the run is going", async () => {
  const { api, calls, settled } = await startExperiment(
    sirModel.petriNetDefinition,
    [metricId],
  );
  const added = windowsAdded(metricWindowName);

  const metricWindow = await findDialog(metricWindowName);
  expect(calls.experiments.getSnapshot()[toolCallId]).toMatchObject({
    active: true,
    progress: { phase: "running" },
  });
  expect(within(metricWindow).getByText(/heatmap/iu)).toBeTruthy();

  await settled;
  await waitFor(
    () => expect(card().getByRole("status").textContent).toBe("Finished"),
    slow,
  );
  expect(added).toEqual([metricWindow]);
  expect(screen.getAllByRole("dialog", { name: metricWindowName })).toEqual([
    metricWindow,
  ]);
  expect(api.windows.list.get()).toMatchObject([
    {
      kind: "petrinaut.experiment-card",
      params: { view: { distributionView: "heatmap" } },
      mine: true,
    },
  ]);
}, 60_000);

test("a metric window the user closes during the run stays closed, and the card settles", async () => {
  const { api, calls, settled } = await startExperiment(
    sirModel.petriNetDefinition,
    [metricId],
  );
  const metricWindow = await findDialog(metricWindowName);
  const runsAfterClose: number[] = [];
  calls.experiments.subscribe(() => {
    const progress = calls.experiments.getSnapshot()[toolCallId]?.progress;
    if (progress) runsAfterClose.push(progress.runsCompleted);
  });
  const reopened = windowsAdded(metricWindowName);
  const atClose = calls.experiments.getSnapshot()[toolCallId];
  fireEvent.click(
    within(metricWindow).getByRole("button", { name: "Close window" }),
  );
  expect(atClose?.progress?.runsCompleted).toBeLessThan(30);
  expect(atClose?.result).toBeUndefined();
  await waitFor(() => expect(metricWindow.isConnected).toBe(false), slow);

  await settled;
  await waitFor(
    () => expect(card().getByRole("status").textContent).toBe("Finished"),
    slow,
  );
  expect(runsAfterClose.at(-1), "progress arrived after the close").toBe(30);
  expect(card().getByText("30 runs")).toBeTruthy();
  expect(
    card().getByText("Infected Fraction", { selector: "dt" }),
  ).toBeTruthy();
  expect(reopened).toEqual([]);
  expect(api.windows.list.get()).toEqual([]);
}, 60_000);

test("several metrics open the experiment's window, which Show in Simulate closes to show the experiment there", async () => {
  const { api, settled } = await startExperiment(twoMetricNet, [
    metricId,
    recoveredId,
  ]);
  expect(await findDialog("Outbreak")).toBeTruthy();
  await settled;
  expect(api.windows.list.get()).toMatchObject([
    { kind: "petrinaut.experiment", mine: true },
  ]);

  const [experimentWindow] = api.windows.list.get();
  if (experimentWindow?.kind !== "petrinaut.experiment")
    throw new Error("The experiment's window is not open.");
  act(() =>
    api.editor.reveal({
      kind: "simulateView",
      mode: "experiments",
      itemId: experimentWindow.params.experimentId,
    }),
  );
  expect(
    await screen.findByText("This experiment is open in a window", {}, slow),
  ).toBeTruthy();
  act(() => api.editor.navigate({ mode: "edit", simulateResource: null }));
  await waitFor(
    () =>
      expect(
        screen.queryByText("This experiment is open in a window"),
      ).toBeNull(),
    slow,
  );
  expect(api.windows.list.get()).toHaveLength(1);

  fireEvent.click(
    await card().findByRole("button", { name: /Show in Simulate/u }, slow),
  );
  expect(
    await screen.findByRole(
      "button",
      { name: "Open experiment in a window" },
      slow,
    ),
  ).toBeTruthy();
  expect(screen.queryByText("This experiment is open in a window")).toBeNull();
  expect(screen.queryByRole("dialog", { name: "Outbreak" })).toBeNull();
  expect(api.windows.list.get()).toEqual([]);
}, 60_000);
