/**
 * @vitest-environment jsdom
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  canonicalizePetrinautIds,
  DEFAULT_PETRINAUT_EXTENSIONS,
  createJsonDocHandle,
  createPetrinaut,
  createReadableStore,
  toPetrinautId,
} from "@hashintel/petrinaut-core";
import { prepareExperiment } from "@hashintel/petrinaut/react";

import { createFlueServerAdapter } from "../../../flue/server-adapter";
import { documentRevisionOf } from "../../../hosts/petrinaut/document-revision";
import { createSessionStore } from "../../../session/store";
import {
  LocalToolCallAuthorityContext,
  type LocalToolCallAuthority,
} from "../local-tool-call-authority";
import { describeBudget, describeExperiment } from "./describe-draft";
import {
  BrunchDraftExperimentWidget,
  settleIssuedDraft,
  type BrunchDraftExperimentApi,
} from "./draft-experiment-card";
import { editorDraftsFor, resetEditorDrafts } from "./drafts";
import { BrunchExperimentFollowUp } from "./experiment-follow-up";

// The `/ui` entry pulls in chart code that probes `matchMedia` at import time.
vi.hoisted(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia = (media) => ({
    media,
    matches: false,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  });
});

import type { HostSend } from "../../../flue/open-session";
import type { PetrinautAiComposerControlContext } from "../../../hosts/petrinaut/composer-control";
import type { PetrinautAiInteractiveToolWidgetProps } from "../../../tools/ai-interactive-tool";
import type { FlueClient } from "@flue/sdk";
import type {
  DraftPetrinautExperimentInput,
  DraftPetrinautExperimentOutput,
} from "@hashintel/brunch-agent";
import type {
  AbortSignalLike,
  ImportStates,
  Petrinaut,
  PetrinautExperimentHost,
  PetrinautExperimentProgress,
  PetrinautExperimentRequest,
  PetrinautExperimentResult,
  SDCPN,
} from "@hashintel/petrinaut-core";
import type { ExperimentRecord } from "@hashintel/petrinaut/react";

type WidgetState = Pick<
  PetrinautAiInteractiveToolWidgetProps<
    DraftPetrinautExperimentInput,
    DraftPetrinautExperimentOutput
  >,
  "result" | "status"
>;

const awaiting: WidgetState = {
  result: undefined,
  status: { type: "requires-action", reason: "tool-calls" },
};
const submitted: WidgetState = {
  result: { status: "drafted", summary: "", diagnostics: [] },
  status: { type: "complete" },
};

const makeDefinition = (): SDCPN =>
  canonicalizePetrinautIds({
    places: [],
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
    scenarios: [
      {
        id: "scenario__peak_demand",
        name: "PeakDemand",
        title: "Peak demand",
        scenarioParameters: [
          {
            id: "scenario-parameter-agents",
            name: "agents",
            type: "integer",
            default: 4,
          },
          {
            id: "scenario-parameter-arrival_rate",
            name: "arrival_rate",
            type: "real",
            default: 1.5,
          },
        ],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      },
    ],
    metrics: [
      {
        id: "metric__average_waiting_time",
        name: "AverageWaitingTime",
        title: "Average waiting time",
        expression: "1",
      },
      {
        id: "metric__abandonment_rate",
        name: "AbandonmentRate",
        title: "Abandonment rate",
        expression: "0",
      },
    ],
  });

const makeRequest = (
  overrides: Partial<PetrinautExperimentRequest> = {},
): PetrinautExperimentRequest => ({
  name: "Staffing under peak demand",
  scenarioId: "scenario__peak_demand",
  scenarioParameterValues: {
    agents: { mode: "range", min: 2, max: 8 },
  },
  runCount: 20,
  seed: 7,
  dt: 1,
  maxTime: 120,
  metricIds: ["metric__average_waiting_time", "metric__abandonment_rate"],
  execution: {
    mode: "optimize",
    objectiveMetricId: "metric__average_waiting_time",
    direction: "minimize",
    steps: 3,
    runsPerStep: 5,
  },
  ...overrides,
});

const makeInput = (
  experiment: PetrinautExperimentRequest = makeRequest(),
  unsupported: DraftPetrinautExperimentInput["unsupported"] = [],
): DraftPetrinautExperimentInput => ({
  experiment,
  declarations: [
    {
      subject: "maxTime",
      statement: "Minutes; the two-hour peak window is 120 minutes.",
    },
  ],
  unsupported,
});

const finishedResult: PetrinautExperimentResult = {
  status: "complete",
  experimentId: "experiment_1",
  name: "Staffing under peak demand",
  runsCompleted: 15,
  metrics: [],
};

const revisionOfHandle = (instance: Petrinaut) => {
  const definition = instance.handle.doc();
  if (!definition) throw new Error("The test document is unavailable.");
  return documentRevisionOf(definition);
};

const renderWidget = ({
  input,
  toolCallId,
  state,
  definition,
  runExperiment,
  optimizationUnavailableReason = null,
  submitOutput = async () => {},
  claim = async () => {},
  signal = new AbortController().signal,
  readTitle = () => "Support desk",
  readDraftAuthority,
  instance: suppliedInstance,
  authority,
  owner = "conversation",
}: {
  input: DraftPetrinautExperimentInput;
  toolCallId: string;
  state: WidgetState;
  definition: Petrinaut["definition"];
  runExperiment: PetrinautExperimentHost["runExperiment"];
  optimizationUnavailableReason?: string | null;
  submitOutput?: (output: DraftPetrinautExperimentOutput) => Promise<void>;
  claim?: () => Promise<void>;
  /** The claim's own, aborted once it ends. */
  signal?: AbortSignal;
  readTitle?: () => string;
  readDraftAuthority?: (toolCallId: string) => Promise<string>;
  instance?: Petrinaut;
  authority?: LocalToolCallAuthority;
  /** Whom the call was issued to. */
  owner?: string;
}) => {
  const submit = vi.fn(submitOutput);
  const claimAndSubmit = (
    prepareOutput: (
      claimSignal: AbortSignal,
    ) => Promise<DraftPetrinautExperimentOutput>,
    onDelivered: () => void,
  ) =>
    settleIssuedDraft(
      {
        claim: async () => {
          await claim();
          return {
            signal,
            submit: (output) =>
              submit(output as DraftPetrinautExperimentOutput),
            fail: async () => {},
            release: () => {},
          };
        },
      },
      { toolCallId, input },
      prepareOutput,
      onDelivered,
    );
  const instance =
    suppliedInstance ??
    ({
      definition,
      handle: { doc: () => definition.get() },
    } as unknown as Petrinaut);
  const api: BrunchDraftExperimentApi = {
    document: {
      net: instance.definition,
      imports: createReadableStore<ImportStates>(new Map()),
      extensions: DEFAULT_PETRINAUT_EXTENSIONS,
    },
    experiments: {
      records: createReadableStore<readonly ExperimentRecord[]>([]),
      optimizationUnavailableReason: createReadableStore(
        optimizationUnavailableReason,
      ),
      run: runExperiment,
    },
    editor: { navigate: vi.fn() },
  };
  const widgetIn = (widgetState: WidgetState) => (
    <BrunchDraftExperimentWidget
      owner={owner}
      {...widgetState}
      api={api}
      args={input}
      readTitle={readTitle}
      handle={instance.handle}
      readDraftAuthority={
        readDraftAuthority ?? (async () => revisionOfHandle(instance))
      }
      addResult={() => {}}
      respondToApproval={async () => {}}
      claimAndSubmit={claimAndSubmit}
      toolCallId={toolCallId}
    />
  );
  const withAuthority = (
    value: LocalToolCallAuthority,
    widgetState: WidgetState = state,
  ) => (
    <LocalToolCallAuthorityContext value={value}>
      {widgetIn(widgetState)}
    </LocalToolCallAuthorityContext>
  );
  const utils = render(authority ? withAuthority(authority) : widgetIn(state));
  return {
    ...utils,
    rerenderWithAuthority: (
      value: LocalToolCallAuthority,
      widgetState?: WidgetState,
    ) => utils.rerender(withAuthority(value, widgetState)),
    submit,
    claimAndSubmit,
    api,
    handle: instance.handle,
    net: instance.definition,
  };
};

const heading = () =>
  screen
    .getAllByRole("region", { name: "Drafted experiment" })
    .map((section) => section.getAttribute("data-draft-status"));

/**
 * A run calls the host only once it has imported the code check, which brings
 * the TypeScript compiler; the first import takes seconds in CI.
 */
const checkedRunStartTimeout = 15_000;

describe("BrunchDraftExperimentWidget", { timeout: 20_000 }, () => {
  beforeEach(() => {
    resetEditorDrafts();
  });

  afterEach(() => {
    cleanup();
  });

  it("shows executable numeric values without rounding them", () => {
    const request = makeRequest({
      scenarioParameterValues: {
        arrival_rate: { mode: "range", min: 1001.4, max: 1002.4 },
      },
      dt: 0.123456,
      maxTime: 1001.4,
    });
    const definition = makeDefinition();

    expect(
      describeExperiment(
        prepareExperiment(request, definition, "Support desk"),
        definition,
      ),
    ).toContain("arrival_rate 1001.4–1002.4");
    expect(describeBudget(request)).toContain("horizon 1001.4, step 0.123456");
  });

  it("shows the canonical prepared range and implicit fixed defaults before approval", async () => {
    const runExperiment = vi.fn();
    const { submit } = renderWidget({
      input: makeInput(
        makeRequest({
          scenarioParameterValues: {
            agents: { mode: "range", min: 1.2, max: 7.8 },
          },
        }),
      ),
      toolCallId: "canonical-review",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment,
    });

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]?.[0].summary).toContain(
      "Vary agents 1–8 with arrival_rate = 1.5",
    );
    expect(screen.getByText(/Vary agents 1–8/u)).toBeTruthy();
    expect(screen.queryByText(/agents 1.2–7.8/u)).toBeNull();
  });

  it("prepares, reports drafted once, and starts nothing", async () => {
    const runExperiment = vi.fn();
    const { submit, claimAndSubmit, rerender, api, handle } = renderWidget({
      input: makeInput(makeRequest(), [
        {
          condition: "No more than 5% of callers abandon.",
          reason: "The request carries no constraints.",
          blocksRun: false,
          reportedByMetricId: toPetrinautId("metric__abandonment_rate"),
        },
      ]),
      toolCallId: "call_draft_1",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment,
    });

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const output = submit.mock.calls[0]![0];
    expect(output.status).toBe("drafted");
    expect(output.summary).toContain("not run");
    expect(output.summary).toContain("agents 2–8");
    expect(output.summary).toContain("minimize Average waiting time");
    expect(output.summary).toContain("1 stated restriction is not carried");
    expect(output.summary).toContain(
      "3 optimization steps × 5 runs, then 20 runs at the best parameters",
    );
    expect(output.diagnostics).toEqual([
      "No constraints or constraint policy are carried; nothing is enforced.",
      "Not carried: No more than 5% of callers abandon.",
    ]);

    expect(heading()).toEqual([
      "Drafted — not run · not saved with the document",
    ]);
    expect(screen.getByText("objective")).toBeTruthy();
    expect(screen.getByText("reported, not enforced")).toBeTruthy();
    expect(
      screen.getByText("reported by Abandonment rate, not enforced"),
    ).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Run" }).disabled,
    ).toBe(false);
    expect(runExperiment).not.toHaveBeenCalled();

    // Once the panel marks the call submitted the card keeps its draft and
    // does not report again.
    rerender(
      <BrunchDraftExperimentWidget
        owner="conversation"
        {...submitted}
        api={api}
        args={makeInput()}
        readTitle={() => "Support desk"}
        handle={handle}
        addResult={() => {}}
        respondToApproval={async () => {}}
        claimAndSubmit={claimAndSubmit}
        toolCallId="call_draft_1"
        readDraftAuthority={async () => "test-revision"}
      />,
    );
    expect(submit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Run" })).toBeTruthy();
  });

  it("shows that a draft is being prepared while submission is pending", async () => {
    const submission = Promise.withResolvers<void>();
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "pending-draft",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment: vi.fn(),
      submitOutput: () => submission.promise,
    });

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(heading()).toEqual(["Preparing draft"]);
    expect(screen.getByText(/being prepared/u)).toBeTruthy();
    expect(screen.queryByText(/is from an earlier session/u)).toBeNull();
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();

    await act(async () => submission.resolve());
    await waitFor(() =>
      expect(heading()).toEqual([
        "Drafted — not run · not saved with the document",
      ]),
    );
  });

  it.each([undefined, true])(
    "blocks a hard restriction when blocksRun is %s",
    async (blocksRun) => {
      const runExperiment = vi.fn();
      const input = {
        ...makeInput(),
        unsupported: [
          {
            condition: "Never exceed ten minutes.",
            reason: "No constraint carriage.",
            ...(blocksRun === undefined ? {} : { blocksRun }),
          },
        ],
      } as unknown as DraftPetrinautExperimentInput;
      const { submit } = renderWidget({
        input,
        toolCallId: "hard-restriction",
        state: awaiting,
        definition: createReadableStore(makeDefinition()),
        runExperiment,
      });
      await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
      expect(submit.mock.calls[0]?.[0].diagnostics).toContain(
        "Run blocked: Never exceed ten minutes.",
      );
      const run = screen.getByRole<HTMLButtonElement>("button", {
        name: "Run",
      });
      expect(run.disabled).toBe(true);
      expect(screen.getByRole("alert").textContent).toContain("Can’t run");
      fireEvent.click(run);
      expect(runExperiment).not.toHaveBeenCalled();
    },
  );

  it("prepares from the observed handle when the readable store normalizes key order", async () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        id: "metric-before-scenario",
        initial: {
          places: [],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
        },
      }),
    });
    instance.mutations.addMetric({
      id: "metric__average_waiting_time",
      name: "AverageWaitingTime",
      title: "Average waiting time",
      expression: "1",
    });
    instance.mutations.addMetric({
      id: "metric__abandonment_rate",
      name: "AbandonmentRate",
      title: "Abandonment rate",
      expression: "0",
    });
    instance.mutations.addScenario({
      id: "scenario__peak_demand",
      name: "PeakDemand",
      title: "Peak demand",
      scenarioParameters: [
        {
          id: "scenario-parameter-agents",
          name: "agents",
          type: "integer",
          default: 4,
        },
        {
          id: "scenario-parameter-arrival_rate",
          name: "arrival_rate",
          type: "real",
          default: 1.5,
        },
      ],
      parameterOverrides: {},
      initialState: { type: "per_place", content: {} },
    });
    const observedDefinition = instance.handle.doc();
    expect(observedDefinition).toBeDefined();

    const runExperiment = vi.fn(() => Promise.resolve(finishedResult));
    const { submit } = renderWidget({
      input: makeInput(),
      readDraftAuthority: async () => revisionOfHandle(instance),
      toolCallId: "metric-before-scenario",
      state: awaiting,
      definition: instance.definition,
      instance,
      runExperiment,
    });

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ status: "drafted" });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(runExperiment).toHaveBeenCalledTimes(1), {
      timeout: checkedRunStartTimeout,
    });
    expect(
      screen.queryByText(/model changed since this was drafted/u),
    ).toBeNull();
    instance.dispose();
  });

  it("checks the revision against the full document when a disabled extension hides data from `api.document.net`", async () => {
    // The revision basis is a pending decision (see the card's `handle` prop):
    // Brunch hashes `handle.doc()`, disabled-extension data included. A JSON
    // handle drops that data itself, so this handle keeps the colour type its
    // capabilities disable, as a stored document can.
    const stored = createJsonDocHandle({
      id: "disabled-colours",
      initial: {
        ...makeDefinition(),
        types: [
          {
            id: "type__caller",
            name: "Caller",
            iconSlug: "circle",
            displayColor: "#336699",
            elements: [],
          },
        ],
      },
    });
    const instance = createPetrinaut({
      document: { ...stored, capabilities: { disabledExtensions: ["colors"] } },
    });
    expect(revisionOfHandle(instance)).not.toBe(
      documentRevisionOf(instance.definition.get()),
    );

    const { submit } = renderWidget({
      input: makeInput(),
      readDraftAuthority: async () => revisionOfHandle(instance),
      toolCallId: "disabled-colours",
      state: awaiting,
      definition: instance.definition,
      instance,
      runExperiment: vi.fn(),
    });

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ status: "drafted" });
    instance.dispose();
  });

  it("reports invalid without a Run button when the model lacks the metric", async () => {
    const runExperiment = vi.fn();
    const definition = createReadableStore(makeDefinition());
    const { submit } = renderWidget({
      input: makeInput(
        makeRequest({
          metricIds: ["metric__missing"],
          execution: {
            mode: "optimize",
            objectiveMetricId: "metric__missing",
            direction: "minimize",
            steps: 3,
            runsPerStep: 5,
          },
        }),
      ),
      toolCallId: "call_draft_invalid",
      state: awaiting,
      definition,
      runExperiment,
    });

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]![0]).toMatchObject({
      status: "invalid",
      diagnostics: [
        `Metric "${toPetrinautId("metric__missing")}" does not exist`,
      ],
    });
    expect(heading()).toEqual(["Could not be prepared"]);
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
    expect(runExperiment).not.toHaveBeenCalled();
  });

  it("refuses a draft whose cited observation differs from the live model", async () => {
    const runExperiment = vi.fn();
    const changed = makeDefinition();
    changed.metrics![0]!.expression = "2";
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "stale-observation",
      state: awaiting,
      definition: createReadableStore(changed),
      runExperiment,
      readDraftAuthority: async () => documentRevisionOf(makeDefinition()),
    });

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ status: "invalid" });
    expect(submit.mock.calls[0]?.[0].diagnostics[0]).toMatch(
      /changed since the AI assistant read it/u,
    );
    expect(heading()).toEqual(["Could not be prepared"]);
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
  });

  it("claims the issued call before it reads draft authority, so the lease covers preparation", async () => {
    const claim = Promise.withResolvers<void>();
    const readDraftAuthority = vi.fn(async () =>
      documentRevisionOf(makeDefinition()),
    );
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "claim-before-authority",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment: vi.fn(),
      claim: () => claim.promise,
      readDraftAuthority,
    });

    await act(async () => {});
    expect(readDraftAuthority).not.toHaveBeenCalled();
    expect(heading()).toEqual(["Preparing draft"]);

    await act(async () => claim.resolve());
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(readDraftAuthority).toHaveBeenCalledWith("claim-before-authority");
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ status: "drafted" });
  });

  it.each(["arrives", "fails"])(
    "prepares nothing for a claim that ended before its history %s",
    async (historyOutcome) => {
      const claimed = new AbortController();
      const history = Promise.withResolvers<string>();
      const definition = createReadableStore(makeDefinition());
      const doc = vi.fn(() => definition.get());
      const readTitle = vi.fn(() => "Support desk");
      const readDraftAuthority = vi.fn(() => history.promise);
      const { submit, net } = renderWidget({
        input: makeInput(),
        toolCallId: "ended-during-history",
        state: awaiting,
        definition,
        instance: { definition, handle: { doc } } as unknown as Petrinaut,
        runExperiment: vi.fn(),
        signal: claimed.signal,
        readTitle,
        readDraftAuthority,
      });
      await waitFor(() => expect(readDraftAuthority).toHaveBeenCalledOnce());
      doc.mockClear();

      claimed.abort(new Error("The call ended."));
      await act(async () => {
        if (historyOutcome === "arrives")
          history.resolve(documentRevisionOf(makeDefinition()));
        else history.reject(new Error("The history is unavailable."));
      });

      await waitFor(() =>
        expect(heading()).toEqual(["Draft could not be submitted"]),
      );
      expect(screen.getByText(/The call ended\./u)).toBeTruthy();
      expect(doc).not.toHaveBeenCalled();
      expect(readTitle).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
      expect(editorDraftsFor(net, "conversation").get().drafts.size).toBe(0);
    },
  );

  it("reads no history for a claim that ended as it was given", async () => {
    const readDraftAuthority = vi.fn(async () => "unread");
    const { submit, net } = renderWidget({
      input: makeInput(),
      toolCallId: "ended-at-claim",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment: vi.fn(),
      signal: AbortSignal.abort(new Error("The call ended.")),
      readDraftAuthority,
    });

    await waitFor(() =>
      expect(heading()).toEqual(["Draft could not be submitted"]),
    );
    expect(readDraftAuthority).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(editorDraftsFor(net, "conversation").get().drafts.size).toBe(0);
  });

  it("keeps no draft whose claim ends between its submission and its registration", async () => {
    const claimed = new AbortController();
    const { submit, net } = renderWidget({
      input: makeInput(),
      toolCallId: "ended-after-submit",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment: vi.fn(),
      signal: claimed.signal,
      // Fulfils, with the claim ended before anything awaiting it resumes.
      submitOutput: async () => {
        queueMicrotask(() => claimed.abort(new Error("The call ended.")));
      },
    });

    await waitFor(() =>
      expect(heading()).toEqual(["Draft could not be submitted"]),
    );
    expect(submit).toHaveBeenCalledOnce();
    expect(editorDraftsFor(net, "conversation").get().drafts.size).toBe(0);
  });

  it("claims a call only once its panel records the delivery, even after its first effect ran", async () => {
    const delivered = new Set<string>();
    const deliveredHere = (toolCallId: string) => delivered.has(toolCallId);
    const claim = vi.fn(async () => {});
    const { submit, rerenderWithAuthority } = renderWidget({
      input: makeInput(),
      toolCallId: "late-delivery",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment: vi.fn(),
      claim,
      authority: { deliveredHere, deliveries: 0 },
    });

    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(claim).not.toHaveBeenCalled();

    delivered.add("late-delivery");
    rerenderWithAuthority({ deliveredHere, deliveries: 1 });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it("shows a call another panel delivered as prepared there, not here", async () => {
    const claim = vi.fn(async () => {});
    renderWidget({
      input: makeInput(),
      toolCallId: "delivered-elsewhere",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment: vi.fn(),
      claim,
      authority: { deliveredHere: () => false, deliveries: 0 },
    });

    await waitFor(() =>
      expect(heading()).toEqual(["Preparing in another editor"]),
    );
    expect(screen.getByText(/being prepared in another editor/u)).toBeTruthy();
    expect(claim).not.toHaveBeenCalled();
  });

  it("marks a call another panel delivered as not retained once it settles", async () => {
    const authority = { deliveredHere: () => false, deliveries: 0 };
    const { rerenderWithAuthority } = renderWidget({
      input: makeInput(),
      toolCallId: "settled-elsewhere",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment: vi.fn(),
      authority,
    });
    await waitFor(() =>
      expect(heading()).toEqual(["Preparing in another editor"]),
    );

    rerenderWithAuthority(authority, submitted);
    expect(heading()).toEqual(["Not retained in this editor"]);
    expect(screen.queryByText(/being prepared/u)).toBeNull();
  });

  it("reports a failed claim or submission on the card", async () => {
    renderWidget({
      input: makeInput(),
      toolCallId: "claim-refused",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment: vi.fn(),
      claim: () =>
        Promise.reject(new Error("Browser call claim refused (409).")),
    });

    await waitFor(() =>
      expect(heading()).toEqual(["Draft could not be submitted"]),
    );
    expect(screen.getByText(/claim refused \(409\)/u)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
  });

  it("rechecks the live handle after the asynchronous history fetch", async () => {
    const original = makeDefinition();
    let liveDefinition = original;
    const definition = createReadableStore(original);
    const instance = {
      definition,
      handle: { doc: () => liveDefinition },
    } as unknown as Petrinaut;
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "changed-during-history-fetch",
      state: awaiting,
      definition,
      instance,
      runExperiment: vi.fn(),
      readDraftAuthority: async () => {
        liveDefinition = structuredClone(original);
        liveDefinition.metrics![0]!.expression = "3";
        return documentRevisionOf(original);
      },
    });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ status: "invalid" });
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
  });

  it("accepts a draft when the model was edited and restored to the content it read", async () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        id: "restored-model",
        initial: makeDefinition(),
      }),
    });
    const readRevision = revisionOfHandle(instance);
    const metricId = "metric__average_waiting_time";
    let editedRevision: string | undefined;
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "restored-during-history-fetch",
      state: awaiting,
      definition: instance.definition,
      instance,
      runExperiment: vi.fn(),
      readDraftAuthority: async () => {
        instance.mutations.updateMetric({
          metricId,
          update: { expression: "3" },
        });
        editedRevision = revisionOfHandle(instance);
        instance.mutations.updateMetric({
          metricId,
          update: { expression: "1" },
        });
        return readRevision;
      },
    });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(editedRevision).toBeDefined();
    expect(editedRevision).not.toBe(readRevision);
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ status: "drafted" });
    expect(screen.getByRole("button", { name: "Run" })).toBeTruthy();
    instance.dispose();
  });

  it("reports an unavailable browser document without claiming or submitting", async () => {
    const definition = createReadableStore(makeDefinition());
    const instance = {
      definition,
      handle: { doc: () => undefined },
    } as unknown as Petrinaut;
    const claim = vi.fn(async () => {});
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "unavailable-browser-document",
      state: awaiting,
      definition,
      instance,
      runExperiment: vi.fn(),
      claim,
    });

    await waitFor(() =>
      expect(heading()).toEqual(["Draft could not be prepared"]),
    );
    expect(
      screen.getByText(/bound browser document is unavailable/u),
    ).toBeTruthy();
    expect(claim).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("does not offer Run when optimization is unavailable", async () => {
    const runExperiment = vi.fn();
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "call_draft_unavailable",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment,
      optimizationUnavailableReason: "Optimization is unavailable",
    });

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const output = submit.mock.calls[0]![0];
    expect(output.status).toBe("drafted");
    expect(output.diagnostics).toContain(
      "Execution unavailable: Optimization is unavailable",
    );
    expect(output.summary).toContain(
      "Execution unavailable: Optimization is unavailable",
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Optimization is unavailable",
    );
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
    expect(runExperiment).not.toHaveBeenCalled();
  });

  it("lets a later draft supersede the earlier card", async () => {
    const runExperiment = vi.fn();
    const definition = createReadableStore(makeDefinition());
    const first = renderWidget({
      input: makeInput(),
      toolCallId: "call_draft_a",
      state: awaiting,
      definition,
      runExperiment,
    });
    await waitFor(() => expect(first.submit).toHaveBeenCalledTimes(1));

    const second = renderWidget({
      input: makeInput(
        makeRequest({
          scenarioParameterValues: {
            agents: { mode: "range", min: 3, max: 6 },
          },
        }),
      ),
      toolCallId: "call_draft_b",
      state: awaiting,
      definition,
      runExperiment,
    });
    await waitFor(() => expect(second.submit).toHaveBeenCalledTimes(1));

    expect(heading()).toEqual([
      "Superseded by a later draft",
      "Drafted — not run · not saved with the document",
    ]);
    expect(screen.getAllByRole("button", { name: "Run" })).toHaveLength(1);
  });

  it("runs exactly one experiment through the host and shows progress and completion", async () => {
    let resolveRun: (result: PetrinautExperimentResult) => void = () => {};
    let seenSignal: AbortSignalLike | undefined;
    const runExperiment = vi.fn(
      (
        _request: PetrinautExperimentRequest,
        options?: Parameters<PetrinautExperimentHost["runExperiment"]>[1],
      ) =>
        new Promise<PetrinautExperimentResult>((resolve) => {
          seenSignal = options?.signal;
          options?.onProgress?.({
            experimentId: "experiment_1",
            name: "Staffing under peak demand",
            phase: "optimizing",
            runsCompleted: 5,
            runsTarget: 15,
            step: 1,
            steps: 3,
          });
          resolveRun = resolve;
        }),
    );
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "call_draft_run",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment,
    });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    await waitFor(() => expect(runExperiment).toHaveBeenCalledTimes(1), {
      timeout: checkedRunStartTimeout,
    });
    // A request that compiles reaches the host as the card prepared it.
    expect(runExperiment).toHaveBeenCalledWith(
      prepareExperiment(makeRequest(), makeDefinition(), "Support desk")
        .request,
      expect.objectContaining({
        signal: expect.any(AbortSignal) as unknown,
        onProgress: expect.any(Function) as unknown,
      }),
    );
    expect(runExperiment.mock.calls[0]![0]).toMatchObject({
      scenarioId: toPetrinautId("scenario__peak_demand"),
      execution: { mode: "optimize", direction: "minimize" },
    });
    expect(seenSignal?.aborted).toBe(false);
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Optimizing"),
    );
    expect(screen.getByRole("status").textContent).toBe("Optimizing");
    expect(screen.getByText("Step 1 of 3")).toBeTruthy();
    expect(screen.getAllByText("Staffing under peak demand")).toHaveLength(1);
    expect(screen.queryByText("Metrics")).toBeNull();
    expect(screen.queryByText("Declared")).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Drafted experiment" }),
    ).toBeNull();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "5",
    );
    expect(screen.getByRole("progressbar").getAttribute("aria-valuemax")).toBe(
      "15",
    );
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();

    // A second click cannot start another run: the button is gone.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(seenSignal?.aborted).toBe(true);

    await act(async () => {
      resolveRun(finishedResult);
    });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Finished"),
    );
    expect(screen.getByRole("status").textContent).toBe("Finished");
    expect(screen.getByText("15 runs")).toBeTruthy();
    expect(runExperiment).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("starts nothing when a metric doesn't compile, and shows the errors as the run's failure", async () => {
    const runExperiment = vi.fn(() => Promise.resolve(finishedResult));
    const definition = makeDefinition();
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "call_draft_uncompiled",
      state: awaiting,
      definition: createReadableStore({
        ...definition,
        metrics: (definition.metrics ?? []).map((metric) =>
          metric.name === "AbandonmentRate"
            ? {
                id: metric.id,
                name: metric.name,
                title: metric.title,
                code: "return 0 +;",
              }
            : metric,
        ),
      }),
      runExperiment,
    });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    await waitFor(
      () => expect(screen.getByRole("status").textContent).toBe("Failed"),
      { timeout: checkedRunStartTimeout },
    );
    expect(runExperiment).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        /Metric "Abandonment rate" did not compile: Expression expected\./u,
      ),
    ).toBeTruthy();
  });

  it("retries a run failure from the host", async () => {
    const runExperiment = vi
      .fn()
      .mockRejectedValueOnce(new Error("Compilation failed"))
      .mockResolvedValueOnce(finishedResult);
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "call_draft_fail",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment,
    });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    await waitFor(
      () => expect(screen.getByRole("status").textContent).toBe("Failed"),
      { timeout: checkedRunStartTimeout },
    );
    expect(screen.getByRole("status").textContent).toBe("Failed");
    expect(screen.getByText("Compilation failed")).toBeTruthy();
    expect(screen.queryByText("Metrics")).toBeNull();
    expect(screen.queryByText("Declared")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry run" }));

    await waitFor(() => expect(runExperiment).toHaveBeenCalledTimes(2), {
      timeout: checkedRunStartTimeout,
    });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Finished"),
    );
  });

  it("retries a run the host resolves as an error", async () => {
    const runExperiment = vi
      .fn()
      .mockResolvedValueOnce({
        ...finishedResult,
        status: "error",
        message: "Compilation failed",
        runsCompleted: 3,
        metrics: [{ id: "queue", label: "Queue length", value: 4 }],
      })
      .mockResolvedValueOnce(finishedResult);
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "call_draft_error_result",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment,
    });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    await waitFor(
      () => expect(screen.getByRole("status").textContent).toBe("Failed"),
      { timeout: checkedRunStartTimeout },
    );
    expect(screen.getByText("Compilation failed")).toBeTruthy();
    expect(screen.getByText("3 runs")).toBeTruthy();
    expect(screen.getByText("Queue length")).toBeTruthy();
    expect(
      screen.getByText("Results shown in chat; experiment is no longer open."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry run" }));

    await waitFor(() => expect(runExperiment).toHaveBeenCalledTimes(2), {
      timeout: checkedRunStartTimeout,
    });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Finished"),
    );
  });

  it("reports active runs only to their conversation and clears the hint on unmount", async () => {
    const result = Promise.withResolvers<typeof finishedResult>();
    const { submit, net } = renderWidget({
      input: makeInput(),
      toolCallId: "running-hint",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment: vi.fn().mockReturnValue(result.promise),
    });
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    const clearRunning = vi.fn();
    const reportExperimentRunning = vi.fn(() => clearRunning);
    const context: PetrinautAiComposerControlContext = {
      conversationId: "original",
      messages: [
        {
          id: "draft",
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "draft_petrinaut_experiment",
              toolCallId: "running-hint",
              state: "output-available",
              input: {},
              output: {},
            },
          ],
        },
      ],
      status: "streaming",
      submitText: vi.fn(),
      stop: async () => {},
      reportExperimentRunning,
    };
    const send = vi.fn<HostSend>();
    const followUp = render(
      <BrunchExperimentFollowUp
        owner="conversation"
        net={net}
        context={context}
        send={send}
      />,
    );
    expect(reportExperimentRunning).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(
      () => expect(reportExperimentRunning).toHaveBeenLastCalledWith(true),
      { timeout: checkedRunStartTimeout },
    );
    followUp.rerender(
      <BrunchExperimentFollowUp
        owner="conversation"
        net={net}
        context={{ ...context, messages: [] }}
        send={send}
      />,
    );
    expect(reportExperimentRunning).toHaveBeenLastCalledWith(false);
    followUp.rerender(
      <BrunchExperimentFollowUp
        owner="conversation"
        net={net}
        context={context}
        send={send}
      />,
    );
    expect(reportExperimentRunning).toHaveBeenLastCalledWith(true);
    clearRunning.mockClear();
    followUp.unmount();
    expect(clearRunning).toHaveBeenCalledOnce();
    await act(async () => result.resolve(finishedResult));
  });

  it("sends completed results once, only to the originating idle conversation", async () => {
    const definition = createReadableStore(makeDefinition());
    const { submit, net } = renderWidget({
      input: makeInput(),
      toolCallId: "follow-up",
      state: awaiting,
      definition,
      runExperiment: vi.fn().mockResolvedValue(finishedResult),
    });
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await screen.findByText(
      "Finished",
      {},
      { timeout: checkedRunStartTimeout },
    );
    const send = vi
      .fn<FlueClient["send"]>()
      .mockRejectedValueOnce(
        new TypeError("Connection lost after request write"),
      )
      .mockRejectedValueOnce(
        new TypeError("Connection lost after request write"),
      )
      .mockResolvedValue({
        submissionId: "result-submission",
        uid: "result-uid",
        offset: "result-offset",
        streamUrl: "http://brunch.test/stream",
      });
    const observe = vi.fn<FlueClient["observe"]>(() => ({
      close: () => {},
      getSnapshot: () => ({
        phase: "absent",
        conversation: undefined,
        error: undefined,
        offset: undefined,
      }),
      refresh: () => {},
      subscribe: () => () => {},
    }));
    const serverAdapter = createFlueServerAdapter({
      client: {
        url: "http://brunch.test/agents/petrinaut/original",
        send,
        observe,
        abort: vi.fn(async () => ({ aborted: false })),
      } as unknown as FlueClient,
      liveToolStream: { fetch: vi.fn(), headers: {} },
      tools: { clientToolNames: new Set() },
      actorKey: "test-actor",
      binding: { conversationId: "original", documentId: "doc-1" },
      browserCalls: {
        metadataFor: () => undefined,
        prepareInput: () => {},
        acceptsRevision: () => true,
        admit: async () => ({ admitted: true }),
      },
    });
    const store = createSessionStore({
      serverAdapter,
      tools: { runsInBrowser: () => false, releasesDocumentLane: () => false },
      execute: async () => ({ applied: false }),
      restoreDraft: () => {},
      report: () => {},
    });
    const hostSend = vi.fn<HostSend>((turn) => store.sendFromHost(turn));
    const context = {
      conversationId: "original",
      messages: [
        {
          id: "original-tool",
          role: "assistant" as const,
          parts: [
            {
              type: "dynamic-tool" as const,
              toolCallId: "follow-up",
              toolName: "draft_petrinaut_experiment",
              state: "output-available" as const,
              input: {},
              output: {},
            },
          ],
        },
      ],
      status: "streaming" as const,
    };
    const followUp = render(
      <BrunchExperimentFollowUp
        owner="conversation"
        net={net}
        context={context}
        send={hostSend}
      />,
    );
    expect(hostSend).not.toHaveBeenCalled();
    followUp.rerender(
      <BrunchExperimentFollowUp
        owner="conversation"
        net={net}
        context={{ ...context, status: "ready", messages: [] }}
        send={hostSend}
      />,
    );
    expect(hostSend).not.toHaveBeenCalled();
    followUp.rerender(
      <BrunchExperimentFollowUp
        owner="conversation"
        net={net}
        context={{ ...context, status: "ready", stopped: true }}
        send={hostSend}
      />,
    );
    expect(hostSend).not.toHaveBeenCalled();
    followUp.rerender(
      <BrunchExperimentFollowUp
        owner="conversation"
        net={net}
        context={{ ...context, status: "ready" }}
        send={hostSend}
      />,
    );
    await waitFor(() => expect(hostSend).toHaveBeenCalledOnce());
    const submission = hostSend.mock.calls[0]?.[0];
    expect(submission?.text).toContain(JSON.stringify(finishedResult));
    await screen.findByRole("button", { name: "Retry result summary" });
    followUp.rerender(
      <BrunchExperimentFollowUp
        owner="conversation"
        net={net}
        context={{ ...context, status: "error", stopped: true }}
        send={hostSend}
      />,
    );
    expect(hostSend).toHaveBeenCalledOnce();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry result summary" }),
    );
    await waitFor(() => expect(hostSend).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        editorDraftsFor(net, "conversation").get().drafts.get("follow-up")
          ?.followUp,
      ).toBe("sent"),
    );
    // First attempt failed ambiguously (initial + 1 automatic retry); manual retry succeeded.
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[0]?.[0].idempotencyKey).toBe(
      send.mock.calls[2]?.[0].idempotencyKey,
    );
    expect(send.mock.calls[0]?.[0].message).toEqual(
      send.mock.calls[2]?.[0].message,
    );
    followUp.unmount();
    render(
      <BrunchExperimentFollowUp
        owner="conversation"
        net={net}
        context={{ ...context, status: "ready" }}
        send={hostSend}
      />,
    );
    expect(hostSend).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenCalledOnce();
    store.close();
    serverAdapter.close();
  });

  it("shows model review when retrying a failed run against a changed model", async () => {
    const definition = createReadableStore(makeDefinition());
    const runExperiment = vi
      .fn()
      .mockRejectedValueOnce(new Error("Unavailable"))
      .mockResolvedValueOnce(finishedResult);
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "retry-review",
      state: awaiting,
      definition,
      runExperiment,
    });
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await screen.findByRole(
      "button",
      { name: "Retry run" },
      { timeout: checkedRunStartTimeout },
    );
    definition.set({
      ...definition.get(),
      places: [
        {
          id: "new-place",
          name: "New place",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry run" }));
    expect(
      await screen.findByRole(
        "button",
        { name: "Accept current model" },
        { timeout: checkedRunStartTimeout },
      ),
    ).toBeTruthy();
    expect(runExperiment).toHaveBeenCalledOnce();
    fireEvent.click(
      screen.getByRole("button", { name: "Accept current model" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Retry against current model" }),
    );
    await waitFor(() => expect(runExperiment).toHaveBeenCalledTimes(2), {
      timeout: checkedRunStartTimeout,
    });
  });

  it("shows the run error when a run against an accepted model fails", async () => {
    const definition = createReadableStore(makeDefinition());
    const runExperiment = vi
      .fn()
      .mockRejectedValueOnce(new Error("Unavailable"))
      .mockRejectedValueOnce(new Error("Still unavailable"));
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "retry-review-failure",
      state: awaiting,
      definition,
      runExperiment,
    });
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await screen.findByRole(
      "button",
      { name: "Retry run" },
      { timeout: checkedRunStartTimeout },
    );
    definition.set({
      ...definition.get(),
      places: [
        {
          id: "new-place",
          name: "New place",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry run" }));
    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Accept current model" },
        { timeout: checkedRunStartTimeout },
      ),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Retry against current model" }),
    );

    expect(
      await screen.findByText(
        "Still unavailable",
        {},
        { timeout: checkedRunStartTimeout },
      ),
    ).toBeTruthy();
    expect(
      screen.queryByText(/model changed since this was drafted/u),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Retry run" })).toBeTruthy();
  });

  it("sends a later completed result after an earlier summary fails", async () => {
    const definition = createReadableStore(makeDefinition());
    const drafts = editorDraftsFor(definition, "conversation");
    for (const toolCallId of ["earlier", "later"]) {
      drafts.register({
        toolCallId,
        input: makeInput(),
        definition: makeDefinition(),
        prepared: null,
        invalid: null,
        dismissed: false,
        run: { phase: "finished", result: finishedResult },
      });
    }
    drafts.update("earlier", { followUp: "failed" });
    const submitText = vi.fn<HostSend>().mockResolvedValue("admitted");
    const toolPart = (toolCallId: string) => ({
      type: "dynamic-tool" as const,
      toolCallId,
      toolName: "draft_petrinaut_experiment",
      state: "output-available" as const,
      input: {},
      output: {},
    });
    render(
      <BrunchExperimentFollowUp
        owner="conversation"
        net={definition}
        context={{
          messages: [
            {
              id: "drafts",
              role: "assistant",
              parts: [toolPart("earlier"), toolPart("later")],
            },
          ],
          status: "ready",
        }}
        send={submitText}
      />,
    );

    await waitFor(() =>
      expect(drafts.get().drafts.get("later")?.followUp).toBe("sent"),
    );
    expect(submitText).toHaveBeenCalledOnce();
    expect(drafts.get().drafts.get("earlier")?.followUp).toBe("failed");
    expect(
      screen.getByRole("button", { name: "Retry result summary" }),
    ).toBeTruthy();
  });

  it.each([
    ["not-admitted", "failed"],
    ["unconfirmed", "unconfirmed"],
  ] as const)(
    "marks a summary whose send answers %s as %s",
    async (outcome, followUp) => {
      const definition = createReadableStore(makeDefinition());
      const drafts = editorDraftsFor(definition, "conversation");
      drafts.register({
        toolCallId: "summary",
        input: makeInput(),
        definition: makeDefinition(),
        prepared: null,
        invalid: null,
        dismissed: false,
        run: { phase: "finished", result: finishedResult },
      });
      render(
        <BrunchExperimentFollowUp
          owner="conversation"
          net={definition}
          context={{
            messages: [
              {
                id: "drafts",
                role: "assistant",
                parts: [
                  {
                    type: "dynamic-tool",
                    toolCallId: "summary",
                    toolName: "draft_petrinaut_experiment",
                    state: "output-available",
                    input: {},
                    output: {},
                  },
                ],
              },
            ],
            status: "ready",
          }}
          send={async () => outcome}
        />,
      );

      await waitFor(() =>
        expect(drafts.get().drafts.get("summary")?.followUp).toBe(followUp),
      );
    },
  );

  // The refusal answers only the retry: the first attempt may have arrived.
  it.each(["not-admitted", "unconfirmed"] as const)(
    "keeps a summary unconfirmed when its retry answers %s",
    async (outcome) => {
      const definition = createReadableStore(makeDefinition());
      const drafts = editorDraftsFor(definition, "conversation");
      drafts.register({
        toolCallId: "summary",
        input: makeInput(),
        definition: makeDefinition(),
        prepared: null,
        invalid: null,
        dismissed: false,
        run: { phase: "finished", result: finishedResult },
      });
      const submitText = vi
        .fn<HostSend>()
        .mockResolvedValueOnce("unconfirmed")
        .mockResolvedValueOnce(outcome);
      render(
        <BrunchExperimentFollowUp
          owner="conversation"
          net={definition}
          context={{
            messages: [
              {
                id: "drafts",
                role: "assistant",
                parts: [
                  {
                    type: "dynamic-tool",
                    toolCallId: "summary",
                    toolName: "draft_petrinaut_experiment",
                    state: "output-available",
                    input: {},
                    output: {},
                  },
                ],
              },
            ],
            status: "ready",
          }}
          send={submitText}
        />,
      );

      await waitFor(() =>
        expect(drafts.get().drafts.get("summary")?.followUp).toBe(
          "unconfirmed",
        ),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Retry result summary" }),
      );
      await waitFor(() => expect(submitText).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(drafts.get().drafts.get("summary")?.followUp).not.toBe(
          "pending",
        ),
      );
      expect(drafts.get().drafts.get("summary")?.followUp).toBe("unconfirmed");
      expect(submitText.mock.calls[1]?.[0].messageId).toBe(
        submitText.mock.calls[0]?.[0].messageId,
      );
    },
  );

  it("keeps a summary unconfirmed when a retry after a remount answers not admitted", async () => {
    const definition = createReadableStore(makeDefinition());
    const drafts = editorDraftsFor(definition, "conversation");
    drafts.register({
      toolCallId: "summary",
      input: makeInput(),
      definition: makeDefinition(),
      prepared: null,
      invalid: null,
      dismissed: false,
      run: { phase: "finished", result: finishedResult },
    });
    const submitText = vi
      .fn<HostSend>()
      .mockResolvedValueOnce("unconfirmed")
      .mockResolvedValueOnce("not-admitted");
    const followUp = (
      <BrunchExperimentFollowUp
        owner="conversation"
        net={definition}
        context={{
          messages: [
            {
              id: "drafts",
              role: "assistant",
              parts: [
                {
                  type: "dynamic-tool",
                  toolCallId: "summary",
                  toolName: "draft_petrinaut_experiment",
                  state: "output-available",
                  input: {},
                  output: {},
                },
              ],
            },
          ],
          status: "ready",
        }}
        send={submitText}
      />
    );
    const first = render(followUp);

    await waitFor(() =>
      expect(drafts.get().drafts.get("summary")?.followUp).toBe("unconfirmed"),
    );
    // The editor's drafts outlive a remounted follow-up.
    first.unmount();
    render(followUp);
    fireEvent.click(
      screen.getByRole("button", { name: "Retry result summary" }),
    );
    await waitFor(() => expect(submitText).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(drafts.get().drafts.get("summary")?.followUp).not.toBe("pending"),
    );
    expect(drafts.get().drafts.get("summary")?.followUp).toBe("unconfirmed");
    expect(submitText.mock.calls[1]?.[0].messageId).toBe(
      submitText.mock.calls[0]?.[0].messageId,
    );
  });

  it("leaves another owner's unconfirmed summary alone, and resends it to its owner under the same messageId", async () => {
    const definition = createReadableStore(makeDefinition());
    const ownerA = JSON.stringify(["actor-a", false, "/a", "conversation"]);
    const drafts = editorDraftsFor(definition, ownerA);
    const draft = {
      input: makeInput(),
      definition: makeDefinition(),
      prepared: null,
      invalid: null,
      dismissed: false,
      run: { phase: "finished" as const, result: finishedResult },
    };
    drafts.register({ ...draft, toolCallId: "summary" });
    const sendA = vi.fn<HostSend>().mockResolvedValue("unconfirmed");
    const toolPart = (toolCallId: string) => ({
      type: "dynamic-tool" as const,
      toolCallId,
      toolName: "draft_petrinaut_experiment",
      state: "output-available" as const,
      input: {},
      output: {},
    });
    const messages = [
      {
        id: "drafts",
        role: "assistant" as const,
        parts: [toolPart("summary")],
      },
    ];
    const followUpOf = (owner: string, send: HostSend) => (
      <BrunchExperimentFollowUp
        owner={owner}
        net={definition}
        context={{ messages, status: "ready" }}
        send={send}
      />
    );
    const first = render(followUpOf(ownerA, sendA));
    await waitFor(() =>
      expect(drafts.get().drafts.get("summary")?.followUp).toBe("unconfirmed"),
    );
    first.unmount();

    // Each other owner of this editor, with the same tool call id in view,
    // neither sends A's results nor offers to retry them.
    for (const ownerB of [
      JSON.stringify(["actor-b", false, "/a", "conversation"]),
      JSON.stringify(["actor-a", true, "/a", "conversation"]),
      JSON.stringify(["actor-a", false, "/b", "conversation"]),
    ]) {
      const sendB = vi.fn<HostSend>().mockResolvedValue("admitted");
      const other = render(followUpOf(ownerB, sendB));
      expect(
        screen.queryByRole("button", { name: "Retry result summary" }),
      ).toBeNull();
      expect(sendB).not.toHaveBeenCalled();
      other.unmount();
    }

    // B's own finished run, under the same call id, sends under B's own id
    // and nothing of A's.
    const ownerB = JSON.stringify(["actor-b", false, "/a", "conversation"]);
    editorDraftsFor(definition, ownerB).register({
      ...draft,
      toolCallId: "summary",
    });
    const sendB = vi.fn<HostSend>().mockResolvedValue("admitted");
    const other = render(followUpOf(ownerB, sendB));
    await waitFor(() => expect(sendB).toHaveBeenCalledOnce());
    expect(sendB.mock.calls[0]?.[0].messageId).not.toBe(
      sendA.mock.calls[0]?.[0].messageId,
    );
    other.unmount();

    // A returns: its retry resends under the same messageId and text.
    const sendAgainA = vi.fn<HostSend>().mockResolvedValue("admitted");
    render(followUpOf(ownerA, sendAgainA));
    fireEvent.click(
      screen.getByRole("button", { name: "Retry result summary" }),
    );
    await waitFor(() => expect(sendAgainA).toHaveBeenCalledOnce());
    expect(sendAgainA.mock.calls[0]?.[0]).toMatchObject({
      messageId: sendA.mock.calls[0]?.[0].messageId,
      text: sendA.mock.calls[0]?.[0].text,
    });
    await waitFor(() =>
      expect(drafts.get().drafts.get("summary")?.followUp).toBe("sent"),
    );
  });

  it("keeps two conversations' drafts of one call id apart through draft, Run and results, and the first's pending retry unchanged", async () => {
    const definition = createReadableStore(makeDefinition());
    const ownerA = JSON.stringify(["actor", false, "/chat", "first"]);
    const ownerB = JSON.stringify(["actor", false, "/chat", "second"]);
    const resultB: PetrinautExperimentResult = {
      ...finishedResult,
      experimentId: "experiment_2",
      runsCompleted: 7,
    };
    const messages = [
      {
        id: "drafts",
        role: "assistant" as const,
        parts: [
          {
            type: "dynamic-tool" as const,
            toolCallId: "draft",
            toolName: "draft_petrinaut_experiment",
            state: "output-available" as const,
            input: {},
            output: {},
          },
        ],
      },
    ];
    const followUpFor = (owner: string, send: HostSend) => (
      <BrunchExperimentFollowUp
        owner={owner}
        net={definition}
        context={{ messages, status: "ready" }}
        send={send}
      />
    );

    // The first conversation drafts, runs, and its results stay unconfirmed.
    const first = renderWidget({
      input: makeInput(),
      toolCallId: "draft",
      state: awaiting,
      definition,
      runExperiment: vi.fn().mockResolvedValue(finishedResult),
      owner: ownerA,
    });
    await waitFor(() => expect(first.submit).toHaveBeenCalledOnce());
    fireEvent.click(
      within(first.container).getByRole("button", { name: "Run" }),
    );
    await within(first.container).findByText(
      "Finished",
      {},
      { timeout: checkedRunStartTimeout },
    );
    const sendA = vi.fn<HostSend>().mockResolvedValue("unconfirmed");
    const followUpA = render(followUpFor(ownerA, sendA));
    await within(followUpA.container).findByRole("button", {
      name: "Retry result summary",
    });
    expect(sendA).toHaveBeenCalledOnce();
    followUpA.unmount();
    first.unmount();

    // The second conversation issues the same call id: its own draft, run
    // and results, under its own delivery identity.
    const runB = vi.fn().mockResolvedValue(resultB);
    const second = renderWidget({
      input: makeInput(),
      toolCallId: "draft",
      state: awaiting,
      definition,
      runExperiment: runB,
      owner: ownerB,
    });
    await waitFor(() => expect(second.submit).toHaveBeenCalledOnce());
    expect(second.submit.mock.calls[0]?.[0]).toMatchObject({
      status: "drafted",
    });
    fireEvent.click(
      within(second.container).getByRole("button", { name: "Run" }),
    );
    await within(second.container).findByText(
      "Finished",
      {},
      { timeout: checkedRunStartTimeout },
    );
    expect(runB).toHaveBeenCalledOnce();
    const sendB = vi.fn<HostSend>().mockResolvedValue("admitted");
    const followUpB = render(followUpFor(ownerB, sendB));
    await waitFor(() => expect(sendB).toHaveBeenCalledOnce());
    expect(sendB.mock.calls[0]?.[0].text).toContain(JSON.stringify(resultB));
    expect(sendB.mock.calls[0]?.[0].messageId).not.toBe(
      sendA.mock.calls[0]?.[0].messageId,
    );
    expect(
      within(followUpB.container).queryByRole("button", {
        name: "Retry result summary",
      }),
    ).toBeNull();
    followUpB.unmount();
    second.unmount();

    // Back in the first conversation, its retry is as it was.
    const sendAgainA = vi.fn<HostSend>().mockResolvedValue("admitted");
    render(followUpFor(ownerA, sendAgainA));
    fireEvent.click(
      await screen.findByRole("button", { name: "Retry result summary" }),
    );
    await waitFor(() => expect(sendAgainA).toHaveBeenCalledOnce());
    expect(sendAgainA.mock.calls[0]?.[0]).toMatchObject({
      messageId: sendA.mock.calls[0]?.[0].messageId,
      text: sendA.mock.calls[0]?.[0].text,
    });
    expect(sendAgainA.mock.calls[0]?.[0].text).toContain(
      JSON.stringify(finishedResult),
    );
  });

  it.each(["simulate", "optimize"] as const)(
    "shows a %s run failure from the host",
    async (mode) => {
      const runExperiment = vi.fn(() =>
        Promise.reject(new Error("Compilation failed")),
      );
      const { submit } = renderWidget({
        input: makeInput(
          makeRequest(
            mode === "simulate"
              ? {
                  execution: { mode },
                  scenarioParameterValues: {
                    agents: { mode: "fixed", value: 4 },
                  },
                }
              : {},
          ),
        ),
        toolCallId: "call_draft_fail",
        state: awaiting,
        definition: createReadableStore(makeDefinition()),
        runExperiment,
      });
      await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByRole("button", { name: "Run" }));

      await waitFor(
        () => expect(screen.getByRole("status").textContent).toBe("Failed"),
        { timeout: checkedRunStartTimeout },
      );
      expect(screen.getByRole("status").textContent).toBe("Failed");
      expect(screen.getByText("Compilation failed")).toBeTruthy();
    },
  );

  it.each(["simulate", "optimize"] as const)(
    "retains %s execution state across remount and presents cancellation without another tool output",
    async (mode) => {
      const completion = Promise.withResolvers<PetrinautExperimentResult>();
      let reportProgress:
        | ((progress: PetrinautExperimentProgress) => void)
        | undefined;
      let signal: AbortSignalLike | undefined;
      const runExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>(
        (_request, options) => {
          reportProgress = options?.onProgress;
          signal = options?.signal;
          return completion.promise;
        },
      );
      const props = {
        input: makeInput(
          makeRequest(
            mode === "simulate"
              ? {
                  execution: { mode },
                  scenarioParameterValues: {
                    agents: { mode: "fixed", value: 4 },
                  },
                }
              : {},
          ),
        ),
        toolCallId: "remounted-run",
        state: awaiting,
        definition: createReadableStore(makeDefinition()),
        runExperiment,
      };
      const first = renderWidget(props);
      await waitFor(() => expect(first.submit).toHaveBeenCalledTimes(1));
      expect(
        screen.queryByRole("region", {
          name: "Experiment: Staffing under peak demand",
        }),
      ).toBeNull();
      expect(runExperiment).not.toHaveBeenCalled();
      const runButton = screen.getByRole("button", { name: "Run" });
      act(() => {
        runButton.click();
        runButton.click();
      });
      // The run starts once the check has loaded, still only once.
      await waitFor(() => expect(runExperiment).toHaveBeenCalledTimes(1), {
        timeout: checkedRunStartTimeout,
      });
      expect(screen.getByRole("status").textContent).toBe("Validating");
      act(() =>
        reportProgress?.({
          experimentId: "experiment_1",
          name: "Staffing under peak demand",
          phase: mode === "simulate" ? "running" : "refining",
          runsCompleted: 7,
          runsTarget: 20,
        }),
      );
      first.unmount();
      const remounted = renderWidget({ ...props, state: submitted });
      expect(screen.getByRole("status").textContent).toBe(
        mode === "simulate" ? "Running" : "Refining",
      );
      const kind = screen.getByText(
        mode === "simulate" ? "Simulation" : "Optimization",
      );
      expect(
        screen.getByText("Staffing under peak demand").nextElementSibling,
      ).toBe(kind.parentElement);
      expect(
        screen.queryByRole("region", { name: "Drafted experiment" }),
      ).toBeNull();
      expect(
        screen.getByRole("progressbar").getAttribute("aria-valuenow"),
      ).toBe("7");
      expect(
        screen.queryByRole("button", { name: /View experiment/u }),
      ).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(signal?.aborted).toBe(true);
      await act(async () =>
        completion.resolve({
          ...finishedResult,
          status: "cancelled",
          runsCompleted: 7,
        }),
      );
      expect(screen.getByRole("status").textContent).toBe("Cancelled");
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
      expect(runExperiment).toHaveBeenCalledTimes(1);
      expect(first.submit).toHaveBeenCalledTimes(1);
      expect(remounted.submit).not.toHaveBeenCalled();
    },
  );

  it("requires fresh approval for each model change in simulation-only requests", async () => {
    const runExperiment = vi.fn(() => Promise.resolve(finishedResult));
    const definition = createReadableStore(makeDefinition());
    const { submit } = renderWidget({
      input: makeInput(
        makeRequest({
          execution: { mode: "simulate" },
          scenarioParameterValues: { agents: { mode: "fixed", value: 4 } },
        }),
      ),
      toolCallId: "simulation-stale",
      state: awaiting,
      definition,
      runExperiment,
    });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const changed = makeDefinition();
    changed.scenarios![0]!.initialState = {
      type: "per_place",
      content: { queue: "3" },
    };
    act(() => definition.set(changed));
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(runExperiment).not.toHaveBeenCalled();
    expect(screen.getByText(/Before:.*initialState/su).textContent).toContain(
      '"queue": "3"',
    );

    const changedAgain = structuredClone(changed);
    changedAgain.scenarios![0]!.initialState = {
      type: "per_place",
      content: { queue: "7" },
    };
    act(() => definition.set(changedAgain));
    fireEvent.click(
      screen.getByRole("button", { name: "Accept current model" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Run against current model" }),
    );
    expect(runExperiment).not.toHaveBeenCalled();
    expect(screen.getByText(/Before:.*initialState/su).textContent).toContain(
      '"queue": "7"',
    );

    const accept = screen.getByRole("button", {
      name: "Accept current model",
    });
    act(() => {
      accept.click();
      accept.click();
    });
    expect(runExperiment).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Run against current model" }),
    );
    await waitFor(() => expect(runExperiment).toHaveBeenCalledTimes(1), {
      timeout: checkedRunStartTimeout,
    });
  });

  it("requires a separate acknowledgement before running a changed model", async () => {
    const runExperiment = vi.fn(() => Promise.resolve(finishedResult));
    const definition = createReadableStore(makeDefinition());
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "call_draft_stale",
      state: awaiting,
      definition,
      runExperiment,
    });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

    const changed = makeDefinition();
    changed.metrics![0]!.expression = "2";
    act(() => definition.set(changed));

    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    expect(screen.getByRole("status").textContent).toContain(
      "The model changed since this was drafted",
    );
    expect(runExperiment).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Accept current model" }),
    );
    const runReviewed = screen.getByRole("button", {
      name: "Run against current model",
    });

    fireEvent.click(runReviewed);
    await waitFor(() => expect(runExperiment).toHaveBeenCalledTimes(1), {
      timeout: checkedRunStartTimeout,
    });
  });

  it("refuses to run when the current model no longer prepares", async () => {
    const runExperiment = vi.fn();
    const definition = createReadableStore(makeDefinition());
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "call_draft_gone",
      state: awaiting,
      definition,
      runExperiment,
    });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

    const changed = makeDefinition();
    changed.scenarios = [];
    act(() => definition.set(changed));

    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    expect(screen.getByRole("alert").textContent).toBe(
      `Scenario "${toPetrinautId("scenario__peak_demand")}" does not exist`,
    );
    expect(runExperiment).not.toHaveBeenCalled();
  });

  it("hides actions after Dismiss", async () => {
    const runExperiment = vi.fn();
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "call_draft_dismiss",
      state: awaiting,
      definition: createReadableStore(makeDefinition()),
      runExperiment,
    });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(heading()).toEqual(["Dismissed"]);
    expect(screen.getByText("Staffing under peak demand")).toBeTruthy();
    expect(screen.getByText("Metrics")).toBeTruthy();
    expect(screen.getByText("Declared")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
    expect(runExperiment).not.toHaveBeenCalled();
  });

  it("marks a reloaded, already-submitted card as not retained and offers no Run", () => {
    const runExperiment = vi.fn();
    const { submit } = renderWidget({
      input: makeInput(),
      toolCallId: "call_draft_reloaded",
      state: submitted,
      definition: createReadableStore(makeDefinition()),
      runExperiment,
    });

    expect(submit).not.toHaveBeenCalled();
    expect(heading()).toEqual(["Not retained in this editor"]);
    expect(screen.getByText(/draft is from an earlier session/u)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
  });

  it("does not revive dismissed drafts on remount or share them with another editor", async () => {
    const runExperiment = vi.fn();
    const definition = createReadableStore(makeDefinition());
    const props = {
      input: makeInput(),
      toolCallId: "same-call",
      state: awaiting,
      definition,
      runExperiment,
    };
    const first = renderWidget(props);
    await waitFor(() => expect(first.submit).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    first.unmount();
    const remounted = renderWidget(props);
    await waitFor(() => expect(remounted.submit).toHaveBeenCalledTimes(1));
    expect(heading()).toEqual(["Dismissed"]);
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();

    const otherEditor = renderWidget({
      ...props,
      definition: createReadableStore(makeDefinition()),
    });
    await waitFor(() => expect(otherEditor.submit).toHaveBeenCalledTimes(1));
    expect(heading()).toEqual([
      "Dismissed",
      "Drafted — not run · not saved with the document",
    ]);
    expect(screen.getAllByRole("button", { name: "Run" })).toHaveLength(1);
  });
});
