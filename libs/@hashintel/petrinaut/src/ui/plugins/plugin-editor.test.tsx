/** @vitest-environment jsdom */
import { act, cleanup, screen } from "@testing-library/react";
import {
  type ReactNode,
  StrictMode,
  use,
  useLayoutEffect,
  useState,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  createReadableStore,
} from "@hashintel/petrinaut-core";

import { LanguageClientContext } from "../../react/lsp/context";
import {
  defaultPetrinautNavigationState,
  type PetrinautNavigationIntent,
} from "../../react/navigation/navigation";
import { useStore } from "../../react/shared/use-store";
import { EditorContext } from "../../react/state/editor-context";
import {
  createObjectViewRegistry,
  type ObjectViewRegistry,
} from "../object-views/object-view-registry";
import { ObjectViewsProvider } from "../object-views/object-views-provider";
import {
  ObjectViewsContext,
  useObjectView,
} from "../object-views/use-object-view";
import {
  definePetrinautPlugin,
  pluginService,
  type PluginHook,
} from "./define-petrinaut-plugin";
import { describeRefusal } from "./plugin-access";
import { useCanvasRegistration } from "./plugin-editor";
import { renderPlugins } from "./plugins-test-harness";
import { usePluginService } from "./running-plugins";

import type { CanvasController } from "../views/SDCPN/canvas-renderer";
import type { PluginDocument, PluginEditor, PluginNets } from "./plugin-access";
import type {
  Diagnostic,
  DiagnosticsSnapshot,
  PetrinautPatch,
  SDCPN,
} from "@hashintel/petrinaut-core";

const emptyNet: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

const place = {
  id: "p1",
  name: "Place",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
};

const DocumentPlugin = definePetrinautPlugin({
  id: "test.document",
  name: "Document",
  access: { document: "write" },
  provides: pluginService<PluginDocument>(),
});

const useDocumentPlugin: PluginHook<typeof DocumentPlugin> = (api) => ({
  provides: api.document,
});

const documentPlugin = DocumentPlugin(useDocumentPlugin);

const EditorPlugin = definePetrinautPlugin({
  id: "test.editor",
  name: "Editor",
  access: { editor: "write" },
  provides: pluginService<PluginEditor>(),
});

const useEditorPlugin: PluginHook<typeof EditorPlugin> = (api) => ({
  provides: api.editor,
});

const editorPlugin = EditorPlugin(useEditorPlugin);

const NetsPlugin = definePetrinautPlugin({
  id: "test.nets",
  name: "Nets",
  access: { nets: "write" },
  provides: pluginService<PluginNets>(),
});

const useNetsPlugin: PluginHook<typeof NetsPlugin> = (api) => ({
  provides: api.nets,
});

const netsPlugin = NetsPlugin(useNetsPlugin);

/** What the view's probe last saw: the plugins' services and the editor's mode setter. */
const probe: {
  document?: PluginDocument;
  editor?: PluginEditor;
  nets?: PluginNets;
  setGlobalMode?: (mode: "edit" | "simulate") => void;
} = {};

const Probe = () => {
  const document = usePluginService(DocumentPlugin);
  const editor = usePluginService(EditorPlugin);
  const nets = usePluginService(NetsPlugin);
  const { setGlobalMode } = use(EditorContext);
  useLayoutEffect(() => {
    probe.document = document;
    probe.editor = editor;
    probe.nets = nets;
    probe.setGlobalMode = setGlobalMode;
  });

  return null;
};

const editorOf = () => {
  if (!probe.editor) {
    throw new Error("The editor plugin has not published yet.");
  }

  return probe.editor;
};

const netsOf = () => {
  if (!probe.nets) {
    throw new Error("The nets plugin has not published yet.");
  }

  return probe.nets;
};

const documentOf = () => {
  if (!probe.document) {
    throw new Error("The document plugin has not published yet.");
  }

  return probe.document;
};

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });

  return { promise, resolve };
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(cleanup);

describe("plugin editor", () => {
  it("refuses a structural edit in Simulate mode and applies a scenario edit", () => {
    const { instance } = renderPlugins([documentPlugin], <Probe />);
    act(() => probe.setGlobalMode?.("simulate"));

    expect(documentOf().edit.addPlace(place)).toEqual({
      applied: false,
      reason: { kind: "simulate-mode" },
    });
    expect(
      documentOf().edit.addScenario({
        id: "scenario-1",
        name: "Default",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      }),
    ).toEqual({ applied: true, value: undefined });
    expect(instance.definition.get().places).toHaveLength(0);
    expect(instance.definition.get().scenarios).toHaveLength(1);
  });

  it("refuses an edit beyond composing, in an editor that only composes", () => {
    const { instance } = renderPlugins([documentPlugin], <Probe />, {
      rules: { edit: "compose" },
    });

    const refused = documentOf().edit.addPlace(place);

    expect(refused).toEqual({
      applied: false,
      reason: {
        kind: "host-restriction",
        message:
          "This editor only places and connects the components it is given.",
      },
    });
    expect(refused.applied ? "" : describeRefusal(refused.reason)).toContain(
      "only places and connects",
    );
    expect(documentOf().edit.commitNodePositions({ commits: [] })).toEqual({
      applied: true,
      value: undefined,
    });
    expect(instance.definition.get().places).toHaveLength(0);
  });

  it("refuses a title without a host setter, or while the editor is read-only", () => {
    renderPlugins([documentPlugin], <Probe />);
    expect(documentOf().setTitle("Renamed")).toEqual({
      applied: false,
      reason: { kind: "no-title-setter" },
    });
    cleanup();

    const setTitle = vi.fn();
    renderPlugins([documentPlugin], <Probe />, { netManagement: { setTitle } });
    act(() => probe.setGlobalMode?.("simulate"));
    expect(documentOf().setTitle("Renamed")).toEqual({
      applied: false,
      reason: { kind: "simulate-mode" },
    });

    act(() => probe.setGlobalMode?.("edit"));
    expect(documentOf().setTitle("Renamed")).toEqual({
      applied: true,
      value: undefined,
    });
    expect(setTitle).toHaveBeenCalledWith("Renamed");
  });

  it("frames the net after the layout applies", async () => {
    const frame = vi.fn(() => Promise.resolve("framed" as const));
    const Canvas = () => {
      const { registerController } = useCanvasRegistration();
      useLayoutEffect(() => {
        registerController({
          frameSceneAfterRender: frame,
        } as Partial<CanvasController> as CanvasController);
      }, [registerController]);

      return null;
    };
    const { instance } = renderPlugins(
      [documentPlugin],
      <>
        <Probe />
        <Canvas />
      </>,
    );
    const layout = deferred<{ commitCount: number }>();
    vi.spyOn(instance.commands, "applyAutoLayout").mockReturnValue(
      layout.promise,
    );

    const result = documentOf().edit.applyAutoLayout();
    await Promise.resolve();
    expect(frame).not.toHaveBeenCalled();

    layout.resolve({ commitCount: 2 });
    expect(await result).toEqual({
      applied: true,
      value: { commitCount: 2 },
    });
    expect(frame).toHaveBeenCalledOnce();
  });

  it("reads the handle's own net and its changes, also once the instance has let go of it", () => {
    const { instance } = renderPlugins([documentPlugin], <Probe />);
    const { handle } = documentOf();
    const changes: (readonly PetrinautPatch[] | undefined)[] = [];
    const unsubscribe = handle.subscribe((event) =>
      changes.push(event.patches),
    );
    expect(handle.doc()).toBe(instance.handle.doc());

    // What a strict-mode remount does: the instance's own stores then stop
    // reporting, and the handle does not.
    instance.dispose();
    documentOf().edit.addPlace(place);

    expect(handle.doc()?.places).toHaveLength(1);
    expect(handle.doc()).toBe(instance.handle.doc());
    expect(changes).toHaveLength(1);
    expect(changes[0]?.[0]).toMatchObject({ op: "add", path: ["places", 0] });
    unsubscribe();
  });

  it("returns the net it checked, which tells a caller the document changed meanwhile", async () => {
    const diagnostics = deferred<DiagnosticsSnapshot>();
    const requestDiagnostics = vi.fn(() => diagnostics.promise);
    const FakeLanguageClient = ({ children }: { children: ReactNode }) => (
      <LanguageClientContext
        value={{ ...use(LanguageClientContext), requestDiagnostics }}
      >
        {children}
      </LanguageClientContext>
    );
    renderPlugins([documentPlugin], <Probe />, { Around: FakeLanguageClient });
    const checked = documentOf().net.get();

    const result = documentOf().diagnose();
    documentOf().edit.addPlace(place);
    diagnostics.resolve({ byUri: new Map(), total: 0, errorCount: 0 });
    const { net } = await result;

    expect(requestDiagnostics).toHaveBeenCalledWith(
      checked,
      documentOf().extensions,
    );
    expect(net).toBe(checked);
    expect(net).not.toBe(documentOf().net.get());
  });

  it("follows the editor's diagnostics and wakes a subscriber only when they change", () => {
    const published = createReadableStore<DiagnosticsSnapshot>({
      byUri: new Map(),
      total: 0,
      errorCount: 0,
    });
    const FakeLanguageClient = ({ children }: { children: ReactNode }) => (
      <LanguageClientContext
        value={{
          ...use(LanguageClientContext),
          diagnostics: useStore(published),
        }}
      >
        {children}
      </LanguageClientContext>
    );
    renderPlugins([documentPlugin], <Probe />, { Around: FakeLanguageClient });
    const seen: DiagnosticsSnapshot[] = [];
    documentOf().diagnostics.subscribe((snapshot) => seen.push(snapshot));
    expect(documentOf().diagnostics.get()).toBe(published.get());

    const diagnostic: Diagnostic = {
      range: {
        start: { line: 0, character: 0 },
        end: { line: 0, character: 1 },
      },
      message: "Cannot find name 'x'.",
      severity: 1,
    };
    const next: DiagnosticsSnapshot = {
      byUri: new Map([
        ["inmemory://sdcpn/transitions/t1/lambda.ts", [diagnostic]],
      ]),
      total: 1,
      errorCount: 1,
    };
    act(() => published.set(next));
    expect(documentOf().diagnostics.get()).toBe(next);

    // The editor renders again with the same snapshot.
    act(() => probe.setGlobalMode?.("simulate"));
    expect(seen).toEqual([next]);
  });

  it("reads where the editor is, wakes a subscriber only when it moves, and moves it", () => {
    const { instance } = renderPlugins([editorPlugin], <Probe />);
    const seen: string[] = [];
    editorOf().navigation.subscribe((state) => seen.push(state.mode));
    expect(editorOf().navigation.get().mode).toBe("edit");

    act(() => probe.setGlobalMode?.("simulate"));
    act(() => probe.setGlobalMode?.("simulate"));
    expect(seen).toEqual(["simulate"]);

    act(() => editorOf().navigate({ mode: "edit" }));
    expect(editorOf().navigation.get().mode).toBe("edit");
    act(() =>
      editorOf().navigate((current) => ({
        ...current,
        overlay: { type: "user-settings", section: "plugins" },
      })),
    );
    expect(editorOf().navigation.get().overlay).toEqual({
      type: "user-settings",
      section: "plugins",
    });

    act(() => instance.mutations.addPlace(place));
    const placeId = instance.definition.get().places[0]!.id;
    act(() =>
      editorOf().reveal({
        kind: "selection",
        item: { type: "place", id: placeId },
      }),
    );
    expect(editorOf().navigation.get().selection).toEqual([
      { type: "place", id: placeId },
    ]);
    expect(seen).toEqual(["simulate", "edit", "edit", "edit"]);
  });

  it("highlights an object wherever the editor shows it, until the call is ended", () => {
    const objectViews = createObjectViewRegistry();
    const PlaceView = () => (
      <p ref={useObjectView({ type: "place", id: "p1" })}>Place</p>
    );
    renderPlugins(
      [editorPlugin],
      <>
        <Probe />
        <PlaceView />
      </>,
      {
        Around: ({ children }) => (
          <ObjectViewsContext value={objectViews}>
            {children}
          </ObjectViewsContext>
        ),
      },
    );
    const view = screen.getByText("Place");

    const end = editorOf().highlight([{ type: "place", id: "p1" }]);
    expect(view.hasAttribute("data-object-highlighted")).toBe(true);
    end();
    expect(view.hasAttribute("data-object-highlighted")).toBe(false);
  });

  it("ends what a plugin left highlighted when the plugin stops", () => {
    const objectViews = createObjectViewRegistry();
    const PlaceView = () => (
      <p ref={useObjectView({ type: "place", id: "p1" })}>Place</p>
    );
    const { rerender } = renderPlugins(
      [editorPlugin],
      <>
        <Probe />
        <PlaceView />
      </>,
      {
        Around: ({ children }) => (
          <ObjectViewsContext value={objectViews}>
            {children}
          </ObjectViewsContext>
        ),
      },
    );

    const editor = editorOf();
    const isHighlighted = () =>
      screen.getByText("Place").hasAttribute("data-object-highlighted");
    editor.highlight([{ type: "place", id: "p1" }]);
    expect(isHighlighted()).toBe(true);

    rerender([], <PlaceView />);
    expect(isHighlighted()).toBe(false);

    // Such as the reply to a request it made while it ran.
    editor.highlight([{ type: "place", id: "p1" }]);
    expect(isHighlighted()).toBe(false);
  });

  it("starts a document that opens with nothing highlighted", () => {
    const seen: { objectViews?: ObjectViewRegistry } = {};
    const RegistryProbe = () => {
      const objectViews = use(ObjectViewsContext);
      useLayoutEffect(() => {
        seen.objectViews = objectViews;
      });

      return null;
    };
    const PlaceView = () => (
      <p ref={useObjectView({ type: "place", id: "p1" })}>Place</p>
    );
    const view = (
      <>
        <RegistryProbe />
        <PlaceView />
      </>
    );
    const { rerender } = renderPlugins([], view, {
      Around: ObjectViewsProvider,
    });

    seen.objectViews?.highlight([{ type: "place", id: "p1" }]);
    expect(
      screen.getByText("Place").hasAttribute("data-object-highlighted"),
    ).toBe(true);

    rerender(
      [],
      view,
      createPetrinaut({
        document: createJsonDocHandle({ initial: emptyNet }),
      }),
    );
    expect(
      screen.getByText("Place").hasAttribute("data-object-highlighted"),
    ).toBe(false);
  });

  it("names the first field a navigation changes by value, so an equal new selection is no change", () => {
    const intents: PetrinautNavigationIntent[] = [];
    renderPlugins([editorPlugin], <Probe />, {
      navigation: {
        state: defaultPetrinautNavigationState,
        onNavigate: (_update, { intent }) => {
          intents.push(intent);
        },
      },
    });

    act(() => editorOf().navigate({ simulateView: "metrics", selection: [] }));
    act(() =>
      editorOf().navigate((current) => ({
        ...current,
        selection: [...current.selection],
        simulateView: "scenarios",
      })),
    );

    expect(intents).toEqual([
      { cause: "user", action: "simulation-view" },
      { cause: "user", action: "simulation-view" },
    ]);
  });

  it("lists the host's nets and wakes a subscriber only when the list changes", () => {
    const net = { netId: "a", title: "A", lastUpdated: "2026-01-01T00:00:00Z" };
    const netManagement = { existingNets: [net] };
    const { rerender } = renderPlugins([netsPlugin], <Probe />, {
      netManagement,
    });
    const seen: string[][] = [];
    netsOf().existing.subscribe((nets) =>
      seen.push(nets.map(({ title }) => title)),
    );
    expect(netsOf().existing.get()).toEqual([net]);

    // The host renders again with a new array of the same nets.
    netManagement.existingNets = [{ ...net }];
    rerender();
    expect(seen).toEqual([]);

    netManagement.existingNets = [{ ...net, title: "Renamed" }];
    rerender();
    expect(seen).toEqual([["Renamed"]]);
  });

  it("has the host create a net and open one, and drops the selection each time", () => {
    const createNewNet = vi.fn();
    const loadPetriNet = vi.fn();
    const { instance } = renderPlugins([netsPlugin, editorPlugin], <Probe />, {
      netManagement: { createNewNet, loadPetriNet },
    });
    act(() => instance.mutations.addPlace(place));
    const item = {
      type: "place" as const,
      id: instance.definition.get().places[0]!.id,
    };
    const select = () => {
      act(() => editorOf().reveal({ kind: "selection", item }));
      expect(editorOf().navigation.get().selection).toEqual([item]);
    };
    const petriNetDefinition = instance.definition.get();

    select();
    act(() => netsOf().create({ title: "Copy", petriNetDefinition }));
    expect(createNewNet).toHaveBeenCalledWith({
      title: "Copy",
      petriNetDefinition,
    });
    expect(editorOf().navigation.get().selection).toEqual([]);

    select();
    act(() => netsOf().open("a"));
    expect(loadPetriNet).toHaveBeenCalledWith("a");
    expect(editorOf().navigation.get().selection).toEqual([]);
  });

  it("fits the view to a created net once its canvas registers, when asked to frame", () => {
    const frame = vi.fn(() => Promise.resolve("framed" as const));
    const controller = {
      frameSceneAfterRender: frame,
    } as Partial<CanvasController> as CanvasController;
    const canvas: { register?: (next: CanvasController | null) => void } = {};
    const Canvas = () => {
      const { registerController } = useCanvasRegistration();
      useLayoutEffect(() => {
        canvas.register = registerController;
      });

      return null;
    };
    const { instance } = renderPlugins(
      [netsPlugin],
      <>
        <Probe />
        <Canvas />
      </>,
    );
    const petriNetDefinition = instance.definition.get();

    act(() => netsOf().create({ title: "Plain", petriNetDefinition }));
    canvas.register?.(controller);
    expect(frame).not.toHaveBeenCalled();

    act(() =>
      netsOf().create(
        { title: "Laid out", petriNetDefinition },
        { frame: true },
      ),
    );
    canvas.register?.(controller);
    expect(frame).toHaveBeenCalledOnce();
  });

  it("gives a host's layout effect the read-only reason of the same commit", () => {
    const refusals: (string | null)[] = [];
    const ModePlugin = definePetrinautPlugin({
      id: "test.mode",
      name: "Mode",
      access: { document: "write" },
      provides: pluginService<() => void>(),
    });
    const useModePlugin: PluginHook<typeof ModePlugin> = (api) => {
      const [bumps, setBumps] = useState(0);
      useLayoutEffect(() => {
        if (bumps > 0) {
          const result = api.document.edit.addPlace(place);
          refusals.push(result.applied ? null : result.reason.kind);
        }
      }, [api, bumps]);

      return { provides: () => setBumps((count) => count + 1) };
    };
    const Switch = () => {
      const bump = usePluginService(ModePlugin);
      const { setGlobalMode } = use(EditorContext);

      return (
        <button
          type="button"
          onClick={() => {
            setGlobalMode("simulate");
            bump?.();
          }}
        >
          simulate
        </button>
      );
    };

    renderPlugins([ModePlugin(useModePlugin)], <Switch />);
    act(() => screen.getByRole("button", { name: "simulate" }).click());

    expect(refusals).toEqual(["simulate-mode"]);
  });
});

it("lets a plugin highlight from an effect of its hook, also when Strict Mode runs it twice", () => {
  const EffectPlugin = definePetrinautPlugin({
    id: "test.effect",
    name: "Effect",
    access: { editor: "write" },
  });
  const useEffectPlugin: PluginHook<typeof EffectPlugin> = ({ editor }) => {
    useLayoutEffect(
      () => editor.highlight([{ type: "place", id: "p1" }]),
      [editor],
    );

    return {};
  };
  const effectPlugin = EffectPlugin(useEffectPlugin);
  const PlaceView = () => (
    <p ref={useObjectView({ type: "place", id: "p1" })}>Place</p>
  );
  renderPlugins([effectPlugin], <PlaceView />, {
    Around: ObjectViewsProvider,
    wrapper: StrictMode,
  });

  expect(
    screen.getByText("Place").hasAttribute("data-object-highlighted"),
  ).toBe(true);
});
