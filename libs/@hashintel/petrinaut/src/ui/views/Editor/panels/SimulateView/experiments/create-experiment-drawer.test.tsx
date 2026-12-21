/**
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { use, useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PortalContainerContext } from "@hashintel/ds-components";
import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  DiagnosticSeverity,
  getConstraintDocumentUri,
} from "@hashintel/petrinaut-core";
import { compileHirArtifacts } from "@hashintel/petrinaut-core/hir";

import { ExperimentsActionsContext } from "../../../../../../react/experiments/context";
import { LanguageClientContext } from "../../../../../../react/lsp/context";
import { PetrinautOptimizationContext } from "../../../../../../react/optimization-context";
import { OptimizationsContext } from "../../../../../../react/optimizations/context";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import {
  defaultUserSettings,
  UserSettingsContext,
} from "../../../../../../react/state/user-settings-context";
import { CreateExperimentDrawer } from "./create-experiment-drawer";
import {
  ExperimentSetupsContext,
  type ExperimentReturn,
  type ExperimentSetup,
  type ExperimentSetupsValue,
} from "./experiment-setups";
import {
  makeExperiment,
  sirSdcpnContextValue,
} from "./experiments-story-fixtures";

import type {
  CreateExperimentInput,
  ExperimentRecord,
} from "../../../../../../react/experiments/context";
import type { LanguageClientContextValue } from "../../../../../../react/lsp/context";
import type { OptimizationsContextValue } from "../../../../../../react/optimizations/context";
import type {
  EditorContextValue,
  SimulateDrawerState,
} from "../../../../../../react/state/editor-context";
import type { SDCPNContextValue } from "../../../../../../react/state/sdcpn-context";
import type { UserSettingsContextValue } from "../../../../../../react/state/user-settings-context";
import type {
  ConstraintSource,
  LowerConstraintResult,
  Scenario,
  SDCPN,
} from "@hashintel/petrinaut-core";
import type {
  PetrinautConnectedOptimization,
  PetrinautOptimization,
  PetrinautOptimizationSource,
} from "@hashintel/petrinaut-core/optimization";
import type { ConstraintSessionParams } from "@hashintel/petrinaut-core/workers/lsp";
import type { ReactNode } from "react";

// The drawer saves scenarios through the mutations hook, which needs the
// Petrinaut instance; the test records the calls instead.
const mutations = vi.hoisted(() => ({
  addScenario: vi.fn(),
}));
vi.mock("../../../../../../react/hooks/use-petrinaut-mutations", () => ({
  usePetrinautMutations: () => mutations,
}));

vi.mock("../../../../../monaco/code-editor", () => ({
  CodeEditor: ({
    onChange,
    value,
    options,
    singleLine,
  }: {
    onChange: (value: string) => void;
    value: string;
    options?: { readOnly?: boolean; scrollbar?: { vertical?: string } };
    singleLine?: boolean;
  }) => {
    const changeHandlerRef = useRef(onChange);
    const previousValueRef = useRef(value);

    // Monaco's read-only value sync emits through the previous change listener.
    useEffect(() => {
      if (options?.readOnly && previousValueRef.current !== value) {
        changeHandlerRef.current(value);
      }
      previousValueRef.current = value;
    }, [value, options?.readOnly]);
    useEffect(() => {
      changeHandlerRef.current = onChange;
    }, [onChange]);

    return (
      <textarea
        aria-label="Metric code"
        data-single-line={singleLine}
        data-vertical-scrollbar={options?.scrollbar?.vertical}
        value={value}
        readOnly={options?.readOnly}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  },
}));

vi.mock("@hashintel/ds-components", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hashintel/ds-components")>();
  // The real Drawer portals its body somewhere testing-library cannot reach from
  // this tree; the parts under test are plain children of it.
  const Drawer = Object.assign(
    ({ children }: { children: ReactNode }) => <div>{children}</div>,
    {
      Header: () => null,
      Body: ({ children }: { children: ReactNode }) => <div>{children}</div>,
      Footer: ({
        actions,
        secondaryActions,
      }: {
        actions?: ReactNode;
        secondaryActions?: ReactNode;
      }) => (
        <div>
          {secondaryActions}
          {actions}
        </div>
      ),
    },
  );

  // The real Select is an Ark menu jsdom cannot drive; a native select with
  // the same items lets a test change the scenario, the metric kind or the
  // objective's metric. The segmented control comes from the shared stubs.
  const Select = ({
    "aria-label": ariaLabel,
    disabled,
    items,
    onChange,
    placeholder,
    value,
  }: {
    "aria-label"?: string;
    disabled?: boolean;
    items: readonly (
      | { value: string; text: string }
      | { items: readonly { value: string; text: string }[] }
    )[];
    onChange: (value: string) => void;
    placeholder?: string;
    value: string | null | undefined;
  }) => (
    <select
      aria-label={ariaLabel}
      disabled={disabled}
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value)}
    >
      {value == null ? <option value="">{placeholder ?? ""}</option> : null}
      {items
        .flatMap((item) => ("items" in item ? item.items : [item]))
        .map((item) => (
          <option key={item.value} value={item.value}>
            {item.text}
          </option>
        ))}
    </select>
  );
  const { SegmentedControl } = await import("../shared/ds-control-stubs");

  return { ...actual, Drawer, Select, SegmentedControl };
});

/**
 * A language client that compiles for real, so the GPU analysis sees the same HIR
 * the app would. A stub returning empty artifacts would make every net look
 * lambda-free, which is exactly the case the analysis treats most leniently.
 */
function makeLanguageClient(): LanguageClientContextValue {
  return {
    requestDiagnostics: vi.fn(() =>
      Promise.resolve({ byUri: new Map(), total: 0, errorCount: 0 }),
    ),
    diagnostics: { byUri: new Map(), total: 0, errorCount: 0 },
    diagnosticsByUri: new Map(),
    totalDiagnosticsCount: 0,
    errorDiagnosticsCount: 0,
    notifyDocumentChanged: vi.fn(),
    requestCompletion: vi.fn(() =>
      Promise.resolve({ isIncomplete: false, items: [] }),
    ),
    requestHover: vi.fn(() => Promise.resolve(null)),
    requestSignatureHelp: vi.fn(() => Promise.resolve(null)),
    requestConstraint: vi.fn(() =>
      Promise.resolve({
        ok: false as const,
        diagnostics: [],
      }),
    ),
    requestScenarioHir: vi.fn(() =>
      Promise.resolve({
        version: 1 as const,
        parameterOverrides: {},
        placeExpressions: {},
      }),
    ),
    requestHirArtifacts: vi.fn((sdcpn: SDCPN, extensions, options) =>
      Promise.resolve(compileHirArtifacts(sdcpn, extensions, options)),
    ),
    initializeMetricSession: vi.fn(),
    updateMetricSession: vi.fn(),
    killMetricSession: vi.fn(),
    requestFormatExpression: vi.fn(() => Promise.resolve(null)),
    initializeAdHocSession: vi.fn(),
    updateAdHocSession: vi.fn(),
    killAdHocSession: vi.fn(),
    initializeConstraintSession: vi.fn(),
    updateConstraintSession: vi.fn(),
    killConstraintSession: vi.fn(),
  };
}

/** What the real provider resolves: the record it created, selected by nobody yet. */
const createdExperiment = (id: string): Promise<ExperimentRecord> =>
  Promise.resolve(makeExperiment(0, { id }));

/** The SIR net with one scenario exposing a numeric parameter, so the form
 * renders a parameter row. */
const sweptScenario: Scenario = {
  id: "scenario-swept",
  name: "Swept",
  scenarioParameters: [
    { identifier: "transmission_rate", type: "real", default: 0.3 },
  ],
  parameterOverrides: {},
  initialState: { type: "per_place", content: {} },
};

/**
 * What the real provider resolves for a sweep of the swept scenario: the
 * record keeps the scenario it compiled, its axis and the input's metrics,
 * which is all a study needs to start from it.
 */
const createdSweep = (
  input: CreateExperimentInput,
  id: string,
): Promise<ExperimentRecord> =>
  Promise.resolve(
    makeExperiment(0, {
      id,
      name: input.name,
      scenarioId: sweptScenario.id,
      scenario: sweptScenario,
      seed: input.seed,
      dt: input.dt,
      maxTime: input.maxTime,
      metricSpecs: input.metricSpecs,
      parameterAxes: [
        {
          identifier: "transmission_rate",
          min: 0.15,
          max: 0.45,
          stepCount: 50,
          integer: false,
        },
      ],
    }),
  );

const TestProviders = ({
  sdcpnContextValue = sirSdcpnContextValue,
  createExperiment = () => createdExperiment("experiment-test"),
  removeExperiment = () => {},
  setSelectedExperimentId = () => {},
  createOptimization = () => Promise.resolve("study-test"),
  languageClient,
  optimizationSource = null,
  simulateDrawer,
  navigateTo,
  setLeftSidebarOpen,
  setups,
  userSettings,
}: {
  sdcpnContextValue?: SDCPNContextValue;
  /** The drawer state that opened the drawer; closed by default. */
  simulateDrawer?: SimulateDrawerState;
  /** Records where the drawer's shortcuts navigate. */
  navigateTo?: EditorContextValue["navigateTo"];
  /** Records the drawer opening the left sidebar. */
  setLeftSidebarOpen?: EditorContextValue["setLeftSidebarOpen"];
  /** The session's experiment set-ups and saved flags. */
  setups?: Partial<ExperimentSetupsValue>;
  /** Records the user-settings actions the drawer's shortcuts call. */
  userSettings?: Partial<UserSettingsContextValue>;
  createExperiment?: (
    input: CreateExperimentInput,
  ) => Promise<ExperimentRecord>;
  removeExperiment?: (experimentId: string) => void;
  setSelectedExperimentId?: (experimentId: string | null) => void;
  createOptimization?: OptimizationsContextValue["createOptimization"];
  languageClient?: LanguageClientContextValue;
  /** The host's optimizer. */
  optimizationSource?: PetrinautOptimizationSource | null;
}) => {
  const portalContainerRef = useRef<HTMLDivElement>(null);
  const editor = use(EditorContext);
  const setupsValue: ExperimentSetupsValue = {
    setups: new Map(),
    recordSetup: () => {},
    savedExperimentIds: new Set(),
    saveResults: () => {},
    pendingReturn: null,
    setPendingReturn: () => {},
    ...setups,
  };
  const settings: UserSettingsContextValue = {
    ...defaultUserSettings,
    setShowAnimations: () => {},
    setKeepPanelsMounted: () => {},
    setCompactNodes: () => {},
    setEnableExperimentalIconPack: () => {},
    setEnableAutomaticArcConnections: () => {},
    setArcRendering: () => {},
    setCursorMode: () => {},
    setIsLeftSidebarOpen: () => {},
    setLeftSidebarEditTab: () => {},
    setLeftSidebarWidth: () => {},
    setPropertiesPanelWidth: () => {},
    setIsBottomPanelOpen: () => {},
    setBottomPanelHeight: () => {},
    setActiveBottomPanelTab: () => {},
    setTimelineChartType: () => {},
    setShowMinimap: () => {},
    setHighlightOnHover: () => {},
    setSnapToGrid: () => {},
    setPartialSelection: () => {},
    setEnableNetComponents: () => {},
    setShowCompilationOutput: () => {},
    setCanvasViewport: () => {},
    setPluginEnabled: () => {},
    updateSubViewSection: () => {},
    ...userSettings,
  };

  return (
    <PortalContainerContext value={portalContainerRef}>
      <LanguageClientContext value={languageClient ?? makeLanguageClient()}>
        <ExperimentsActionsContext
          value={{
            setSelectedExperimentId,
            createExperiment,
            cancelExperiment: () => {},
            removeExperiment,
            setSweepSelection: () => {},
            navigateSweep: () => Promise.resolve(null),
          }}
        >
          <OptimizationsContext
            value={{
              optimizations: [],
              optimizationUnavailableReason: null,
              createOptimization,
              cancelOptimization: () => {},
              removeOptimization: () => {},
            }}
          >
            <SDCPNContext value={sdcpnContextValue}>
              <UserSettingsContext value={settings}>
                <PetrinautOptimizationContext value={optimizationSource}>
                  <EditorContext
                    value={{
                      ...editor,
                      simulateDrawer: simulateDrawer ?? editor.simulateDrawer,
                      navigateTo: navigateTo ?? editor.navigateTo,
                      setLeftSidebarOpen:
                        setLeftSidebarOpen ?? editor.setLeftSidebarOpen,
                    }}
                  >
                    <ExperimentSetupsContext value={setupsValue}>
                      <div ref={portalContainerRef} />
                      <CreateExperimentDrawer open onClose={() => {}} />
                    </ExperimentSetupsContext>
                  </EditorContext>
                </PetrinautOptimizationContext>
              </UserSettingsContext>
            </SDCPNContext>
          </OptimizationsContext>
        </ExperimentsActionsContext>
      </LanguageClientContext>
    </PortalContainerContext>
  );
};

/** A coloured net with a `string` attribute, which the GPU refuses. (A
 * missing capacity no longer refuses — the backend derives one by probing.) */
const colouredContextValue: SDCPNContextValue = {
  ...sirSdcpnContextValue,
  petriNetDefinition: {
    ...sirSdcpnContextValue.petriNetDefinition,
    types: [
      {
        id: "type__batch",
        name: "Batch",
        iconSlug: "circle",
        displayColor: "#ff8800",
        elements: [{ elementId: "el__tag", name: "tag", type: "string" }],
      },
    ],
    places: sirSdcpnContextValue.petriNetDefinition.places.map((place, index) =>
      index === 0 ? { ...place, colorId: "type__batch" } : place,
    ),
  },
  extensions: DEFAULT_PETRINAUT_EXTENSIONS,
};

const sweptContextValue: SDCPNContextValue = {
  ...sirSdcpnContextValue,
  petriNetDefinition: {
    ...sirSdcpnContextValue.petriNetDefinition,
    scenarios: [sweptScenario],
  },
};

/** The swept scenario with a second numeric parameter, so two toggles can flip. */
const twoParametersContextValue: SDCPNContextValue = {
  ...sweptContextValue,
  petriNetDefinition: {
    ...sweptContextValue.petriNetDefinition,
    scenarios: [
      {
        ...sweptScenario,
        scenarioParameters: [
          ...sweptScenario.scenarioParameters,
          { identifier: "recovery_days", type: "integer", default: 7 },
        ],
      },
    ],
  },
};

/** A connected source that never runs: the drawer only asks what kind it is. */
const connectedSource: PetrinautConnectedOptimization = {
  kind: "connected",
  connect: () => {
    throw new Error("The test's optimizer is never connected");
  },
};

/** A remote capability: studies run elsewhere, so nothing here can evaluate a sweep. */
const remoteSource: PetrinautOptimization = {
  createOptimizationRun: () => Promise.resolve({ runId: "run-test" }),
  async *attachOptimizationRun() {
    yield { type: "started", requestedTrials: 1, seq: 1 };
  },
  cancelOptimizationRun: () => Promise.resolve(),
};

/** The SIR net with one saved scenario exposing nothing, so the run form has no rows. */
const unparameterizedContextValue: SDCPNContextValue = {
  ...sirSdcpnContextValue,
  petriNetDefinition: {
    ...sirSdcpnContextValue.petriNetDefinition,
    scenarios: [
      {
        id: "scenario-fixed",
        name: "Fixed",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      },
    ],
  },
};

beforeEach(() => {
  class ObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ObserverStub);
  vi.stubGlobal("IntersectionObserver", ObserverStub);
  // `isWebGpuAvailable()` only reads `navigator.gpu`, so a bare object is enough —
  // and spreading the real Navigator would drop its prototype.
  vi.stubGlobal("navigator", { gpu: {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** The Backend field: the CPU/GPU labels with the toggle between them. */
const findGpuRow = (): HTMLElement | null =>
  document.querySelector<HTMLElement>("[data-backend-state]");

/**
 * `pending` until the analysis lands, then `available` or `unavailable`.
 *
 * Both `pending` and `unavailable` disable the toggle, so asserting on
 * `disabled` alone cannot tell a slow answer from a negative one.
 */
const backendState = (): string | null =>
  findGpuRow()?.getAttribute("data-backend-state") ?? null;

/** The toggle between the two labels, so its state can be asserted. */
const findGpuControl = (): HTMLInputElement =>
  findGpuRow()!.querySelector<HTMLInputElement>("input[type='checkbox']")!;

/** Whichever side label is currently marked as selected. */
const selectedSideLabel = (): string | null =>
  findGpuRow()!.querySelector("[data-selected='true']")?.textContent ?? null;

describe("CreateExperimentDrawer GPU switch", () => {
  it("is absent when the browser has no WebGPU support", () => {
    vi.stubGlobal("navigator", {});
    render(<TestProviders />);

    expect(document.querySelector("[data-backend-state]")).toBeNull();
    expect(screen.queryByText("GPU")).toBeNull();
  });

  it("offers the switch for a net the GPU can run", async () => {
    render(<TestProviders />);

    // The analysis is asynchronous, and the toggle is disabled until it lands —
    // the same state as unavailable, which is why the row publishes which it is.
    expect(backendState()).toBe("pending");
    expect(findGpuControl().disabled).toBe(true);

    await waitFor(() => {
      expect(backendState()).toBe("available");
    });

    expect(findGpuControl().disabled).toBe(false);
    // Defaults to the CPU side, and the labels say which side that is.
    expect(selectedSideLabel()).toBe("CPU");
  });

  it("greys the switch out and explains why when the net cannot run", async () => {
    render(<TestProviders sdcpnContextValue={colouredContextValue} />);

    await waitFor(() => {
      expect(backendState()).toBe("unavailable");
    });

    expect(findGpuControl().disabled).toBe(true);
    // Disabled means it cannot leave the CPU side.
    expect(selectedSideLabel()).toBe("CPU");

    // The reason itself rides on a tooltip, which Ark mounts lazily on hover
    // through a pointer state machine jsdom cannot drive faithfully — asserting
    // on it here would test Ark, flakily. What the reason *says* is covered by
    // `summarizeGpuUnavailability` in petrinaut-core, and the same
    // `Tooltip content={...}` pattern carries the backend badge's explanation in
    // the experiment drawer. Untested here: that this particular instance is
    // wired to that particular string.
  });

  it("turns the switch back off if the net stops being eligible", async () => {
    // The submitted backend and the switch's own state read the same derived
    // value, so a net edited into ineligibility after the switch was flipped
    // cannot leave a GPU experiment queued behind a switch that looks off.
    const { rerender } = render(<TestProviders />);

    await waitFor(() => {
      expect(backendState()).toBe("available");
    });

    fireEvent.click(findGpuControl());
    await waitFor(() => {
      expect(findGpuControl().checked).toBe(true);
    });
    expect(selectedSideLabel()).toBe("GPU");

    rerender(<TestProviders sdcpnContextValue={colouredContextValue} />);

    await waitFor(() => {
      expect(backendState()).toBe("unavailable");
    });
    expect(findGpuControl().disabled).toBe(true);
  });

  it("keeps the switch off by default even for an eligible net", async () => {
    render(<TestProviders />);

    await waitFor(() => {
      expect(backendState()).toBe("available");
    });

    expect(findGpuControl().disabled).toBe(false);
    expect(findGpuControl().checked).toBe(false);
    expect(selectedSideLabel()).toBe("CPU");
  });
});

type ModeLabel = "Standard" | "Parameter sweep" | "Optimisation";

/**
 * Chooses the drawer's experiment mode: Monte Carlo, or Parameters search
 * with its search method (Fixed sweep or Algorithmic).
 */
const chooseMode = (label: ModeLabel) => {
  if (label === "Standard") {
    fireEvent.click(screen.getByRole("button", { name: "Evaluate" }));
    return;
  }
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.change(screen.getByLabelText("Search method"), {
    target: { value: label === "Parameter sweep" ? "sweep" : "optimized" },
  });
};

const modeChosen = (label: ModeLabel): boolean => {
  const kind = label === "Standard" ? "Evaluate" : "Search";
  if (
    screen.getByRole("button", { name: kind }).getAttribute("aria-pressed") !==
    "true"
  ) {
    return false;
  }
  if (label === "Standard") {
    return true;
  }
  const method = screen.getByLabelText<HTMLSelectElement>("Search method");
  return method.value === (label === "Parameter sweep" ? "sweep" : "optimized");
};

describe("CreateExperimentDrawer value sources", () => {
  it("gives a Variable as a number or a distribution, with custom code as a toggle", async () => {
    render(<TestProviders sdcpnContextValue={sweptContextValue} />);

    const how = await screen.findByLabelText("How transmission_rate is given");
    expect(
      Array.from((how as HTMLSelectElement).options).map(
        (option) => option.text,
      ),
    ).toEqual(["Number", "Distribution"]);
    fireEvent.change(how, { target: { value: "distribution" } });
    expect(
      await screen.findByLabelText("Distribution of transmission_rate"),
    ).toBeTruthy();
    expect(document.querySelector("[data-distribution-editor]")).not.toBeNull();
    expect(
      screen.getByRole("img", { name: "Density of transmission_rate" }),
    ).toBeTruthy();
    expect(screen.getByTitle(/^X ~ N\(μ = /)).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Custom code for transmission_rate"));
    await waitFor(() =>
      expect(document.querySelector("[data-value-code]")).not.toBeNull(),
    );
    expect(document.querySelector("[data-distribution-editor]")).toBeNull();
    expect(screen.getByTitle("X ~ custom code")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("How transmission_rate is given"), {
      target: { value: "number" },
    });
    expect(document.querySelector("[data-value-source-row]")).toBeNull();
  });
});

describe("CreateExperimentDrawer parameter sweeps", () => {
  it("offers no tick box under Evaluate and a Search box under Search", async () => {
    render(<TestProviders sdcpnContextValue={sweptContextValue} />);

    expect(
      (await screen.findByRole("button", { name: "Evaluate" })).getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");
    expect(
      screen.queryByRole("checkbox", { name: "Search transmission_rate" }),
    ).toBeNull();

    chooseMode("Parameter sweep");
    expect(
      await screen.findByRole("checkbox", { name: "Search transmission_rate" }),
    ).toBeInstanceOf(HTMLElement);
  });

  it("reads Search on the tick box for a remote-only optimizer", async () => {
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={remoteSource}
      />,
    );

    await screen.findByRole("button", { name: "Evaluate" });
    chooseMode("Parameter sweep");
    expect(
      await screen.findByRole("checkbox", { name: "Search transmission_rate" }),
    ).toBeInstanceOf(HTMLElement);
  });

  it("reads Search on the tick box under the Algorithmic search method", async () => {
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={connectedSource}
      />,
    );

    await screen.findByRole("button", { name: "Evaluate" });
    chooseMode("Parameter sweep");
    expect(
      await screen.findByRole("checkbox", { name: "Search transmission_rate" }),
    ).toBeInstanceOf(HTMLElement);

    chooseMode("Optimisation");
    expect(
      await screen.findByRole("checkbox", {
        name: "Search transmission_rate",
      }),
    ).toBeInstanceOf(HTMLElement);
  });

  it("shows the range inputs once a box is ticked and keeps the word on a second box", async () => {
    render(
      <TestProviders
        sdcpnContextValue={twoParametersContextValue}
        optimizationSource={connectedSource}
      />,
    );

    await screen.findByRole("button", { name: "Evaluate" });
    chooseMode("Parameter sweep");
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Search transmission_rate" }),
    );
    expect(
      await screen.findByLabelText("Min of transmission_rate"),
    ).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText("Max of transmission_rate")).toBeInstanceOf(
      HTMLInputElement,
    );
    expect(screen.queryByLabelText("Min of recovery_days")).toBeNull();

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Search recovery_days" }),
    );
    expect(await screen.findByLabelText("Min of recovery_days")).toBeInstanceOf(
      HTMLInputElement,
    );
    // Two parameter boxes; the Initial states' place counts carry their
    // own "Search <place> count" boxes under the same word.
    expect(
      screen.getAllByRole("checkbox", { name: /^Search (?!.* count$)/ }),
    ).toHaveLength(2);
    expect(
      screen.getAllByRole("checkbox", { name: /^Search .* count$/ }).length,
    ).toBeGreaterThan(0);
  });

  it("ranges a saved scenario's initial count from its tick box and names it in the summary", async () => {
    render(
      <TestProviders
        sdcpnContextValue={twoParametersContextValue}
        optimizationSource={connectedSource}
      />,
    );

    await screen.findByRole("button", { name: "Evaluate" });
    chooseMode("Optimisation");
    // The Initial states materialize asynchronously; their boxes arrive
    // once the scenario compiles.
    const boxes = await screen.findAllByRole("checkbox", {
      name: /^Search .* count$/,
    });
    expect(boxes.length).toBeGreaterThan(0);
    fireEvent.click(boxes[0]!);

    // The count cell gives way to min / max / scale, and the summary lists
    // the count like a swept parameter.
    const max = await screen.findByLabelText(/^Max of .* count$/);
    expect(max).toBeInstanceOf(HTMLInputElement);
    // The shared stub renders the scale control's items as buttons.
    expect(screen.getByRole("button", { name: "Log" })).toBeTruthy();
    expect(
      await screen.findByText(/count swept over its interval/),
    ).toBeTruthy();
    fireEvent.change(max, { target: { value: "25" } });
    expect((max as HTMLInputElement).value).toBe("25");

    // An empty bound reports in the summary, as a parameter's does.
    fireEvent.change(max, { target: { value: "" } });
    expect(
      await screen.findByText(/range min and max must be finite numbers/),
    ).toBeTruthy();

    // Unticking puts the count back.
    fireEvent.click(
      screen.getAllByRole("checkbox", { name: /^Search .* count$/ })[0]!,
    );
    await waitFor(() =>
      expect(screen.queryByLabelText(/^Max of .* count$/)).toBeNull(),
    );
  });

  it("tells a saved scenario without parameters apart from an empty form", async () => {
    render(<TestProviders sdcpnContextValue={unparameterizedContextValue} />);

    expect(
      await screen.findByText("This scenario exposes no parameters"),
    ).toBeTruthy();
    expect(screen.queryByText("Initial state")).toBeNull();
  });
});

/** A net with a parameter and no saved scenario, so the drawer opens on the ad-hoc form. */
const adHocContextValue: SDCPNContextValue = {
  ...sirSdcpnContextValue,
  petriNetDefinition: {
    ...sirSdcpnContextValue.petriNetDefinition,
    scenarios: [],
    parameters: [
      {
        id: "param__rate",
        name: "Rate",
        variableName: "rate",
        type: "real",
        defaultValue: "1",
      },
    ],
  },
};

describe("CreateExperimentDrawer scenario shortcuts", () => {
  beforeEach(() => {
    mutations.addScenario.mockClear();
  });

  it("opens the copied scenario in the edit view and closes the drawer", async () => {
    const navigateTo = vi.fn();
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        navigateTo={navigateTo}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Edit scenario/ }),
    );

    expect(navigateTo).toHaveBeenCalledTimes(1);
    const target = navigateTo.mock.calls[0]![0] as {
      globalMode: string;
      simulateDrawer: { type: string };
      selection: Map<string, { type: string; id: string }>;
    };
    expect(target.globalMode).toBe("edit");
    expect(target.simulateDrawer).toEqual({ type: "closed" });
    expect([...target.selection.values()]).toEqual([
      { type: "scenario", id: "scenario-swept" },
    ]);
  });

  it("stashes the form when Edit scenario or Create scenario leaves, so closing the scenario returns here", async () => {
    const setPendingReturn = vi.fn();
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        navigateTo={() => {}}
        setups={{ setPendingReturn }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Experiment name"), {
      target: { value: "Midway" },
    });
    chooseMode("Parameter sweep");
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Search transmission_rate" }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("spinbutton", { name: "Max of transmission_rate" }),
      ).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Edit scenario/ }));
    expect(setPendingReturn).toHaveBeenCalledTimes(1);
    const edit = setPendingReturn.mock.calls[0]![0] as ExperimentReturn;
    expect(edit.editingScenarioId).toBe("scenario-swept");
    expect(edit.setup.name).toBe("Midway");
    expect(edit.setup.experimentMode).toBe("sweep");
    expect(edit.setup.scenarioId).toBe("scenario-swept");
    expect(edit.setup.paramInputs.transmission_rate?.mode).toBe("range");

    fireEvent.click(screen.getByRole("button", { name: /Create scenario/ }));
    expect(setPendingReturn).toHaveBeenCalledTimes(2);
    const create = setPendingReturn.mock.calls[1]![0] as ExperimentReturn;
    expect(create.editingScenarioId).toBeNull();
    expect(create.setup.name).toBe("Midway");
  });

  it("enables Save as scenario once the set-up deviates, and saves a copy of the selected scenario", async () => {
    render(<TestProviders sdcpnContextValue={sweptContextValue} />);

    const save = await screen.findByRole("button", {
      name: /Save as scenario/,
    });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(save);
    expect(mutations.addScenario).not.toHaveBeenCalled();

    // A range on a scenario parameter is a deviation from its defaults.
    chooseMode("Parameter sweep");
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Search transmission_rate" }),
    );
    await waitFor(() => {
      expect((save as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(save);

    expect(mutations.addScenario).toHaveBeenCalledTimes(1);
    const saved = mutations.addScenario.mock.calls[0]![0] as Scenario;
    expect(saved.id).not.toBe("scenario-swept");
    expect(saved.name).toBe("Experiment scenario");
    expect(saved.description).toContain('copy of "Swept"');
    expect(saved.scenarioParameters).toEqual(sweptScenario.scenarioParameters);
    expect(saved.initialState).toEqual(sweptScenario.initialState);
  });

  it("offers no Edit scenario shortcut for No scenario", async () => {
    render(<TestProviders sdcpnContextValue={adHocContextValue} />);

    expect(
      await screen.findByRole("button", { name: /Save as scenario/ }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit scenario/ })).toBeNull();
  });

  it("lands Manage scenarios on the edit view's Specification tab", async () => {
    const navigateTo = vi.fn();
    const setLeftSidebarEditTab = vi.fn();
    const setLeftSidebarOpen = vi.fn();
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        navigateTo={navigateTo}
        setLeftSidebarOpen={setLeftSidebarOpen}
        userSettings={{ setLeftSidebarEditTab }}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Manage scenarios/ }),
    );

    expect(setLeftSidebarEditTab).toHaveBeenCalledWith("specification");
    expect(setLeftSidebarOpen).toHaveBeenCalledWith(true);
    expect(navigateTo).toHaveBeenCalledWith({
      globalMode: "edit",
      simulateDrawer: { type: "closed" },
    });
  });

  it("swaps the drawer for scenario creation from Create scenario", async () => {
    const navigateTo = vi.fn();
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        navigateTo={navigateTo}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Create scenario/ }),
    );

    expect(navigateTo).toHaveBeenCalledWith({
      simulateDrawer: { type: "create-scenario" },
    });
  });
});

describe("CreateExperimentDrawer ad-hoc sweeps", () => {
  it("offers a Sweep toggle on the ad-hoc form's values by default", async () => {
    render(<TestProviders sdcpnContextValue={adHocContextValue} />);

    await screen.findByRole("button", { name: "Evaluate" });
    chooseMode("Parameter sweep");
    const toggle = await screen.findByLabelText("Search Rate");
    expect(toggle).toBeInstanceOf(HTMLElement);

    // Turning a value's sweep on names it in the summary line, like a saved
    // scenario's swept parameter does.
    fireEvent.click(toggle);
    expect(
      await screen.findByText(/Rate swept over its interval/),
    ).toBeTruthy();
  });

  it("reads Sweep on the ad-hoc form's toggle for a remote-only optimizer", async () => {
    render(
      <TestProviders
        sdcpnContextValue={adHocContextValue}
        optimizationSource={remoteSource}
      />,
    );

    await screen.findByRole("button", { name: "Evaluate" });
    chooseMode("Parameter sweep");
    expect(await screen.findByLabelText("Search Rate")).toBeInstanceOf(
      HTMLElement,
    );
  });

  it("keeps Sweep on the ad-hoc toggle when the in-browser optimizer is available", async () => {
    render(
      <TestProviders
        sdcpnContextValue={adHocContextValue}
        optimizationSource={connectedSource}
      />,
    );

    await screen.findByRole("button", { name: "Evaluate" });
    chooseMode("Parameter sweep");
    expect(await screen.findByLabelText("Search Rate")).toBeInstanceOf(
      HTMLElement,
    );
    expect(screen.queryByLabelText("Optimize Rate")).toBeNull();
  });

  it("passes an unswept ad-hoc draft with interval support available", async () => {
    const createExperiment = vi.fn((_input: CreateExperimentInput) =>
      createdExperiment("experiment-adhoc"),
    );
    render(
      <TestProviders
        sdcpnContextValue={adHocContextValue}
        createExperiment={createExperiment}
      />,
    );

    await screen.findByRole("button", { name: "Evaluate" });
    chooseMode("Parameter sweep");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Add a variable (Top-level variables)",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    fireEvent.click(screen.getByRole("button", { name: /Run/ }));

    await waitFor(() => expect(createExperiment).toHaveBeenCalledOnce());
    const input = createExperiment.mock.calls[0]![0];
    expect(input.scenarioId).toBeNull();
    expect(input.adHocScenario?.variables).toHaveLength(1);
    expect(input.adHocSweeps).toBe(true);
  });
});

/** The language client with constraint lowering that succeeds, keeping the source's name. */
const makeLoweringLanguageClient = (): LanguageClientContextValue => ({
  ...makeLanguageClient(),
  requestConstraint: vi.fn((source: ConstraintSource) =>
    Promise.resolve({
      ok: true,
      constraint: {
        ...source,
        hir: {
          hirVersion: 1,
          surface:
            source.space === "parameters" ? "scenario-expression" : "metric",
          params:
            source.space === "parameters"
              ? []
              : [{ name: "state", span: { start: 0, length: 0 } }],
          body: {
            kind: "boolLit",
            id: 0,
            span: { start: 0, length: 0 },
            value: true,
          },
          span: { start: 0, length: 0 },
        },
      },
    } as LowerConstraintResult),
  ),
});

/** The swept scenario beside a second one, so a test can switch between them. */
const twoScenariosContextValue: SDCPNContextValue = {
  ...sweptContextValue,
  petriNetDefinition: {
    ...sweptContextValue.petriNetDefinition,
    scenarios: [
      sweptScenario,
      {
        ...sweptScenario,
        id: "scenario-other",
        name: "Other",
        scenarioParameters: [
          { identifier: "recovery_days", type: "integer", default: 7 },
        ],
      },
    ],
  },
};

describe("CreateExperimentDrawer multiple scenarios", () => {
  it("shows each scenario's Variables under its row, Search boxes on the selected one only", async () => {
    render(
      <TestProviders
        sdcpnContextValue={twoScenariosContextValue}
        optimizationSource={connectedSource}
      />,
    );
    await screen.findByRole("button", { name: "Evaluate" });
    chooseMode("Optimisation");
    fireEvent.click(
      await screen.findByRole("button", { name: "Multiple scenarios" }),
    );

    const show = await screen.findAllByRole("button", {
      name: /^Show the Variables of /,
    });
    expect(show).toHaveLength(2);
    fireEvent.click(show[0]!);
    fireEvent.click(show[1]!);

    const regions = await screen.findAllByRole("region", {
      name: /^Variables of /,
    });
    expect(regions).toHaveLength(2);
    const searchBoxes = regions.map(
      (region) =>
        within(region).queryAllByRole("checkbox", { name: /^Search / }).length,
    );
    expect(searchBoxes.filter((count) => count > 0)).toHaveLength(1);

    fireEvent.click(
      screen.getAllByRole("button", { name: /^Hide the Variables of / })[0]!,
    );
    expect(
      screen.getAllByRole("region", { name: /^Variables of / }),
    ).toHaveLength(1);
  });
});

const firstConstraintSession = (
  languageClient: LanguageClientContextValue,
): ConstraintSessionParams => {
  const params = vi.mocked(languageClient.initializeConstraintSession).mock
    .calls[0]?.[0];
  if (!params) {
    throw new Error("expected a constraint session to have been initialized");
  }
  return params;
};

/**
 * Ticks a scenario parameter's box in the run form, under the word the
 * drawer reads. Standard mode has no boxes, so it moves to Parameter sweep
 * first unless Optimisation is already chosen.
 */
const flipInterval = (identifier: string, _word: "Optimise" | "Sweep") => {
  if (!modeChosen("Parameter sweep") && !modeChosen("Optimisation")) {
    chooseMode("Parameter sweep");
  }
  fireEvent.click(
    screen.getByRole("checkbox", { name: `Search ${identifier}` }),
  );
};

/** Flips the ad-hoc form's own interval pill, after moving to Parameter sweep. */
const flipAdHoc = async (label: string) => {
  await screen.findByRole("button", { name: "Evaluate" });
  chooseMode("Parameter sweep");
  fireEvent.click(await screen.findByLabelText(label));
};

/**
 * Matches a footer button by its word alone: the ds Button pads a prefixed
 * label with a zero-width space, and the pills carry a name after theirs.
 */
const footerWord =
  (word: string) =>
  (name: string): boolean =>
    name.replaceAll("\u200B", "").trim() === word;

const footerButton = (word: string) =>
  screen.getByRole("button", { name: footerWord(word) }) as HTMLButtonElement;

const findFooterButton = (word: string) =>
  screen.findByRole("button", { name: footerWord(word) });

/** The footer's submit button under any of its three words. */
const submitButton = () =>
  screen.getByRole("button", {
    name: (name) =>
      ["Optimize", "Create sweep", "Run"].some((word) =>
        footerWord(word)(name),
      ),
  }) as HTMLButtonElement;

/** A constrained sweep's drawer: sweeps on, connected optimizer, the swept scenario's toggle flipped. */
const openConstrainedSweep = async (
  props: Partial<Parameters<typeof TestProviders>[0]> = {},
) => {
  const rendered = render(
    <TestProviders
      sdcpnContextValue={sweptContextValue}
      optimizationSource={connectedSource}
      languageClient={makeLoweringLanguageClient()}
      {...props}
    />,
  );
  flipInterval("transmission_rate", "Sweep");
  expect(await screen.findByText("Monitoring constraints")).toBeTruthy();
  chooseMode("Optimisation");
  return rendered;
};

const codeOf = (row: HTMLElement) => within(row).getByRole("textbox");

describe("CreateExperimentDrawer constraints", () => {
  it("shows the Constraints section before anything is searched, in Evaluate too", async () => {
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={connectedSource}
      />,
    );
    expect(await screen.findByText("Monitoring constraints")).toBeTruthy();
    expect(modeChosen("Standard")).toBe(true);
    expect(screen.getByRole("group", { name: "Input rules" })).toBeTruthy();
  });

  it("offers Constraints for a manual sweep before opting into optimization", async () => {
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={connectedSource}
      />,
    );
    expect(await screen.findByText("Monitoring constraints")).toBeTruthy();

    flipInterval("transmission_rate", "Sweep");
    expect(await findFooterButton("Create sweep")).toBeTruthy();
    expect(screen.getByText("Define conditions to monitor.")).toBeTruthy();

    // Flipping it back keeps the section.
    flipInterval("transmission_rate", "Sweep");
    expect(screen.getByText("Monitoring constraints")).toBeTruthy();
  });

  it("keeps the Constraints section for a remote-only optimizer", async () => {
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={remoteSource}
      />,
    );
    flipInterval("transmission_rate", "Sweep");
    expect(await screen.findByText("Create sweep")).toBeTruthy();
    expect(screen.getByText("Monitoring constraints")).toBeTruthy();
  });

  it("keeps metric constraints for an ad-hoc sweep, without Input rules over its generated names", async () => {
    render(
      <TestProviders
        sdcpnContextValue={adHocContextValue}
        optimizationSource={connectedSource}
      />,
    );
    await flipAdHoc("Search Rate");
    expect(await findFooterButton("Create sweep")).toBeTruthy();
    expect(screen.getByText("Monitoring constraints")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Input rules" })).toBeNull();
  });

  it("runs one language session per row, keyed by the row id, over the scenario's parameters", async () => {
    const languageClient = makeLoweringLanguageClient();
    await openConstrainedSweep({ languageClient });

    fireEvent.click(screen.getByRole("button", { name: "Add input rule" }));
    const row = screen.getByRole("group", { name: "Input rule 1" });
    expect(
      within(screen.getByRole("group", { name: "Input rules" })).getByRole(
        "group",
        { name: "Input rule 1" },
      ),
    ).toBe(row);
    const session = firstConstraintSession(languageClient);
    expect(session).toMatchObject({
      space: "parameters",
      code: "",
      scenarioParameters: [
        { identifier: "transmission_rate", type: "real", default: 0.3 },
      ],
    });

    fireEvent.change(codeOf(row), {
      target: { value: "scenario.transmission_rate < 0.45" },
    });
    expect(languageClient.updateConstraintSession).toHaveBeenCalledWith({
      ...session,
      code: "scenario.transmission_rate < 0.45",
    });
    expect(languageClient.initializeConstraintSession).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Add constraint" }));
    expect(
      vi.mocked(languageClient.initializeConstraintSession).mock.calls[1]?.[0],
    ).toMatchObject({ space: "state", code: "" });
    expect(
      within(
        screen.getByRole("group", { name: "Metric constraints" }),
      ).getByRole("group", { name: "Metric constraint 1" }),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove input rule 1" }),
    );
    expect(languageClient.killConstraintSession).toHaveBeenCalledWith(
      session.sessionId,
    );
    expect(screen.queryByRole("group", { name: "Input rule 1" })).toBeNull();
  });

  it("groups conditions by type and returns focus to that group's add button", async () => {
    await openConstrainedSweep();
    const addState = screen.getByRole("button", {
      name: "Add constraint",
    });
    fireEvent.click(addState);
    fireEvent.click(screen.getByRole("button", { name: "Add input rule" }));
    fireEvent.click(addState);

    const parameterGroup = screen.getByRole("group", {
      name: "Input rules",
    });
    const stateGroup = screen.getByRole("group", {
      name: "Metric constraints",
    });
    expect(parameterGroup.compareDocumentPosition(stateGroup)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(within(parameterGroup).getAllByRole("textbox")).toHaveLength(1);
    expect(within(stateGroup).getAllByRole("textbox")).toHaveLength(2);
    // Each metric constraint card carries its own pass threshold.
    expect(
      within(stateGroup).getAllByLabelText(
        /^Pass threshold of metric constraint/,
      ),
    ).toHaveLength(2);
    expect(
      within(parameterGroup).queryByLabelText(/^Pass threshold/),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove metric constraint 2" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove metric constraint 1" }),
    );
    expect(document.activeElement).toBe(addState);
    expect(within(stateGroup).queryByRole("textbox")).toBeNull();
    expect(within(parameterGroup).getByRole("textbox")).toBeTruthy();
  });

  it("gives every metric constraint card its own pass threshold, defaulting to 95", async () => {
    await openConstrainedSweep();
    expect(screen.queryByLabelText(/^Pass threshold/)).toBeNull();
    expect(
      screen.queryByText("Checked at every time step of every run."),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add input rule" }));
    expect(screen.queryByLabelText(/^Pass threshold/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add constraint" }));
    fireEvent.click(screen.getByRole("button", { name: "Add constraint" }));
    const first = screen.getByLabelText(
      "Pass threshold of metric constraint 1 (percent)",
    ) as HTMLInputElement;
    const second = screen.getByLabelText(
      "Pass threshold of metric constraint 2 (percent)",
    ) as HTMLInputElement;
    expect(first.value).toBe("95");
    expect(second.value).toBe("95");
    expect(
      within(
        screen.getByRole("group", { name: "Metric constraint 2" }),
      ).getByLabelText("Pass threshold of metric constraint 2 (percent)"),
    ).toBe(second);

    fireEvent.change(second, { target: { value: "80" } });
    expect(first.value).toBe("95");
    expect(second.value).toBe("80");

    fireEvent.click(
      screen.getByRole("button", { name: "Remove metric constraint 1" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove metric constraint 1" }),
    );
    expect(screen.queryByLabelText(/^Pass threshold/)).toBeNull();
  });

  it("places the Input rules under the Variables and the Metric constraints in the Constraints section", async () => {
    await openConstrainedSweep();
    const constraints = screen
      .getByText("Monitoring constraints")
      .closest("[data-section]");
    const rules = screen.getByRole("group", { name: "Input rules" });
    const metrics = screen.getByRole("group", { name: "Metric constraints" });
    expect(constraints?.contains(metrics)).toBe(true);
    expect(constraints?.contains(rules)).toBe(false);
    const variablesHeading = screen.getByText("Variables");
    // The heading is a leaf before the rules box, so the position is exactly "preceding".
    expect(rules.compareDocumentPosition(variablesHeading)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  });

  it("fills a metric constraint from a saved constraint and lets it go custom again", async () => {
    await openConstrainedSweep();
    fireEvent.click(screen.getByRole("button", { name: "Add constraint" }));
    const row = screen.getByRole("group", { name: "Metric constraint 1" });
    const source = within(row).getByLabelText(
      "Metric constraint 1 source",
    ) as HTMLSelectElement;
    expect(source.value).toBe("custom");

    fireEvent.change(source, {
      target: { value: "proto-constraint-backorders-under-20" },
    });
    expect((codeOf(row) as HTMLTextAreaElement).value).toBe(
      "state.places.Backorders.count < 20",
    );

    fireEvent.change(source, { target: { value: "custom" } });
    expect(source.value).toBe("custom");
    expect((codeOf(row) as HTMLTextAreaElement).value).toBe(
      "state.places.Backorders.count < 20",
    );
  });

  it("shows an inline error and blocks Optimize naming the row", async () => {
    const languageClient = makeLoweringLanguageClient();
    const { rerender } = await openConstrainedSweep({ languageClient });
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add input rule" }));
    fireEvent.change(
      codeOf(screen.getByRole("group", { name: "Input rule 1" })),
      { target: { value: "scenario.transmission_rate" } },
    );
    expect(submitButton().disabled).toBe(false);

    const { sessionId } = firstConstraintSession(languageClient);
    const range = {
      start: { line: 0, character: 0 },
      end: { line: 0, character: 1 },
    };
    const withDiagnostics = (
      diagnosticsByUri: LanguageClientContextValue["diagnosticsByUri"],
    ) => (
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={connectedSource}
        languageClient={{ ...languageClient, diagnosticsByUri }}
      />
    );
    rerender(
      withDiagnostics(
        new Map([
          [
            getConstraintDocumentUri(sessionId),
            [
              {
                range,
                message: "only a lint",
                severity: DiagnosticSeverity.Warning,
              },
              {
                range,
                message: "Type 'number' is not assignable to type 'boolean'.",
                severity: DiagnosticSeverity.Error,
              },
            ],
          ],
          [
            getConstraintDocumentUri("another-drawer"),
            [
              {
                range,
                message: "elsewhere",
                severity: DiagnosticSeverity.Error,
              },
            ],
          ],
        ]),
      ),
    );

    const row = screen.getByRole("group", { name: "Input rule 1" });
    expect(
      within(row).getByText(
        "Type 'number' is not assignable to type 'boolean'.",
      ),
    ).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
    expect(
      screen.getByText(
        "Input rule 1: Type 'number' is not assignable to type 'boolean'.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/only a lint/)).toBeNull();

    rerender(
      withDiagnostics(
        new Map([
          [
            getConstraintDocumentUri("another-drawer"),
            [
              {
                range,
                message: "elsewhere",
                severity: DiagnosticSeverity.Error,
              },
            ],
          ],
        ]),
      ),
    );
    expect(submitButton().disabled).toBe(false);
    expect(screen.queryByText(/elsewhere/)).toBeNull();
  });

  it("lowers the rows under their labels and hands them to the experiment without a policy at the default threshold", async () => {
    const languageClient = makeLoweringLanguageClient();
    const createExperiment = vi.fn((input: CreateExperimentInput) =>
      createdSweep(input, "experiment-constrained"),
    );
    await openConstrainedSweep({ languageClient, createExperiment });
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add input rule" }));
    fireEvent.change(
      codeOf(screen.getByRole("group", { name: "Input rule 1" })),
      { target: { value: "scenario.transmission_rate < 0.45" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Add constraint" }));
    fireEvent.change(
      codeOf(screen.getByRole("group", { name: "Metric constraint 1" })),
      { target: { value: "return state.places.Infected.count <= 900;" } },
    );

    fireEvent.click(footerButton("Optimize"));
    await waitFor(() => expect(createExperiment).toHaveBeenCalledOnce());

    expect(
      vi
        .mocked(languageClient.requestConstraint)
        .mock.calls.map(([source]) => source),
    ).toEqual([
      expect.objectContaining({
        space: "parameters",
        name: "Input rule 1",
        code: "scenario.transmission_rate < 0.45",
      }),
      expect.objectContaining({
        space: "state",
        name: "Metric constraint 1",
        code: "return state.places.Infected.count <= 900;",
      }),
    ]);
    expect(
      vi.mocked(languageClient.requestConstraint).mock.calls[0]?.[1],
    ).toMatchObject({
      scenarioParameters: sweptScenario.scenarioParameters,
      sdcpn: sweptContextValue.petriNetDefinition,
    });
    const input = createExperiment.mock.calls[0]![0];
    expect(input.scenarioParameterValues.transmission_rate?.mode).toBe("range");
    expect(input.constraints).toHaveLength(2);
    expect(input.constraints).toMatchObject([
      {
        space: "parameters",
        name: "Input rule 1",
        hir: { surface: "scenario-expression" },
      },
      {
        space: "state",
        name: "Metric constraint 1",
        hir: { surface: "metric" },
      },
    ]);
    expect(input.constraintPolicy).toBeUndefined();
  });

  it("writes the strictest changed pass threshold to the experiment as alpha", async () => {
    const createExperiment = vi.fn((input: CreateExperimentInput) =>
      createdSweep(input, "experiment-threshold"),
    );
    await openConstrainedSweep({ createExperiment });
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add constraint" }));
    fireEvent.click(screen.getByRole("button", { name: "Add constraint" }));
    fireEvent.change(
      codeOf(screen.getByRole("group", { name: "Metric constraint 1" })),
      { target: { value: "return state.places.Infected.count <= 900;" } },
    );
    fireEvent.change(
      codeOf(screen.getByRole("group", { name: "Metric constraint 2" })),
      { target: { value: "return state.places.Infected.count <= 950;" } },
    );
    fireEvent.change(
      screen.getByLabelText("Pass threshold of metric constraint 1 (percent)"),
      { target: { value: "80" } },
    );
    fireEvent.change(
      screen.getByLabelText("Pass threshold of metric constraint 2 (percent)"),
      { target: { value: "90" } },
    );

    fireEvent.click(footerButton("Optimize"));
    await waitFor(() => expect(createExperiment).toHaveBeenCalledOnce());
    expect(createExperiment.mock.calls[0]![0].constraintPolicy).toEqual({
      alpha: 0.1,
    });
  });

  it("ignores blank rows at submission", async () => {
    const languageClient = makeLoweringLanguageClient();
    const createExperiment = vi.fn((input: CreateExperimentInput) =>
      createdSweep(input, "experiment-blank"),
    );
    await openConstrainedSweep({ languageClient, createExperiment });
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add input rule" }));
    fireEvent.click(screen.getByRole("button", { name: "Add constraint" }));

    fireEvent.click(footerButton("Optimize"));
    await waitFor(() => expect(createExperiment).toHaveBeenCalledOnce());
    expect(languageClient.requestConstraint).not.toHaveBeenCalled();
    expect(createExperiment.mock.calls[0]![0].constraints).toEqual([]);
    expect(createExperiment.mock.calls[0]![0].constraintPolicy).toBeUndefined();
  });

  it("puts a row that fails to lower in the footer under its label", async () => {
    const languageClient: LanguageClientContextValue = {
      ...makeLanguageClient(),
      requestConstraint: vi.fn(() =>
        Promise.resolve({
          ok: false,
          diagnostics: [
            {
              code: "hir:type",
              message: "Type 'number' is not assignable to type 'boolean'.",
              severity: "error",
              span: { start: 0, length: 1 },
            },
          ],
        } as LowerConstraintResult),
      ),
    };
    const createExperiment = vi.fn((_input: CreateExperimentInput) =>
      createdExperiment("never"),
    );
    await openConstrainedSweep({ languageClient, createExperiment });
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add input rule" }));
    fireEvent.change(
      codeOf(screen.getByRole("group", { name: "Input rule 1" })),
      { target: { value: "scenario.transmission_rate" } },
    );

    fireEvent.click(footerButton("Optimize"));
    expect(
      await screen.findByText(
        "Input rule 1: Type 'number' is not assignable to type 'boolean'.",
      ),
    ).toBeTruthy();
    expect(createExperiment).not.toHaveBeenCalled();
    expect(submitButton().disabled).toBe(false);
  });

  it("clears the rows when the scenario changes", async () => {
    await openConstrainedSweep({ sdcpnContextValue: twoScenariosContextValue });
    fireEvent.click(screen.getByRole("button", { name: "Add input rule" }));
    expect(screen.getByRole("group", { name: "Input rule 1" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Scenario"), {
      target: { value: "scenario-other" },
    });
    // The section stays; the other scenario's inputs and rules start afresh.
    expect(screen.getByText("Monitoring constraints")).toBeTruthy();
    // The drawer still searches parameters, so the box is still offered.
    await screen.findByRole("checkbox", { name: "Search recovery_days" });
    flipInterval("recovery_days", "Optimise");
    expect(await screen.findByText("Monitoring constraints")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Input rule 1" })).toBeNull();
    expect(screen.getByText("Define conditions to monitor.")).toBeTruthy();
  });

  it("rules the GPU out while a state constraint is drafted, since its indicator aggregates over time", async () => {
    await openConstrainedSweep();
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    await waitFor(() => {
      expect(backendState()).toBe("available");
    });

    fireEvent.click(screen.getByRole("button", { name: "Add constraint" }));
    // A blank row is skipped at submission, so it does not gate the switch.
    await waitFor(() => {
      expect(backendState()).toBe("available");
    });
    fireEvent.change(
      codeOf(screen.getByRole("group", { name: "Metric constraint 1" })),
      { target: { value: "return state.places.Infected.count < 100;" } },
    );
    await waitFor(() => {
      expect(backendState()).toBe("unavailable");
    });
    expect(findGpuControl().disabled).toBe(true);

    fireEvent.click(
      screen.getByRole("button", { name: "Remove metric constraint 1" }),
    );
    await waitFor(() => {
      expect(backendState()).toBe("available");
    });
  });
});

describe("CreateExperimentDrawer metric selection", () => {
  it.each([false, true])(
    "switches model metrics and returns to custom or built-in metrics when collapsed=%s",
    async (collapsed) => {
      render(
        <TestProviders
          sdcpnContextValue={{
            ...sirSdcpnContextValue,
            petriNetDefinition: {
              ...sirSdcpnContextValue.petriNetDefinition,
              metrics: [
                { id: "first", name: "First metric", code: "return 1;" },
                { id: "second", name: "Second metric", code: "return 2;" },
              ],
            },
          }}
        />,
      );
      fireEvent.click(
        await screen.findByRole("button", { name: /Add metric/ }),
      );
      const metricType = screen.getByLabelText(
        "Metric type",
      ) as HTMLSelectElement;
      fireEvent.change(metricType, { target: { value: "expression" } });
      fireEvent.change(screen.getByLabelText("Metric label"), {
        target: { value: "My metric" },
      });
      fireEvent.change(metricType, { target: { value: "model:first" } });
      expect(screen.queryByLabelText("Metric label")).toBeNull();
      expect(screen.getByRole("group", { name: "First metric" })).toBeTruthy();
      if (collapsed) {
        fireEvent.click(screen.getByRole("button", { name: "Toggle metric" }));
      }

      fireEvent.change(metricType, { target: { value: "model:second" } });
      expect(metricType.value).toBe("model:second");
      expect(screen.queryByLabelText("Metric label")).toBeNull();
      expect(screen.getByRole("group", { name: "Second metric" })).toBeTruthy();
      if (collapsed) {
        fireEvent.click(screen.getByRole("button", { name: "Toggle metric" }));
      }
      const code = screen.getByLabelText("Metric code") as HTMLTextAreaElement;
      expect(code.value).toBe("return 2;");
      expect(code.readOnly).toBe(true);

      fireEvent.change(metricType, { target: { value: "expression" } });
      expect(metricType.value).toBe("expression");
      expect(
        (screen.getByLabelText("Metric label") as HTMLInputElement).value,
      ).toBe("My metric");
      expect(code.readOnly).toBe(false);
      fireEvent.change(code, { target: { value: "return 3;" } });
      fireEvent.change(metricType, { target: { value: "model:first" } });
      expect(metricType.value).toBe("model:first");
      expect(code.value).toBe("return 1;");

      fireEvent.change(metricType, {
        target: { value: "placeTokenCountMean" },
      });
      expect(screen.queryByLabelText("Metric label")).toBeNull();
      expect(
        screen.getByRole("group", { name: "Susceptible tokens" }),
      ).toBeTruthy();
      fireEvent.change(metricType, {
        target: { value: "transitionFiringCount" },
      });
      expect(screen.getByLabelText("Transition")).toBeTruthy();
      expect(screen.queryByLabelText("Metric label")).toBeNull();
    },
  );
});

const objectiveRadio = (metricLabel: string) =>
  within(
    screen.getByRole("group", { name: `Optimization for ${metricLabel}` }),
  ).getByRole("radio", { name: "Use as objective" }) as HTMLInputElement;

const stepsInput = () =>
  screen.getByLabelText("Optimization trials") as HTMLInputElement;

/** The default step count's helper line, present exactly while the section is. */
const objectiveHelper = () =>
  screen.queryByText(
    "30 trials · 8 runs each — the best point then refines to your run budget",
  );

describe("CreateExperimentDrawer objective", () => {
  it.each([false, true])(
    "creates a manual sweep without starting the optimizer (opted in then out=%s)",
    async (optedInThenOut) => {
      const createExperiment = vi.fn((input: CreateExperimentInput) =>
        createdSweep(input, "manual-sweep"),
      );
      const createOptimization = vi.fn(() => Promise.resolve("study"));
      render(
        <TestProviders
          sdcpnContextValue={sweptContextValue}
          optimizationSource={connectedSource}
          createExperiment={createExperiment}
          createOptimization={createOptimization}
        />,
      );
      flipInterval("transmission_rate", "Sweep");
      expect(modeChosen("Parameter sweep")).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
      if (optedInThenOut) {
        chooseMode("Optimisation");
        fireEvent.change(await screen.findByLabelText("Optimization trials"), {
          target: { value: "1001" },
        });
        expect(submitButton().disabled).toBe(true);
        chooseMode("Parameter sweep");
      }
      await waitFor(() =>
        expect(screen.queryByLabelText("Optimization trials")).toBeNull(),
      );
      expect(footerButton("Create sweep").disabled).toBe(false);
      fireEvent.click(footerButton("Create sweep"));
      await waitFor(() => expect(createExperiment).toHaveBeenCalledOnce());
      expect(createOptimization).not.toHaveBeenCalled();
      expect(
        createExperiment.mock.calls[0]?.[0].scenarioParameterValues
          .transmission_rate?.mode,
      ).toBe("range");
    },
  );

  it("offers no objective controls for a plain experiment", async () => {
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={connectedSource}
      />,
    );
    await screen.findByText("transmission_rate");
    expect(screen.queryByText("Metrics & objective")).toBeNull();
    expect(footerButton("Run")).toBeTruthy();
  });

  it("offers no objective controls under the Sweep word, with or without a remote optimizer", async () => {
    const { unmount } = render(
      <TestProviders sdcpnContextValue={sweptContextValue} />,
    );
    flipInterval("transmission_rate", "Sweep");
    expect(await findFooterButton("Create sweep")).toBeTruthy();
    expect(screen.queryByText("Metrics & objective")).toBeNull();
    unmount();

    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={remoteSource}
      />,
    );
    flipInterval("transmission_rate", "Sweep");
    expect(await findFooterButton("Create sweep")).toBeTruthy();
    expect(screen.queryByText("Metrics & objective")).toBeNull();
  });

  it("unifies metrics and the objective after opting into immediate optimization", async () => {
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={connectedSource}
      />,
    );
    await screen.findByRole("button", { name: "Evaluate" });
    chooseMode("Parameter sweep");
    await screen.findByRole("checkbox", { name: "Search transmission_rate" });
    expect(screen.queryByText("Metrics & objective")).toBeNull();
    expect(footerButton("Run")).toBeTruthy();

    flipInterval("transmission_rate", "Sweep");
    expect(
      await screen.findByText(/transmission_rate swept over its interval/),
    ).toBeTruthy();
    expect(screen.queryByText("Metrics & objective")).toBeNull();
    chooseMode("Optimisation");
    expect(await screen.findByText("Metrics & objective")).toBeTruthy();
    expect(screen.getByText("Monitoring constraints")).toBeTruthy();
    expect(footerButton("Optimize")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: footerWord("Create sweep") }),
    ).toBeNull();

    expect(screen.queryByLabelText("Metric to optimize")).toBeNull();
    expect(screen.queryByLabelText("Optimization trials")).toBeNull();
    expect(screen.getByText("Add a metric to optimize")).toBeTruthy();
    expect(submitButton().disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    expect(stepsInput().value).toBe("30");
    expect(objectiveRadio("Susceptible tokens").checked).toBe(true);
    expect(
      screen
        .getByRole("button", { name: "Maximize" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen
        .getByText("Metrics & objective")
        .compareDocumentPosition(screen.getByText("Monitoring constraints")),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("offers objective controls and metric constraints for No scenario", async () => {
    render(
      <TestProviders
        sdcpnContextValue={adHocContextValue}
        optimizationSource={connectedSource}
      />,
    );
    await flipAdHoc("Search Rate");
    chooseMode("Optimisation");

    expect(await screen.findByText("Metrics & objective")).toBeTruthy();
    expect(screen.getByText("Monitoring constraints")).toBeTruthy();
    expect(screen.getByText(/Rate swept over its interval/)).toBeTruthy();
    expect(footerButton("Optimize")).toBeTruthy();
  });

  it("keeps the unified section and the Optimize word while an ad-hoc bound is being edited", async () => {
    render(
      <TestProviders
        sdcpnContextValue={adHocContextValue}
        optimizationSource={connectedSource}
      />,
    );
    await flipAdHoc("Search Rate");
    chooseMode("Optimisation");
    expect(await screen.findByText("Metrics & objective")).toBeTruthy();

    // Blanking Max leaves the definition unable to synthesize: the form
    // reports it on the row's range inputs and the summary line repeats
    // it, the section and the word stay, the footer waits.
    const max = await screen.findByRole("spinbutton", { name: "Max of Rate" });
    fireEvent.change(max, { target: { value: "" } });

    expect(screen.getByText("Metrics & objective")).toBeTruthy();
    expect(footerWord("Optimize")(submitButton().textContent)).toBe(true);
    await waitFor(() => {
      expect(submitButton().disabled).toBe(true);
    });
    expect(
      screen.getByText(/^The maximum of "param__rate"/).textContent,
    ).toBeTruthy();
    expect(
      screen
        .getByRole("spinbutton", { name: "Max of Rate" })
        .getAttribute("aria-invalid"),
    ).toBe("true");
  });

  it("defaults the metric to the first draft and follows its removal", async () => {
    await openConstrainedSweep();
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    expect(screen.queryByLabelText("Metric label")).toBeNull();
    fireEvent.change(screen.getAllByLabelText("Metric type")[1]!, {
      target: { value: "expression" },
    });
    fireEvent.change(screen.getByLabelText("Metric label"), {
      target: { value: "Peak" },
    });

    expect(objectiveRadio("Susceptible tokens").checked).toBe(true);
    expect(objectiveHelper()).toBeTruthy();
    expect(submitButton().disabled).toBe(false);

    fireEvent.click(objectiveRadio("Peak"));
    expect(objectiveRadio("Peak").checked).toBe(true);
    expect(objectiveRadio("Susceptible tokens").checked).toBe(false);

    // The chosen draft goes; the choice falls back to the first, with no stale id.
    fireEvent.click(
      screen.getAllByRole("button", { name: "Remove metric" })[1]!,
    );
    expect(objectiveRadio("Susceptible tokens").checked).toBe(true);
  });

  it("reads Optimize in the footer and disables it with the step message at 1,001 steps and the budget message at 1,000", async () => {
    await openConstrainedSweep();
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    expect(footerWord("Optimize")(submitButton().textContent)).toBe(true);
    expect(submitButton().disabled).toBe(false);

    // The message lands on the section's reserved line and in the footer.
    fireEvent.change(stepsInput(), { target: { value: "1001" } });
    expect(screen.getAllByText("Ask for 1 to 1,000 trials")).toHaveLength(2);
    expect(submitButton().disabled).toBe(true);

    // The drawer's defaults: 180 / 0.1 = 1,800 simulation steps a run.
    fireEvent.change(stepsInput(), { target: { value: "1000" } });
    expect(
      screen.getAllByText(
        "1,000 trials × 8 runs × 1,800 simulation steps is over the optimizer's 5,000,000 budget",
      ),
    ).toHaveLength(2);
    expect(submitButton().disabled).toBe(true);

    fireEvent.change(stepsInput(), { target: { value: "12" } });
    expect(submitButton().disabled).toBe(false);
  });

  it("creates the experiment, starts its study from the record, then selects it", async () => {
    const order: string[] = [];
    const createExperiment = vi.fn((input: CreateExperimentInput) => {
      order.push("createExperiment");
      return createdSweep(input, "experiment-objective");
    });
    const createOptimization = vi.fn<
      OptimizationsContextValue["createOptimization"]
    >(() => {
      order.push("createOptimization");
      return Promise.resolve("study-objective");
    });
    const setSelectedExperimentId = vi.fn(() => {
      order.push("setSelectedExperimentId");
    });
    await openConstrainedSweep({
      createExperiment,
      createOptimization,
      setSelectedExperimentId,
    });
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    fireEvent.change(stepsInput(), { target: { value: "12" } });

    fireEvent.click(footerButton("Optimize"));
    await waitFor(() =>
      expect(setSelectedExperimentId).toHaveBeenCalledWith(
        "experiment-objective",
      ),
    );

    expect(order).toEqual([
      "createExperiment",
      "createOptimization",
      "setSelectedExperimentId",
    ]);
    const metricId = createExperiment.mock.calls[0]![0].metricSpecs[0]!.id;
    const [manifest, options] = createOptimization.mock.calls[0]!;
    expect(options).toEqual({
      sweep: {
        experimentId: "experiment-objective",
        axes: [
          {
            identifier: "transmission_rate",
            min: 0.15,
            max: 0.45,
            stepCount: 50,
            integer: false,
          },
        ],
        metricId,
      },
    });
    expect(manifest).toMatchObject({
      objective: { metricId, direction: "minimize" },
      execution: { dt: 0.1, maxTime: 180, seedsPerTrial: 8 },
      study: { trials: 12 },
    });
  });

  it("keeps the drawer open with the reason, every field intact, and removes the experiment when the study cannot start", async () => {
    const createExperiment = vi.fn((input: CreateExperimentInput) =>
      createdSweep(input, "experiment-orphan"),
    );
    const removeExperiment = vi.fn();
    const setSelectedExperimentId = vi.fn();
    await openConstrainedSweep({
      createExperiment,
      removeExperiment,
      setSelectedExperimentId,
      createOptimization: () =>
        Promise.reject(
          new Error("A sweep can only be optimized in the browser"),
        ),
    });
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    fireEvent.change(screen.getByDisplayValue("Experiment"), {
      target: { value: "Peak search" },
    });
    fireEvent.change(stepsInput(), { target: { value: "12" } });

    fireEvent.click(footerButton("Optimize"));
    expect(
      await screen.findByText("A sweep can only be optimized in the browser"),
    ).toBeTruthy();

    expect(createExperiment).toHaveBeenCalledOnce();
    expect(removeExperiment).toHaveBeenCalledWith("experiment-orphan");
    expect(setSelectedExperimentId).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("Peak search")).toBeTruthy();
    expect(stepsInput().value).toBe("12");
    expect(screen.getByText("Metrics & objective")).toBeTruthy();
    expect(footerWord("Optimize")(submitButton().textContent)).toBe(true);
    expect(submitButton().disabled).toBe(false);
  });

  it("starts nothing twice on a second click while submitting", async () => {
    let resolveCreation: (experiment: ExperimentRecord) => void = () => {};
    const createExperiment = vi.fn(
      (input: CreateExperimentInput) =>
        new Promise<ExperimentRecord>((resolve) => {
          resolveCreation = (experiment) => {
            void createdSweep(input, experiment.id).then(resolve);
          };
        }),
    );
    const createOptimization = vi.fn(() => Promise.resolve("study-once"));
    await openConstrainedSweep({ createExperiment, createOptimization });
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));

    fireEvent.click(footerButton("Optimize"));
    const starting = (await findFooterButton("Starting")) as HTMLButtonElement;
    expect(starting.disabled).toBe(true);
    fireEvent.click(starting);
    expect(createExperiment).toHaveBeenCalledOnce();

    resolveCreation(makeExperiment(0, { id: "experiment-once" }));
    await waitFor(() => expect(createOptimization).toHaveBeenCalledOnce());
    expect(createExperiment).toHaveBeenCalledOnce();
  });
});

it("uses inline scrollbar defaults for parameter constraints and scrolls multiline state constraints", async () => {
  await openConstrainedSweep({ languageClient: makeLoweringLanguageClient() });
  fireEvent.click(screen.getByRole("button", { name: "Add input rule" }));
  fireEvent.click(screen.getByRole("button", { name: "Add constraint" }));
  const parameterEditor = codeOf(
    screen.getByRole("group", { name: "Input rule 1" }),
  );
  const stateEditor = codeOf(
    screen.getByRole("group", { name: "Metric constraint 1" }),
  );
  expect(parameterEditor.getAttribute("data-single-line")).toBe("true");
  expect(parameterEditor.getAttribute("data-vertical-scrollbar")).toBeNull();
  expect(stateEditor.getAttribute("data-single-line")).toBe("false");
  expect(stateEditor.getAttribute("data-vertical-scrollbar")).toBe("auto");
});

describe("CreateExperimentDrawer rerun", () => {
  const infectedMetric: ExperimentSetup["metricDrafts"][number] = {
    id: "metric-infected",
    kind: "placeTokenCountMean",
    label: "Infected",
    expanded: false,
    placeId: sirSdcpnContextValue.petriNetDefinition.places[0]!.id,
    transitionId: "",
    transitionMode: "firedInThisFrame",
    code: "",
    sourceMetricId: null,
    metricSessionId: "session-old",
    lspDiagnostics: { count: 0, firstMessage: undefined },
  };
  const setup: ExperimentSetup = {
    name: "Baseline",
    experimentMode: "optimized",
    scenarioId: sweptScenario.id,
    paramInputs: {
      transmission_rate: { mode: "range", min: 0.15, max: 0.45 },
    },
    adHocState: null,
    initialPlaceOverrides: {},
    runCount: "250",
    seed: "7",
    dt: "0.5",
    maxTime: "90",
    metricDrafts: [infectedMetric],
    constraintDrafts: { rows: [] },
    objectiveDraft: {
      metricId: "metric-infected",
      direction: "minimize",
      steps: 12,
    },
    gpuRequested: false,
  };

  it("fills the form in from the experiment's set-up, numbering the name", async () => {
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={connectedSource}
        languageClient={makeLoweringLanguageClient()}
        simulateDrawer={{ type: "create-experiment", rerunOf: "exp-1" }}
        setups={{ setups: new Map([["exp-1", setup]]) }}
      />,
    );

    expect(
      (screen.getByLabelText("Experiment name") as HTMLInputElement).value,
    ).toBe("Baseline (2)");
    expect(modeChosen("Optimisation")).toBe(true);
    expect(
      (screen.getByLabelText("Max runs per selection") as HTMLInputElement)
        .value,
    ).toBe("250");
    expect(
      (
        screen.getByRole("spinbutton", {
          name: "Max of transmission_rate",
        }) as HTMLInputElement
      ).value,
    ).toBe("0.45");
    expect(screen.getByText("Infected")).toBeTruthy();
    expect(stepsInput().value).toBe("12");
    expect(await findFooterButton("Optimize")).toBeTruthy();
  });

  it("resumes a stashed form after its scenario closes, keeping the name, and clears the stash", async () => {
    const setPendingReturn = vi.fn();
    const pendingReturn: ExperimentReturn = {
      setup,
      editingScenarioId: sweptScenario.id,
    };
    render(
      <TestProviders
        sdcpnContextValue={sweptContextValue}
        optimizationSource={connectedSource}
        languageClient={makeLoweringLanguageClient()}
        simulateDrawer={{
          type: "create-experiment",
          scenarioId: sweptScenario.id,
        }}
        setups={{ pendingReturn, setPendingReturn }}
      />,
    );

    expect(
      (screen.getByLabelText("Experiment name") as HTMLInputElement).value,
    ).toBe("Baseline");
    expect(modeChosen("Optimisation")).toBe(true);
    expect(
      (
        screen.getByRole("spinbutton", {
          name: "Max of transmission_rate",
        }) as HTMLInputElement
      ).value,
    ).toBe("0.45");
    expect(screen.getByText("Infected")).toBeTruthy();
    expect(stepsInput().value).toBe("12");
    await waitFor(() => {
      expect(setPendingReturn).toHaveBeenCalledWith(null);
    });
  });

  it("resumes on a newly created scenario without the old scenario's inputs", async () => {
    const pendingReturn: ExperimentReturn = {
      setup,
      editingScenarioId: null,
    };
    render(
      <TestProviders
        sdcpnContextValue={{
          ...sweptContextValue,
          petriNetDefinition: {
            ...sweptContextValue.petriNetDefinition,
            scenarios: [
              sweptScenario,
              { ...sweptScenario, id: "scenario-new", name: "Fresh" },
            ],
          },
        }}
        optimizationSource={connectedSource}
        languageClient={makeLoweringLanguageClient()}
        simulateDrawer={{
          type: "create-experiment",
          scenarioId: "scenario-new",
        }}
        setups={{ pendingReturn, setPendingReturn: () => {} }}
      />,
    );

    expect(
      (screen.getByLabelText("Experiment name") as HTMLInputElement).value,
    ).toBe("Baseline");
    expect(
      screen.getByRole("combobox", { name: "Scenario" }).textContent,
    ).toContain("Fresh");
    expect(screen.getByText("Infected")).toBeTruthy();
    // The range belonged to the scenario the form left; the new one starts fixed.
    expect(
      screen.queryByRole("spinbutton", { name: "Max of transmission_rate" }),
    ).toBeNull();
  });

  it("records the created experiment's set-up for a later rerun", async () => {
    const recordSetup = vi.fn();
    const createExperiment = vi.fn((input: CreateExperimentInput) =>
      createdSweep(input, "experiment-recorded"),
    );
    await openConstrainedSweep({
      createExperiment,
      setups: { recordSetup },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add metric/ }));
    fireEvent.change(stepsInput(), { target: { value: "12" } });

    fireEvent.click(footerButton("Optimize"));
    await waitFor(() => expect(recordSetup).toHaveBeenCalledOnce());

    const [id, recorded] = recordSetup.mock.calls[0] as [
      string,
      ExperimentSetup,
    ];
    expect(id).toBe("experiment-recorded");
    expect(recorded).toMatchObject({
      name: "Experiment",
      experimentMode: "optimized",
      scenarioId: sweptScenario.id,
      paramInputs: { transmission_rate: { mode: "range" } },
      objectiveDraft: { steps: 12 },
    });
    expect(recorded.metricDrafts).toHaveLength(1);
  });
});

describe("CreateExperimentDrawer scenario set (prototype)", () => {
  it("offers single or multiple scenarios under the algorithmic search, with weights or the worst case", async () => {
    render(
      <TestProviders
        sdcpnContextValue={twoScenariosContextValue}
        optimizationSource={connectedSource}
      />,
    );
    await screen.findByRole("button", { name: "Evaluate" });
    expect(screen.queryByRole("button", { name: "Multiple scenarios" })).toBe(
      null,
    );

    chooseMode("Optimisation");
    fireEvent.click(
      await screen.findByRole("button", { name: "Multiple scenarios" }),
    );
    const list = await screen.findByRole("group", {
      name: "Scenarios in the objective",
    });
    expect(within(list).getAllByLabelText(/^Weight of /)).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Worst case" }));
    await waitFor(() =>
      expect(within(list).queryAllByLabelText(/^Weight of /)).toHaveLength(0),
    );
    expect(screen.getByText(/the worst of their results/)).toBeTruthy();

    chooseMode("Parameter sweep");
    expect(screen.queryByRole("button", { name: "Multiple scenarios" })).toBe(
      null,
    );
  });
});
