/**
 * @vitest-environment jsdom
 */
import { act, render } from "@testing-library/react";
import { use, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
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
  usePetrinautNavigation,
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
import { PanelPresenceProvider } from "./panel-presence-provider";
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

const LocationGrabber = ({
  onLocation,
}: {
  onLocation: (location: Readonly<PetrinautNavigationState>) => void;
}) => {
  onLocation(usePetrinautNavigation().state);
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
          initialState={{ selection: [{ type: "place", id: "Stage1" }] }}
        >
          {children}
        </TestHost>
      ),
    });
    const { selection } = editor!;
    expect(selection.has("Stage1")).toBe(true);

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

    act(() => actions.selectItem({ type: "place", id: "Queue" }));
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
    act(() => editor.keepPlaceVisualizerOpen("Queue"));
    act(() => editor.setVisualizerEditorFocus("Served", true));
    expect(editor.focusedVisualizerPlaceId).toBe("Served");
    expect([...editor.keptOpenVisualizerPlaceIds]).toEqual(["Queue"]);
    act(() => editor.setVisualizerEditorFocus("Stock", true));
    act(() => editor.setVisualizerEditorFocus("Served", false));
    expect(editor.focusedVisualizerPlaceId).toBe("Stock");
    act(() => editor.setVisualizerEditorFocus("Stock", false));
    expect(editor.focusedVisualizerPlaceId).toBeNull();
    expect([...editor.keptOpenVisualizerPlaceIds]).toEqual(["Queue"]);
  });

  it("keeps a window open idempotently and closes only that place's preview and focus", () => {
    act(() => editor.keepPlaceVisualizerOpen("Queue"));
    act(() => editor.keepPlaceVisualizerOpen("Queue"));
    act(() => editor.keepPlaceVisualizerOpen("Served"));
    act(() => editor.openPlaceVisualizer("Served"));
    act(() => editor.setVisualizerEditorFocus("Served", true));
    act(() => editor.closePlaceVisualizer("Queue"));
    expect([...editor.keptOpenVisualizerPlaceIds]).toEqual(["Served"]);
    expect(editor.openVisualizerPlaceId).toBe("Served");
    expect(editor.focusedVisualizerPlaceId).toBe("Served");
    act(() => editor.closePlaceVisualizer("Served"));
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
    act(() => editor.keepPlaceVisualizerOpen("Queue"));
    act(() => editor.keepPlaceVisualizerOpen("Served"));
    act(() => editor.keepPlaceVisualizerOpen("Stock"));
    act(() => editor.bringVisualizerToFront("Queue"));
    expect(editor.visualizerStack).toEqual(["Served", "Stock", "Queue"]);
    const stack = editor.visualizerStack;
    act(() => editor.bringVisualizerToFront("Queue"));
    expect(editor.visualizerStack).toBe(stack);
    act(() => editor.setVisualizerEditorFocus("Served", true));
    expect(editor.visualizerStack).toEqual(["Stock", "Queue", "Served"]);
    act(() => editor.setVisualizerEditorFocus("Served", false));
    act(() => editor.openPlaceVisualizer("Stock"));
    expect(editor.visualizerStack).toEqual(["Stock", "Queue", "Served"]);
    act(() => editor.closePlaceVisualizer("Served"));
    expect(editor.visualizerStack).toEqual(["Stock", "Queue"]);
    act(() => editor.setVisualizerEditorFocus("temporary", true));
    expect(editor.visualizerStack.at(-1)).toBe("temporary");
    expect(editor.keptOpenVisualizerPlaceIds.has("temporary")).toBe(false);
  });

  it("records Edit view switches without changing the mode or selection", () => {
    act(() => editor.setSelection(selectionOf("Queue")));
    recorded.length = 0;
    act(() => editor.setEditViewMode("definitions"));
    expect(editor.globalMode).toBe("edit");
    expect(editor.editViewMode).toBe("definitions");
    expect(editor.selection).toEqual(selectionOf("Queue"));
    expect(recorded).toEqual([
      { history: "push", intent: { cause: "user", action: "edit-view" } },
    ]);
    act(() => editor.setGlobalMode("simulate"));
    act(() => editor.setGlobalMode("edit"));
    expect(editor.editViewMode).toBe("definitions");
    act(() => editor.setEditViewMode("canvas"));
    expect(editor.selection).toEqual(selectionOf("Queue"));
  });

  const flushMicrotasks = () => act(async () => {});

  it("coalesces react-flow batched updates and records one entry per gesture", async () => {
    act(() => {
      editor.beginSelectionGesture();
      // Two callbacks from the same react-flow event burst.
      editor.setSelection(selectionOf("Queue"), { batch: "react-flow" });
      editor.setSelection(selectionOf("Queue", "Served"), {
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
      editor.setSelection(selectionOf("Stock"), { batch: "react-flow" });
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
      editor.setSelection(selectionOf("Shelf"));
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
      editor.setSelection(selectionOf("Queue"), { batch: "react-flow" });
    });
    await flushMicrotasks();
    expect(recorded).toHaveLength(1);

    // React Flow delivers the final selection change and the gesture end in
    // the same pointerup event — before the batch's microtask would run. The
    // gesture end must flush it as a continuation, not a discrete push.
    act(() => {
      editor.setSelection(selectionOf("Queue", "Served"), {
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
      editor.setSelection(selectionOf("Queue"), { batch: "react-flow" });
    });
    await flushMicrotasks();
    expect(recorded[0]?.intent.phase).toBe("start");

    // The pointer was released outside react-flow's handlers, so the gesture
    // must not keep marking later selections as continuations.
    act(() => {
      window.dispatchEvent(new Event("pointerup"));
    });
    act(() => {
      editor.setSelection(selectionOf("Served"), { batch: "react-flow" });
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
    const packer = { from: "@hashintel/warehouse", id: "Packer" };
    act(() => editor.setAddComponentMode(packer));

    expect(editor.editionMode).toBe("add-component");
    expect(editor.componentToAdd).toEqual(packer);
  });
});

describe("EditorProvider deep-link normalization", () => {
  it("strips unknown resources and stale selection items once, via replace", async () => {
    const recorded: RecordedNavigation[] = [];
    let editor: EditorContextValue;
    // "Queue" still exists; "Gone" was deleted from the net.
    const getItemType: SDCPNContextValue["getItemType"] = (id) =>
      id === "Queue" ? "place" : null;

    const view = render(
      <SDCPNContext.Provider value={makeSdcpnContextValue(getItemType)}>
        <TestHost
          recorded={recorded}
          initialState={{
            mode: "simulate",
            simulateResource: { type: "scenario", id: "missing_scenario" },
            selection: [
              { type: "place", id: "Queue" },
              { type: "place", id: "Gone" },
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
    expect(Array.from(editor!.selection.keys())).toEqual(["Queue"]);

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

  /** A net whose only place has `placeId`. */
  const netWithPlace = (placeId: string) => ({
    places: [
      {
        id: placeId,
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
  });

  it("opens a link's scenario and place by the ids it holds, with no rewrite", async () => {
    const recorded: RecordedNavigation[] = [];
    let editor: EditorContextValue;
    const getItemType: SDCPNContextValue["getItemType"] = (id) =>
      id === "Queue" ? "place" : null;
    const definition: SDCPN = {
      ...emptySdcpn,
      scenarios: [
        {
          id: "baseline",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: { type: "per_place", content: {} },
        },
      ],
    };

    // The editor view's selection cleanup runs its effect before the provider's.
    render(
      <SDCPNContext.Provider
        value={makeSdcpnContextValue(getItemType, definition)}
      >
        <ActiveNetContext.Provider
          value={{
            activeNet: netWithPlace("Queue"),
            activeComponentId: null,
            setActiveComponentId: () => {},
          }}
        >
          <TestHost
            recorded={recorded}
            initialState={{
              mode: "simulate",
              simulateResource: { type: "scenario", id: "baseline" },
              selection: [{ type: "place", id: "Queue" }],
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

    expect(
      recorded.filter((entry) => entry.intent.cause === "normalization"),
    ).toEqual([]);
    expect(editor!.simulateDrawer).toEqual({
      type: "view-scenario",
      scenarioId: "baseline",
    });
    expect(Array.from(editor!.selection.keys())).toEqual(["Queue"]);
  });

  it("reads an id of a link as written: one in another case names nothing", async () => {
    const recorded: RecordedNavigation[] = [];
    let editor: EditorContextValue;
    const getItemType: SDCPNContextValue["getItemType"] = (id) =>
      id === "Queue" ? "place" : null;
    const definition: SDCPN = {
      ...emptySdcpn,
      scenarios: [
        {
          id: "baseline",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: { type: "per_place", content: {} },
        },
      ],
    };

    render(
      <SDCPNContext.Provider
        value={makeSdcpnContextValue(getItemType, definition)}
      >
        <TestHost
          recorded={recorded}
          initialState={{
            mode: "simulate",
            simulateResource: { type: "scenario", id: "Baseline" },
            selection: [{ type: "place", id: "queue" }],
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

    const normalizations = recorded.filter(
      (entry) => entry.intent.cause === "normalization",
    );
    expect(normalizations).toHaveLength(1);
    expect(normalizations[0]?.history).toBe("replace");
    expect(editor!.simulateDrawer).toEqual({ type: "closed" });
    expect(Array.from(editor!.selection.keys())).toEqual([]);
  });

  it("looks a selected item up in the net that is open, not in another net that holds its id", async () => {
    const recorded: RecordedNavigation[] = [];
    let editor: EditorContextValue;
    // The root net holds the place `Buffer`. The component holds a type of
    // that id, and the place `Shelf`.
    const itemTypes: Record<string, Record<string, "place" | "type">> = {
      "": { Buffer: "place" },
      PackingLine: { Buffer: "type", Shelf: "place" },
    };
    const getItemType: SDCPNContextValue["getItemType"] = (id, componentId) =>
      componentId === undefined
        ? (itemTypes[""]?.[id] ?? itemTypes.PackingLine?.[id] ?? null)
        : (itemTypes[componentId ?? ""]?.[id] ?? null);

    render(
      <SDCPNContext.Provider value={makeSdcpnContextValue(getItemType)}>
        <ActiveNetContext.Provider
          value={{
            activeNet: netWithPlace("Shelf"),
            activeComponentId: "PackingLine",
            setActiveComponentId: () => {},
          }}
        >
          <TestHost
            recorded={recorded}
            initialState={{
              componentId: "PackingLine",
              selection: [
                { type: "place", id: "Shelf" },
                { type: "place", id: "Buffer" },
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
        </ActiveNetContext.Provider>
      </SDCPNContext.Provider>,
    );
    await act(async () => {});

    expect(
      recorded.filter((entry) => entry.intent.cause === "normalization"),
    ).toHaveLength(1);
    expect(Array.from(editor!.selection.keys())).toEqual(["Shelf"]);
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

describe("EditorProvider after a rename", () => {
  const scenario = (id: string) => ({
    id,
    scenarioParameters: [],
    parameterOverrides: {},
    initialState: { type: "per_place" as const, content: {} },
  });
  const metric = (id: string) => ({ id, code: "return 1;" });

  const renderEditor = (
    initialDefinition: SDCPN,
    initialState: Partial<PetrinautNavigationState>,
  ) => {
    const recorded: RecordedNavigation[] = [];
    let editor: EditorContextValue;
    let location: Readonly<PetrinautNavigationState>;
    const document = (definition: SDCPN) => (
      <SDCPNContext value={makeSdcpnContextValue(() => null, definition)}>
        <EditorProvider>
          <EditorContextGrabber
            onContextValue={(value) => {
              editor = value;
            }}
          />
          <LocationGrabber
            onLocation={(value) => {
              location = value;
            }}
          />
        </EditorProvider>
      </SDCPNContext>
    );
    const view = render(document(initialDefinition), {
      wrapper: ({ children }) => (
        <TestHost recorded={recorded} initialState={initialState}>
          {children}
        </TestHost>
      ),
    });
    return {
      editor: () => editor!,
      location: () => location!,
      normalizations: () =>
        recorded.filter((entry) => entry.intent.cause === "normalization"),
      /** Changes the document as an edit, an agent or an undo does. */
      change: (definition: SDCPN) =>
        act(() => view.rerender(document(definition))),
    };
  };

  it("keeps the open scenario open under its new id, and names it in the location", () => {
    const { editor, location, normalizations, change } = renderEditor(
      { ...emptySdcpn, scenarios: [scenario("baseline"), scenario("rush")] },
      {
        mode: "simulate",
        simulateView: "scenarios",
        simulateResource: { type: "scenario", id: "rush" },
      },
    );

    change({
      ...emptySdcpn,
      scenarios: [scenario("baseline"), scenario("peak")],
    });

    expect(editor().simulateDrawer).toEqual({
      type: "view-scenario",
      scenarioId: "peak",
    });
    expect(location().simulateResource).toEqual({
      type: "scenario",
      id: "peak",
    });
    expect(normalizations()).toEqual([
      {
        history: "replace",
        intent: { cause: "normalization", action: "simulation-resource" },
      },
    ]);
  });

  it("names the open metric by its new id in the location", () => {
    const { location, change } = renderEditor(
      { ...emptySdcpn, metrics: [metric("throughput")] },
      {
        mode: "simulate",
        simulateView: "metrics",
        simulateResource: { type: "metric", id: "throughput" },
      },
    );

    change({ ...emptySdcpn, metrics: [metric("served_per_hour")] });

    expect(location().simulateResource).toEqual({
      type: "metric",
      id: "served_per_hour",
    });
  });

  it("closes the drawer of a scenario that was removed where another was added", () => {
    const { editor, location, change } = renderEditor(
      { ...emptySdcpn, scenarios: [scenario("baseline"), scenario("rush")] },
      {
        mode: "simulate",
        simulateView: "scenarios",
        simulateResource: { type: "scenario", id: "rush" },
      },
    );

    change({
      ...emptySdcpn,
      scenarios: [scenario("baseline"), scenario("quiet"), scenario("night")],
    });

    expect(editor().simulateDrawer).toEqual({ type: "closed" });
    expect(location().simulateResource).toBeNull();
  });

  it("keeps the timeline on a metric whose id changed, through a later edit of the metrics", () => {
    const { editor, change } = renderEditor(
      { ...emptySdcpn, metrics: [metric("throughput"), metric("backlog")] },
      {},
    );
    act(() =>
      editor().setTimelineView({ kind: "metric", metricId: "backlog" }),
    );

    change({
      ...emptySdcpn,
      metrics: [metric("throughput"), metric("queue_length")],
    });

    expect(editor().timelineView).toEqual({
      kind: "metric",
      metricId: "queue_length",
    });

    change({
      ...emptySdcpn,
      metrics: [
        metric("throughput"),
        { ...metric("queue_length"), description: "Customers waiting." },
        metric("lost_sales"),
      ],
    });

    expect(editor().timelineView).toEqual({
      kind: "metric",
      metricId: "queue_length",
    });
  });

  it("leaves the timeline on its view when another metric's id changes", () => {
    const { editor, change } = renderEditor(
      { ...emptySdcpn, metrics: [metric("throughput"), metric("backlog")] },
      {},
    );
    act(() =>
      editor().setTimelineView({ kind: "metric", metricId: "backlog" }),
    );
    const { timelineView } = editor();

    change({
      ...emptySdcpn,
      metrics: [metric("served_per_hour"), metric("backlog")],
    });

    expect(editor().timelineView).toBe(timelineView);
  });
});
