/**
 * @vitest-environment jsdom
 */
import { act, render } from "@testing-library/react";
import { use, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  toPetrinautId,
  type PetrinautRules,
  type SDCPN,
  type SelectionMap,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { CompositionContext } from "../document/composition-context";
import {
  SDCPNContext,
  type SDCPNContextValue,
} from "../document/sdcpn-context";
import { ReadOnlyReasonProvider } from "../editing/read-only-reason-provider";
import { useIsReadOnly } from "../editing/use-is-read-only";
import {
  defaultPetrinautNavigationState,
  type PetrinautNavigationController,
  type PetrinautNavigationState,
} from "../navigation/navigation";
import { PetrinautNavigationProvider } from "../navigation/navigation-provider";
import {
  EditorContext,
  useEditorActions,
  useEditorFields,
  useEditorState,
  type EditorActions,
  type EditorContextValue,
} from "./editor-context";
import { EditorProvider } from "./editor-provider";
import { DEFAULT_METRIC_VIEW_SETTINGS } from "./metric-view-settings";
import { windowKey } from "./open-windows";
import { PanelPresenceProvider } from "./panel-presence-provider";
import { cardChoiceOf, surfaceChoiceOf } from "./results-choices";
import { useSelectionCleanup } from "./use-selection-cleanup";

const emptySdcpn: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  components: [],
  componentInstances: [],
  scenarios: [],
};

const makeSdcpnContextValue = (
  getItemType: SDCPNContextValue["getItemType"],
  petriNetDefinition: SDCPN = emptySdcpn,
): SDCPNContextValue => ({
  petriNetId: "test-net",
  petriNetDefinition,
  readonly: false,
  extensions: DEFAULT_PETRINAUT_EXTENSIONS,
  getItemType,
});

type RecordedNavigation = {
  history: "push" | "replace";
  intent: { cause: string; action: string; phase?: string };
};

const EditorContextGrabber = ({
  onContextValue,
}: {
  onContextValue: (value: EditorContextValue) => void;
}) => {
  onContextValue(use(EditorContext));
  return null;
};

/**
 * A minimal controlled host: applies every navigation to React state (as a
 * real router integration would) and records the history/intent options.
 */
const TestHost = ({
  children,
  initialState,
  recorded,
}: {
  children: React.ReactNode;
  initialState?: Partial<PetrinautNavigationState>;
  recorded: RecordedNavigation[];
}) => {
  const [state, setState] = useState<PetrinautNavigationState>({
    ...defaultPetrinautNavigationState,
    ...initialState,
  });
  const controller: PetrinautNavigationController = {
    state,
    onNavigate: (update, options) => {
      recorded.push(options as RecordedNavigation);
      setState(update);
    },
  };
  return (
    <PetrinautNavigationProvider controller={controller}>
      {children}
    </PetrinautNavigationProvider>
  );
};

const SelectionCleanup = () => {
  useSelectionCleanup();
  return null;
};

const selectionOf = (...ids: string[]): SelectionMap =>
  new Map(ids.map((id) => [id, { type: "place" as const, id }]));

describe("EditorProvider readers of one part", () => {
  it("renders them when their part changes, and not when a panel opens or the assistant docks", () => {
    // Counted from inside each reader: a `Profiler` around one misses a
    // render that a context or a published value starts.
    const onRender = {
      mode: vi.fn(),
      fields: vi.fn(),
      readOnly: vi.fn(),
      whole: vi.fn(),
    };
    const renders = () => ({
      mode: onRender.mode.mock.calls.length,
      fields: onRender.fields.mock.calls.length,
      readOnly: onRender.readOnly.mock.calls.length,
      whole: onRender.whole.mock.calls.length,
    });
    const ModeReader = () => {
      "use no memo"; // The count below has to run on every render.
      onRender.mode();
      return (
        <output aria-label="mode">{useEditorState((e) => e.globalMode)}</output>
      );
    };
    const FieldsReader = () => {
      "use no memo";
      onRender.fields();
      const { cursorMode, globalMode } = useEditorFields(
        "cursorMode",
        "globalMode",
      );
      return (
        <output aria-label="fields">
          {cursorMode} {globalMode}
        </output>
      );
    };
    const ReadOnlyReader = () => {
      "use no memo";
      onRender.readOnly();
      return (
        <output aria-label="read-only">{useIsReadOnly() ? "yes" : "no"}</output>
      );
    };
    const WholeReader = () => {
      "use no memo";
      onRender.whole();
      use(EditorContext);
      return null;
    };
    let editor: EditorContextValue;
    const view = render(
      <SDCPNContext value={makeSdcpnContextValue(() => "place")}>
        <TestHost recorded={[]}>
          <EditorProvider>
            {/* As `PetrinautCanvasProvider` mounts them below the editor state. */}
            <ReadOnlyReasonProvider>
              <PanelPresenceProvider>
                <ModeReader />
                <FieldsReader />
                <ReadOnlyReader />
                <WholeReader />
                <EditorContextGrabber
                  onContextValue={(value) => {
                    editor = value;
                  }}
                />
              </PanelPresenceProvider>
            </ReadOnlyReasonProvider>
          </EditorProvider>
        </TestHost>
      </SDCPNContext>,
    );

    vi.clearAllMocks();
    act(() => editor!.setBottomPanelOpen(!editor!.isBottomPanelOpen));
    expect(renders()).toEqual({ mode: 0, fields: 0, readOnly: 0, whole: 1 });

    vi.clearAllMocks();
    act(() => editor!.setAssistantPlacement("floating"));
    expect(editor!.assistantPlacement).toBe("floating");
    expect(renders()).toEqual({ mode: 0, fields: 0, readOnly: 0, whole: 1 });

    vi.clearAllMocks();
    act(() => editor!.setGlobalMode("simulate"));
    expect(view.getByLabelText("mode").textContent).toBe("simulate");
    expect(view.getByLabelText("fields").textContent).toContain("simulate");
    expect(view.getByLabelText("read-only").textContent).toBe("yes");
    expect(renders()).toMatchObject({ mode: 1, fields: 1, readOnly: 1 });
    view.unmount();
  });

  it("keeps the selection through a document edit that leaves it alone", () => {
    let editor: EditorContextValue;
    const editorProvider = (
      <EditorProvider>
        <EditorContextGrabber
          onContextValue={(value) => {
            editor = value;
          }}
        />
      </EditorProvider>
    );
    // As `SDCPNProvider` gives it: a new `getItemType` with each definition.
    const document = () => (
      <SDCPNContext value={makeSdcpnContextValue(() => "place")}>
        {editorProvider}
      </SDCPNContext>
    );
    const view = render(document(), {
      wrapper: ({ children }) => (
        <TestHost
          recorded={[]}
          initialState={{ selection: [{ type: "place", id: "place-1" }] }}
        >
          {children}
        </TestHost>
      ),
    });
    const { selection } = editor!;
    expect(selection.has("place-1")).toBe(true);

    view.rerender(document());

    expect(editor!.selection).toBe(selection);
    view.unmount();
  });
});

describe("EditorProvider actions", () => {
  it("gives out one object for the editor's life", () => {
    const seen: EditorActions[] = [];
    const ActionsGrabber = ({
      onActions,
    }: {
      onActions: (actions: EditorActions) => void;
    }) => {
      onActions(useEditorActions());
      return null;
    };
    render(
      <SDCPNContext.Provider value={makeSdcpnContextValue(() => "place")}>
        <TestHost recorded={[]}>
          <EditorProvider>
            <ActionsGrabber
              onActions={(actions) => {
                if (!seen.includes(actions)) {
                  seen.push(actions);
                }
              }}
            />
          </EditorProvider>
        </TestHost>
      </SDCPNContext.Provider>,
    );
    const actions = seen[0]!;

    act(() => actions.selectItem({ type: "place", id: "place-a" }));
    act(() => actions.toggleBottomPanel());
    act(() => actions.setSimulateDrawer({ type: "create-scenario" }));

    expect(seen).toHaveLength(1);
  });
});

describe("EditorProvider selection gestures", () => {
  let editor: EditorContextValue;
  let recorded: RecordedNavigation[];

  beforeEach(() => {
    recorded = [];
    render(
      <SDCPNContext.Provider value={makeSdcpnContextValue(() => "place")}>
        <TestHost recorded={recorded}>
          <EditorProvider>
            <EditorContextGrabber
              onContextValue={(value) => {
                editor = value;
              }}
            />
          </EditorProvider>
        </TestHost>
      </SDCPNContext.Provider>,
    );
  });

  it("keeps temporary editor focus independent from kept-open windows and ignores an older editor's blur", () => {
    act(() => editor.keepPlaceVisualizerOpen("place-a"));
    act(() => editor.setVisualizerEditorFocus("place-b", true));
    expect(editor.focusedVisualizerPlaceId).toBe("place-b");
    expect([...editor.keptOpenVisualizerPlaceIds]).toEqual(["place-a"]);
    act(() => editor.setVisualizerEditorFocus("place-c", true));
    act(() => editor.setVisualizerEditorFocus("place-b", false));
    expect(editor.focusedVisualizerPlaceId).toBe("place-c");
    act(() => editor.setVisualizerEditorFocus("place-c", false));
    expect(editor.focusedVisualizerPlaceId).toBeNull();
    expect([...editor.keptOpenVisualizerPlaceIds]).toEqual(["place-a"]);
  });

  it("keeps a window open idempotently and closes only that place's preview and focus", () => {
    act(() => editor.keepPlaceVisualizerOpen("place-a"));
    act(() => editor.keepPlaceVisualizerOpen("place-a"));
    act(() => editor.keepPlaceVisualizerOpen("place-b"));
    act(() => editor.openPlaceVisualizer("place-b"));
    act(() => editor.setVisualizerEditorFocus("place-b", true));
    act(() => editor.closePlaceVisualizer("place-a"));
    expect([...editor.keptOpenVisualizerPlaceIds]).toEqual(["place-b"]);
    expect(editor.openVisualizerPlaceId).toBe("place-b");
    expect(editor.focusedVisualizerPlaceId).toBe("place-b");
    act(() => editor.closePlaceVisualizer("place-b"));
    expect(editor.keptOpenVisualizerPlaceIds.size).toBe(0);
    expect(editor.openVisualizerPlaceId).toBeNull();
    expect(editor.focusedVisualizerPlaceId).toBeNull();
  });

  it("unfolds and folds one component instance at a time", () => {
    act(() => editor.toggleComponentInstanceFold("m1"));
    act(() => editor.toggleComponentInstanceFold("m2"));
    expect([...editor.unfoldedComponentInstanceIds]).toEqual(["m1", "m2"]);
    act(() => editor.toggleComponentInstanceFold("m1"));
    expect([...editor.unfoldedComponentInstanceIds]).toEqual(["m2"]);
  });

  it("keeps the most recently activated visualizer in front after blur and restores the previous order on close", () => {
    act(() => editor.keepPlaceVisualizerOpen("place-a"));
    act(() => editor.keepPlaceVisualizerOpen("place-b"));
    act(() => editor.keepPlaceVisualizerOpen("place-c"));
    act(() => editor.bringVisualizerToFront("place-a"));
    expect(editor.visualizerStack).toEqual(["place-b", "place-c", "place-a"]);
    const stack = editor.visualizerStack;
    act(() => editor.bringVisualizerToFront("place-a"));
    expect(editor.visualizerStack).toBe(stack);
    act(() => editor.setVisualizerEditorFocus("place-b", true));
    expect(editor.visualizerStack).toEqual(["place-c", "place-a", "place-b"]);
    act(() => editor.setVisualizerEditorFocus("place-b", false));
    act(() => editor.openPlaceVisualizer("place-c"));
    expect(editor.visualizerStack).toEqual(["place-c", "place-a", "place-b"]);
    act(() => editor.closePlaceVisualizer("place-b"));
    expect(editor.visualizerStack).toEqual(["place-c", "place-a"]);
    act(() => editor.setVisualizerEditorFocus("temporary", true));
    expect(editor.visualizerStack.at(-1)).toBe("temporary");
    expect(editor.keptOpenVisualizerPlaceIds.has("temporary")).toBe(false);
  });

  it("opens windows in front, brings one to the front and closes one", () => {
    act(() => editor.openWindow({ kind: "experiment", experimentId: "a" }));
    act(() => editor.openWindow({ kind: "experiment", experimentId: "b" }));
    expect(editor.openWindows.map(windowKey)).toEqual([
      "experiment:a",
      "experiment:b",
    ]);

    act(() => editor.openWindow({ kind: "experiment", experimentId: "a" }));
    expect(editor.openWindows.map(windowKey)).toEqual([
      "experiment:b",
      "experiment:a",
    ]);

    // A change that changes nothing keeps the list, so no reader renders.
    const windows = editor.openWindows;
    act(() => editor.bringWindowToFront("experiment:a"));
    act(() => editor.bringWindowToFront("experiment:gone"));
    act(() => editor.closeWindow("experiment:gone"));
    expect(editor.openWindows).toBe(windows);

    act(() => editor.bringWindowToFront("experiment:b"));
    act(() => editor.closeWindow("experiment:a"));
    expect(editor.openWindows.map(windowKey)).toEqual(["experiment:b"]);
  });

  it("keeps what the user chose in an experiment's results through a change of mode", () => {
    act(() => editor.chooseCard("sweep", "infected", { large: true }));
    act(() => editor.chooseSurface("sweep", { metricId: "recovered" }));
    act(() => editor.setGlobalMode("simulate"));

    expect(cardChoiceOf(editor.resultsChoices, "sweep", "infected").large).toBe(
      true,
    );
    expect(surfaceChoiceOf(editor.resultsChoices, "sweep")).toEqual({
      metricId: "recovered",
    });
  });

  it("brings an experiment's window to the front when the experiment is shown in Simulate", () => {
    act(() => editor.openWindow({ kind: "experiment", experimentId: "a" }));
    act(() => editor.openWindow({ kind: "experiment", experimentId: "b" }));

    act(() =>
      editor.navigateTo({
        globalMode: "simulate",
        simulateViewMode: "experiments",
        simulateDrawer: { type: "view-experiment", experimentId: "a" },
      }),
    );

    expect(editor.openWindows.map(windowKey)).toEqual([
      "experiment:b",
      "experiment:a",
    ]);
  });

  const card = {
    kind: "experiment-card",
    experimentId: "a",
    metricId: "infected",
    view: DEFAULT_METRIC_VIEW_SETTINGS,
  } as const;

  it("keeps the view a card's window had when it closes", () => {
    const view = { ...card.view, aggregateRuns: true };
    act(() => editor.openWindow(card));
    act(() => editor.updateWindow({ ...card, view }));
    expect(cardChoiceOf(editor.resultsChoices, "a", "infected").view).toBe(
      card.view,
    );

    act(() => editor.closeWindow(windowKey(card)));

    expect(cardChoiceOf(editor.resultsChoices, "a", "infected").view).toBe(
      view,
    );
  });

  it("keeps the view the user chose when a plugin's window of the card closes", () => {
    const view = { ...card.view, aggregateRuns: true };
    act(() => editor.chooseCard("a", "infected", { view }));
    act(() => editor.openWindow({ ...card, openedBy: "test.reader" }));

    act(() => editor.closeWindow(windowKey(card)));

    expect(cardChoiceOf(editor.resultsChoices, "a", "infected").view).toBe(
      view,
    );
  });

  it("updates an open window in place", () => {
    act(() => editor.openWindow(card));
    act(() => editor.openWindow({ kind: "experiment", experimentId: "a" }));

    const updated = { ...card, view: { ...card.view, aggregateRuns: true } };
    act(() => editor.updateWindow(updated));

    expect(editor.openWindows[0]).toBe(updated);
    expect(editor.openWindows.map(windowKey)).toEqual([
      "experiment-card:a:infected",
      "experiment:a",
    ]);
  });

  it("keeps the open windows through a change of mode", () => {
    act(() => editor.openWindow({ kind: "experiment", experimentId: "a" }));
    act(() => editor.setGlobalMode("simulate"));
    expect(editor.globalMode).toBe("simulate");
    expect(editor.openWindows.map(windowKey)).toEqual(["experiment:a"]);
  });

  it("records Edit view switches without changing the mode or selection", () => {
    act(() => editor.setSelection(selectionOf("place-a")));
    recorded.length = 0;
    act(() => editor.setEditViewMode("definitions"));
    expect(editor.globalMode).toBe("edit");
    expect(editor.editViewMode).toBe("definitions");
    expect(editor.selection).toEqual(selectionOf("place-a"));
    expect(recorded).toEqual([
      { history: "push", intent: { cause: "user", action: "edit-view" } },
    ]);
    act(() => editor.setGlobalMode("simulate"));
    act(() => editor.setGlobalMode("edit"));
    expect(editor.editViewMode).toBe("definitions");
    act(() => editor.setEditViewMode("canvas"));
    expect(editor.selection).toEqual(selectionOf("place-a"));
  });

  const flushMicrotasks = () => act(async () => {});

  it("coalesces react-flow batched updates and records one entry per gesture", async () => {
    act(() => {
      editor.beginSelectionGesture();
      // Two callbacks from the same react-flow event burst.
      editor.setSelection(selectionOf("place-a"), { batch: "react-flow" });
      editor.setSelection(selectionOf("place-a", "place-b"), {
        batch: "react-flow",
      });
    });
    await flushMicrotasks();

    // One navigation for the burst; the gesture's first commit pushes.
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      history: "push",
      intent: { cause: "user", action: "selection", phase: "start" },
    });

    // Later commits of the same gesture continue via replace.
    act(() => {
      editor.setSelection(selectionOf("place-c"), { batch: "react-flow" });
    });
    await flushMicrotasks();
    expect(recorded).toHaveLength(2);
    expect(recorded[1]).toMatchObject({
      history: "replace",
      intent: { phase: "continue" },
    });

    // A discrete selection after the gesture ends pushes again.
    act(() => {
      editor.endSelectionGesture();
      editor.setSelection(selectionOf("place-d"));
    });
    expect(recorded).toHaveLength(3);
    expect(recorded[2]).toMatchObject({
      history: "push",
      intent: { phase: "discrete" },
    });
  });

  it("flushes the gesture's final batched change as a continuation", async () => {
    act(() => {
      editor.beginSelectionGesture();
      editor.setSelection(selectionOf("place-a"), { batch: "react-flow" });
    });
    await flushMicrotasks();
    expect(recorded).toHaveLength(1);

    // React Flow delivers the final selection change and the gesture end in
    // the same pointerup event — before the batch's microtask would run. The
    // gesture end must flush it as a continuation, not a discrete push.
    act(() => {
      editor.setSelection(selectionOf("place-a", "place-b"), {
        batch: "react-flow",
      });
      editor.endSelectionGesture();
    });
    await flushMicrotasks();
    expect(recorded).toHaveLength(2);
    expect(recorded[1]).toMatchObject({
      history: "replace",
      intent: { phase: "continue" },
    });
  });

  it("resets an interrupted gesture on window pointerup", async () => {
    act(() => {
      editor.beginSelectionGesture();
      editor.setSelection(selectionOf("place-a"), { batch: "react-flow" });
    });
    await flushMicrotasks();
    expect(recorded[0]?.intent.phase).toBe("start");

    // The pointer was released outside react-flow's handlers, so the gesture
    // must not keep marking later selections as continuations.
    act(() => {
      window.dispatchEvent(new Event("pointerup"));
    });
    act(() => {
      editor.setSelection(selectionOf("place-b"), { batch: "react-flow" });
    });
    await flushMicrotasks();
    expect(recorded[1]?.intent.phase).toBe("discrete");
  });
});

describe("EditorProvider in an editor that only composes", () => {
  let editor: EditorContextValue;

  const view = (rules: PetrinautRules) => (
    <SDCPNContext value={makeSdcpnContextValue(() => "place")}>
      <CompositionContext
        value={{
          imports: new Map(),
          libraries: new Map(),
          offered: [],
          rules,
        }}
      >
        <TestHost recorded={[]}>
          <EditorProvider>
            <EditorContextGrabber
              onContextValue={(value) => {
                editor = value;
              }}
            />
          </EditorProvider>
        </TestHost>
      </CompositionContext>
    </SDCPNContext>
  );

  it.each(["add-place", "add-transition"] as const)(
    "reads an armed %s tool as the cursor once the host restricts the editor",
    (tool) => {
      const { rerender } = render(view({}));
      act(() => editor.setEditionMode(tool));
      expect(editor.editionMode).toBe(tool);

      rerender(view({ edit: "compose" }));
      expect(editor.editionMode).toBe("cursor");
    },
  );

  it("keeps the tool that places a component, which is composing", () => {
    render(view({ edit: "compose" }));
    const packer = { from: "@hashintel/warehouse", id: "packer" };
    act(() => editor.setAddComponentMode(packer));

    expect(editor.editionMode).toBe("add-component");
    expect(editor.componentToAdd).toEqual(packer);
  });
});

describe("EditorProvider deep-link normalization", () => {
  it("strips unknown resources and stale selection items once, via replace", async () => {
    const recorded: RecordedNavigation[] = [];
    let editor: EditorContextValue;
    // "place-a" still exists; "place-gone" was deleted from the net.
    const getItemType: SDCPNContextValue["getItemType"] = (id) =>
      id === "place-a" ? "place" : null;

    const view = render(
      <SDCPNContext.Provider value={makeSdcpnContextValue(getItemType)}>
        <TestHost
          recorded={recorded}
          initialState={{
            mode: "simulate",
            simulateResource: { type: "scenario", id: "missing-scenario" },
            selection: [
              { type: "place", id: "place-a" },
              { type: "place", id: "place-gone" },
            ],
          }}
        >
          <EditorProvider>
            <EditorContextGrabber
              onContextValue={(value) => {
                editor = value;
              }}
            />
          </EditorProvider>
        </TestHost>
      </SDCPNContext.Provider>,
    );
    await act(async () => {});

    // One self-healing navigation: the unknown scenario resource and the
    // deleted selection item are dropped, the valid item survives.
    const normalizations = recorded.filter(
      (entry) => entry.intent.cause === "normalization",
    );
    expect(normalizations).toHaveLength(1);
    expect(normalizations[0]?.history).toBe("replace");
    expect(editor!.simulateDrawer).toEqual({ type: "closed" });
    expect(Array.from(editor!.selection.keys())).toEqual(["place-a"]);

    // The normalized state is stable: re-rendering does not re-fire it.
    view.rerender(
      <SDCPNContext.Provider value={makeSdcpnContextValue(getItemType)}>
        <TestHost recorded={recorded} initialState={{ mode: "simulate" }}>
          <EditorProvider>
            <EditorContextGrabber
              onContextValue={(value) => {
                editor = value;
              }}
            />
          </EditorProvider>
        </TestHost>
      </SDCPNContext.Provider>,
    );
    await act(async () => {});
    expect(
      recorded.filter((entry) => entry.intent.cause === "normalization"),
    ).toHaveLength(1);
  });

  it("reopens an older link's scenario and place by their converted ids", async () => {
    const recorded: RecordedNavigation[] = [];
    let editor: EditorContextValue;
    const placeId = toPetrinautId("place__queue");
    const getItemType: SDCPNContextValue["getItemType"] = (id) =>
      id === placeId ? "place" : null;
    const definition: SDCPN = {
      ...emptySdcpn,
      scenarios: [
        {
          id: toPetrinautId("baseline"),
          name: "Baseline",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: { type: "per_place", content: {} },
        },
      ],
    };

    const activeNet = {
      places: [
        {
          id: placeId,
          name: "Queue",
          description: undefined,
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
      componentInstances: [],
      fusions: [],
    };

    // The editor view's selection cleanup runs its effect before the provider's.
    render(
      <SDCPNContext.Provider
        value={makeSdcpnContextValue(getItemType, definition)}
      >
        <ActiveNetContext.Provider
          value={{
            activeNet,
            activeComponentId: null,
            setActiveComponentId: () => {},
          }}
        >
          <TestHost
            recorded={recorded}
            initialState={{
              mode: "simulate",
              simulateResource: { type: "scenario", id: "baseline" },
              selection: [{ type: "place", id: "place__queue" }],
            }}
          >
            <EditorProvider>
              <SelectionCleanup />
              <EditorContextGrabber
                onContextValue={(value) => {
                  editor = value;
                }}
              />
            </EditorProvider>
          </TestHost>
        </ActiveNetContext.Provider>
      </SDCPNContext.Provider>,
    );
    await act(async () => {});

    const normalizations = recorded.filter(
      (entry) => entry.intent.cause === "normalization",
    );
    expect(normalizations).toHaveLength(1);
    expect(normalizations[0]?.history).toBe("replace");
    expect(editor!.simulateDrawer).toEqual({
      type: "view-scenario",
      scenarioId: toPetrinautId("baseline"),
    });
    expect(Array.from(editor!.selection.keys())).toEqual([placeId]);
  });
});

describe("EditorProvider creation drawers", () => {
  let editor: EditorContextValue;

  const openExperimentWithCreateOverlay = () => {
    const recorded: RecordedNavigation[] = [];
    render(
      <SDCPNContext.Provider value={makeSdcpnContextValue(() => "place")}>
        <TestHost
          recorded={recorded}
          initialState={{
            mode: "simulate",
            simulateView: "experiments",
            simulateResource: { type: "experiment", id: "experiment-a" },
          }}
        >
          <EditorProvider>
            <EditorContextGrabber
              onContextValue={(value) => {
                editor = value;
              }}
            />
          </EditorProvider>
        </TestHost>
      </SDCPNContext.Provider>,
    );
    act(() => {
      editor.setSimulateDrawer({ type: "create-experiment" });
    });
  };

  it("reveals the record underneath when the create drawer closes", () => {
    openExperimentWithCreateOverlay();
    // The create drawer layers over the open experiment.
    expect(editor!.simulateDrawer).toEqual({ type: "create-experiment" });

    act(() => {
      editor!.setSimulateDrawer({ type: "closed" });
    });

    expect(editor!.simulateDrawer).toEqual({
      type: "view-experiment",
      experimentId: "experiment-a",
    });
  });

  it("drops the record when the Simulate section changes", () => {
    openExperimentWithCreateOverlay();

    act(() => {
      editor!.setSimulateViewMode("scenarios");
    });

    // The record belongs to the section being left, so it cannot reappear on
    // switching back.
    expect(editor!.simulateViewMode).toBe("scenarios");
    expect(editor!.simulateDrawer).toEqual({ type: "closed" });
  });
});
