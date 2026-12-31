/** @vitest-environment jsdom */
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { use } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createReadableStore } from "@hashintel/petrinaut-core";
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { SDCPNContext } from "../../react/document/sdcpn-context";
import { EventPlaybackContext } from "../../react/event-playback/context";
import { LanguageClientContext } from "../../react/lsp/context";
import { SimulationContext } from "../../react/simulation/context";
import { definePetrinautPlugin } from "../plugins/define-petrinaut-plugin";
import { animatedScenePlugin } from "../plugins/optional/animated-scene-plugin";
import { mountAnimatedScene } from "../plugins/optional/animated-scene-plugin/picture";
import { defineVisualizer } from "../plugins/plugin-visualizer";
import { renderPlugins } from "../plugins/plugins-test-harness";
import { NetStateVisualization } from "./net-state-visualization";

import type { InitialMarking } from "../../react/simulation/context";
import type {
  PluginVisualizer,
  VisualizerFrame,
  VisualizerProgress,
  VisualizerSurface,
} from "../plugins/plugin-visualizer";
import type {
  EventPlaybackSnapshot,
  EventSimulation,
  HirVisualizerContext,
  Place,
  SDCPN,
  SimulationFrameReader,
  ViewLanguage,
} from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

// Record the frames the real plugin receives without loading WebGL in jsdom.
vi.mock("../plugins/optional/animated-scene-plugin/picture", () => ({
  mountAnimatedScene: vi.fn(),
}));

/** A dock that `Load` empties into a truck. */
const definition: SDCPN = {
  places: [
    {
      id: "dock",
      name: "Dock",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    {
      id: "truck",
      name: "Truck",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "load",
      name: "Load",
      inputArcs: [{ placeId: "dock", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "truck", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const language: ViewLanguage = {
  root: "Floor.Plan",
  elements: {
    "Floor.Plan": { attributes: {}, children: "elements" },
    crate: { attributes: { size: "number" } },
  },
};

/** A visualizer that reads the code with the editor's parser and writes down what its pictures draw. */
const recordingVisualizer = () => {
  const surfaces: VisualizerSurface[] = [];
  const frames: VisualizerFrame[] = [];
  const drawn: string[] = [];
  const visualizer = defineVisualizer<string>({
    async compile(code, { lowerView }) {
      const lowered = await lowerView(code, language);
      return lowered.ok ? { ok: true, compiled: code } : lowered;
    },
    mount(surface) {
      surfaces.push(surface);
      return (frame) => {
        const { Dock, Truck } = frame.state.places;
        frames.push(frame);
        drawn.push(
          `dock=${Dock?.count} truck=${Truck?.count} after ${frame.firings.length}${frame.animate ? "" : " at once"}`,
        );
      };
    },
  });
  return { visualizer, surfaces, frames, drawn };
};

const floorPlugin = (visualizer: PluginVisualizer) =>
  definePetrinautPlugin(
    { id: "example.floor", name: "Floor plan", visualizer: true },
    { visualizer },
  );

/** Runs `change`, then lets the plugin read the code and the browser paint. */
const paintAfter = async <T,>(change: () => T): Promise<T> => {
  const result = await act(async () => change());
  await act(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );
  return result;
};

// Lowered here as the language worker lowers it, with the context it is given.
const requestVisualizerHir = (
  code: string,
  context: HirVisualizerContext,
  viewLanguage?: ViewLanguage,
) => Promise.resolve(lowerVisualizerToHir(code, context, viewLanguage));

/** The contexts a picture reads, over `definition`, with what a test sets. */
const Contexts = ({
  children,
  initialMarking = {},
  eventSimulation = null,
  playbackStore,
}: {
  children: ReactNode;
  initialMarking?: InitialMarking;
  eventSimulation?: EventSimulation | null;
  playbackStore?: ReturnType<typeof createReadableStore<EventPlaybackSnapshot>>;
}) => {
  const sdcpn = use(SDCPNContext);
  const languageClient = use(LanguageClientContext);
  const simulation = use(SimulationContext);
  const playback = use(EventPlaybackContext);
  return (
    <LanguageClientContext value={{ ...languageClient, requestVisualizerHir }}>
      <SDCPNContext value={{ ...sdcpn, petriNetDefinition: definition }}>
        <SimulationContext
          value={{ ...simulation, initialMarking, eventSimulation }}
        >
          <EventPlaybackContext
            value={{
              ...playback,
              playbackStore: playbackStore ?? playback.playbackStore,
            }}
          >
            {children}
          </EventPlaybackContext>
        </SimulationContext>
      </SDCPNContext>
    </LanguageClientContext>
  );
};

const picture = (code: string, plugin = "example.floor", net = definition) => (
  <NetStateVisualization
    net={net}
    code={code}
    plugin={plugin}
    path={[]}
    size={{ width: 200, height: 120 }}
  />
);

/** A frame with the count of each place. */
const frameOf = (counts: Record<string, number>): SimulationFrameReader =>
  ({
    number: 0,
    time: 0,
    getPlaceTokenCount: (placeId: string) => counts[placeId] ?? 0,
    getPlaceTokens: (_place: Place) => [],
    getTransitionState: () => null,
    toFrameState: () => ({ number: 0, places: {} }),
  }) as unknown as SimulationFrameReader;

/** A discrete run that loads one crate per second, from three on the dock. */
const loadingRun = (): EventSimulation => {
  const stateOfEvent = (index: number) =>
    frameOf({ dock: 3 - index, truck: index });
  return {
    clock: "time",
    continuity: "discrete",
    trace: createReadableStore({ eventCount: 4, coveredTime: 3, latest: null }),
    getEvent: (index: number) =>
      index < 0 || index > 3
        ? null
        : {
            index,
            time: index,
            kind: index === 0 ? "initial" : "firing",
            firedTransitionIds: index === 0 ? [] : ["load"],
          },
    findEventIndexAt: (time: number) => Math.min(3, Math.floor(time)),
    findDiscreteEventAtOrBefore: (index: number) => index,
    findDiscreteEventAfter: (index: number) => (index < 3 ? index + 1 : null),
    getEventState: stateOfEvent,
    getStateAt: (time: number) => stateOfEvent(Math.min(3, Math.floor(time))),
  } as unknown as EventSimulation;
};

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  vi.unstubAllGlobals();
});

describe("a visualizer that names a plugin", () => {
  it("is read and drawn by the plugin, on a canvas of the picture's size", async () => {
    const { visualizer, surfaces, frames, drawn } = recordingVisualizer();
    const code =
      "return <Floor.Plan><crate size={places.Dock.count} /></Floor.Plan>;";
    await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts initialMarking={{ dock: 4 }}>{picture(code)}</Contexts>,
      ),
    );

    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]?.canvas).toBe(document.querySelector("canvas"));
    // A group and no image: a screen reader reaches the canvas inside it.
    expect(
      screen
        .getByRole("group", { name: /^Visualizer drawn by the .+ plugin$/ })
        .contains(surfaces[0]!.canvas),
    ).toBe(true);
    expect(drawn).toEqual(["dock=4 truck=0 after 0 at once"]);
    expect(frames[0]).toMatchObject({
      compiled: code,
      size: { width: 200, height: 120 },
      state: { parameters: {} },
    });
  });

  it("keeps the last code that read under the first problem of code that does not", async () => {
    const { visualizer, surfaces, frames } = recordingVisualizer();
    const view = (code: string) => <Contexts>{picture(code)}</Contexts>;
    const { rerender } = await paintAfter(() =>
      renderPlugins([floorPlugin(visualizer)], view("return <Floor.Plan />;")),
    );

    await paintAfter(() =>
      rerender(undefined, view("return <Floor.Plan><box /></Floor.Plan>;")),
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "`<box>` cannot be drawn by a visualizer. Use Floor.Plan with crate.",
    );
    expect(frames.at(-1)?.compiled).toBe("return <Floor.Plan />;");

    await paintAfter(() =>
      rerender(undefined, view("return <Floor.Plan><crate /></Floor.Plan>;")),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(frames.at(-1)).toMatchObject({
      compiled: "return <Floor.Plan><crate /></Floor.Plan>;",
      animate: false,
    });
    // One picture drew both.
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]?.signal.aborted).toBe(false);
  });

  it("is given empty code as any other, to say what it makes of it", async () => {
    const visualizer = defineVisualizer({
      compile: (code) =>
        code === ""
          ? { ok: false, diagnostics: [{ message: "Draw a `<Floor.Plan>`." }] }
          : { ok: true, compiled: code },
      mount: () => () => {},
    });
    await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts>{picture("")}</Contexts>,
      ),
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Draw a `<Floor.Plan>`.",
    );
  });

  it("is given the firings play passes, and where the view was put at once", async () => {
    const { visualizer, frames, drawn } = recordingVisualizer();
    const playbackStore = createReadableStore<EventPlaybackSnapshot>({
      playState: "Paused",
      time: 0,
      speed: 2,
      mode: "viewOnly",
      continues: false,
    });
    await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts eventSimulation={loadingRun()} playbackStore={playbackStore}>
          {picture("return <Floor.Plan />;")}
        </Contexts>,
      ),
    );
    expect(drawn).toEqual(["dock=3 truck=0 after 0 at once"]);

    const move = (time: number, continues: boolean) =>
      paintAfter(() =>
        playbackStore.set({ ...playbackStore.get(), time, continues }),
      );
    await move(0.6, true);
    await move(2.1, true);
    await move(1.5, false);

    expect(drawn.slice(1)).toEqual([
      "dock=3 truck=0 after 0",
      "dock=1 truck=2 after 2",
      "dock=2 truck=1 after 0 at once",
    ]);
    expect(frames[2]).toMatchObject({
      time: 2.1,
      speed: 2,
      firings: [
        { time: 1, transitions: ["Load"] },
        { time: 2, transitions: ["Load"] },
      ],
    });

    // A plugin still receives the firing on a paused forward step by default.
    await move(2, true);
    expect(frames.at(-1)).toMatchObject({
      time: 2,
      animate: true,
      firings: [{ time: 2, transitions: ["Load"] }],
    });
  });

  it("lands on paused scene steps and animates the next firing after resuming", async () => {
    const frames: VisualizerFrame[] = [];
    vi.mocked(mountAnimatedScene).mockReturnValueOnce((frame) => {
      frames.push(frame);
    });
    const playbackStore = createReadableStore<EventPlaybackSnapshot>({
      playState: "Paused",
      time: 0,
      speed: 1,
      mode: "viewOnly",
      continues: false,
    });
    await paintAfter(() =>
      renderPlugins(
        [animatedScenePlugin],
        <Contexts eventSimulation={loadingRun()} playbackStore={playbackStore}>
          {picture(
            "return <Visualizer.Scene><box /></Visualizer.Scene>;",
            animatedScenePlugin.manifest.id,
          )}
        </Contexts>,
      ),
    );
    await waitFor(() => expect(frames.at(-1)).toMatchObject({ time: 0 }));
    const move = (
      time: number,
      playState: EventPlaybackSnapshot["playState"],
    ) =>
      paintAfter(() =>
        playbackStore.set({
          ...playbackStore.get(),
          time,
          playState,
          continues: true,
        }),
      );
    await move(1, "Paused");
    expect(frames.at(-1)).toMatchObject({
      time: 1,
      animate: false,
      firings: [],
    });
    await move(0, "Paused");
    expect(frames.at(-1)).toMatchObject({
      time: 0,
      animate: false,
      firings: [],
    });
    await move(1, "Playing");
    expect(frames.at(-1)).toMatchObject({
      time: 1,
      animate: true,
      firings: [{ time: 1 }],
    });
    // Reaching the end pauses playback on the same tick as the last firing.
    await move(3, "Paused");
    expect(frames.at(-1)).toMatchObject({
      time: 3,
      animate: true,
      firings: [{ time: 2 }, { time: 3 }],
    });
    // Changing speed while that move finishes is not another step.
    await paintAfter(() =>
      playbackStore.set({ ...playbackStore.get(), speed: 2 }),
    );
    expect(frames.at(-1)).toMatchObject({
      time: 3,
      speed: 2,
      animate: true,
      firings: [],
    });
  });

  it("stops and resumes animation when reduced motion changes during playback", async () => {
    const media = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal("matchMedia", () => media);
    const { visualizer, drawn } = recordingVisualizer();
    const playbackStore = createReadableStore<EventPlaybackSnapshot>({
      playState: "Paused",
      time: 0,
      speed: 1,
      mode: "viewOnly",
      continues: false,
    });
    await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts eventSimulation={loadingRun()} playbackStore={playbackStore}>
          {picture("return <Floor.Plan />;")}
        </Contexts>,
      ),
    );
    const playTo = (time: number) =>
      paintAfter(() =>
        playbackStore.set({ ...playbackStore.get(), time, continues: true }),
      );
    const reduceMotion = (matches: boolean) =>
      paintAfter(() => {
        media.matches = matches;
        media.dispatchEvent(new Event("change"));
      });

    await playTo(1.1);
    expect(drawn.at(-1)).toBe("dock=2 truck=1 after 1");

    // The preference change alone must settle the picture, even at the same time.
    await reduceMotion(true);
    expect(drawn.at(-1)).toBe("dock=2 truck=1 after 0 at once");
    await playTo(2.1);
    expect(drawn.at(-1)).toBe("dock=1 truck=2 after 0 at once");

    await reduceMotion(false);
    await playTo(3);
    expect(drawn.at(-1)).toBe("dock=0 truck=3 after 1");
  });

  it("labels a load that takes a moment, and covers the picture when asked", async () => {
    const { visualizer, surfaces } = recordingVisualizer();
    await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts>{picture("return <Floor.Plan />;")}</Contexts>,
      ),
    );
    const show = (progress: VisualizerProgress | null) =>
      act(() => surfaces[0]?.showProgress(progress));
    const loading = { label: "Loading models", done: 3, total: 12 };
    const covered = () => document.querySelector("[data-picture-cover]");

    show(loading);
    expect(screen.queryByRole("progressbar")).toBeNull();
    const bar = await screen.findByRole("progressbar", {
      name: "Loading models",
    });
    expect(bar.textContent).toBe("Loading models, 3 of 12");
    expect(bar.getAttribute("aria-valuenow")).toBe("3");
    expect(covered()).toBeNull();

    // A view that has moved shows its axes in the corner the label was in.
    expect(bar.style.bottom).toBe("8px");
    act(() =>
      surfaces[0]?.showViewControls({
        dragMoves: false,
        setDragMoves: () => {},
        zoomIn: () => {},
        zoomOut: () => {},
        reset: () => {},
      }),
    );
    expect(bar.style.bottom).toBe("80px");

    show({ ...loading, cover: true });
    expect(covered()?.textContent).toBe("Loading models, 3 of 12");
    show(null);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(covered()).toBeNull();
  });

  it("shows the choice a picture offers in its corner, until it takes it away", async () => {
    const { visualizer, surfaces } = recordingVisualizer();
    await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts>{picture("return <Floor.Plan />;")}</Contexts>,
      ),
    );
    const menu = () => document.querySelector("[data-picture-choice]");
    act(() =>
      surfaces[0]?.showChoice({
        label: "Camera",
        options: ["Overview", "Close up"],
        selected: "Close up",
        select: () => {},
      }),
    );
    expect(menu()?.textContent).toContain("Camera");
    expect(menu()?.textContent).toContain("Close up");
    expect(screen.getByRole("combobox", { name: "Camera" })).toBeDefined();
    act(() => surfaces[0]?.showChoice(null));
    expect(menu()).toBeNull();
  });

  it("opens the light a picture offers from its view controls, and resets it", async () => {
    const { visualizer, surfaces } = recordingVisualizer();
    await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts>{picture("return <Floor.Plan />;")}</Contexts>,
      ),
    );
    const set = vi.fn();
    const reset = vi.fn();
    const offer = (changed: boolean) =>
      act(() =>
        surfaces[0]?.showLightControls({
          presets: ["Original", "Bright"],
          preset: changed ? null : "Original",
          choosePreset: () => {},
          sliders: [
            {
              id: "haze",
              label: "Haze",
              value: changed ? 40 : 0,
              min: 0,
              max: 100,
              step: 5,
              text: changed ? "40%" : "Off",
            },
          ],
          set,
          reset: changed ? reset : null,
        }),
      );
    offer(false);
    // A picture whose view does not move still has its light button.
    expect(screen.queryByRole("button", { name: "Zoom in" })).toBeNull();
    const button = screen.getByRole("button", { name: "Lighting" });
    act(() => button.click());
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const resetButton = await screen.findByRole("button", {
      name: "Reset lighting",
    });
    expect(resetButton.getAttribute("aria-disabled")).toBe("true");
    const haze = screen.getByRole("slider", { name: /Haze/ });
    act(() => {
      haze.focus();
      haze.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    expect(set).toHaveBeenLastCalledWith("haze", 5);

    // Escape closes the panel, and the editor, which closes the picture on it, never hears it.
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    act(() => {
      haze.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    window.removeEventListener("keydown", heard);
    expect(heard).not.toHaveBeenCalled();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
    act(() => button.click());
    await screen.findByRole("button", { name: "Reset lighting" });

    // Escape on the button, with the panel open, closes only the panel.
    act(() => {
      button.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    act(() => button.click());
    await screen.findByRole("button", { name: "Reset lighting" });

    // Escape in the open preset menu closes the menu, and leaves the panel open.
    const presets = screen.getByRole("combobox", { name: "Lighting preset" });
    act(() => presets.click());
    const option = await screen.findByRole("option", { name: "Bright" });
    window.addEventListener("keydown", heard);
    act(() => {
      option.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    window.removeEventListener("keydown", heard);
    expect(heard).not.toHaveBeenCalled();
    expect(button.getAttribute("aria-expanded")).toBe("true");

    offer(true);
    expect(button.dataset.changed).toBe("true");
    expect(
      screen.getByRole("combobox", { name: "Lighting preset" }).textContent,
    ).toContain("Custom");
    act(() => screen.getByRole("button", { name: "Reset lighting" }).click());
    expect(reset).toHaveBeenCalledOnce();

    // Camera controls stay mounted when Realistic materials is switched off.
    act(() =>
      surfaces[0]?.showViewControls({
        dragMoves: false,
        setDragMoves: () => {},
        zoomIn: () => {},
        zoomOut: () => {},
        reset: null,
      }),
    );
    act(() => surfaces[0]?.showLightControls(null));
    expect(screen.queryByRole("button", { name: "Lighting" })).toBeNull();
    offer(false);
    expect(
      screen
        .getByRole("button", { name: "Lighting" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });

  describe.each([
    ["a run", loadingRun()],
    ["a net without a run", null],
  ])("whose code names a place, over %s", (_case, eventSimulation) => {
    const renamed: SDCPN = {
      ...definition,
      places: definition.places.map((place) =>
        place.id === "dock" ? { ...place, name: "Bay" } : place,
      ),
    };

    /** A picture of the place its code names, in a view that is put where a test says. */
    const drawPlace = async () => {
      const surfaces: VisualizerSurface[] = [];
      const drawn: string[] = [];
      const visualizer = defineVisualizer<string>({
        compile: (code, { net }) =>
          net.places.some(({ name }) => name === code)
            ? { ok: true, compiled: code }
            : { ok: false, diagnostics: [{ message: `No place ${code}.` }] },
        mount(surface) {
          surfaces.push(surface);
          return ({ compiled, state }) => {
            const place = state.places[compiled];
            if (!place) {
              throw new Error(`no place ${compiled}`);
            }
            drawn.push(`${compiled}=${place.count}`);
          };
        },
      });
      const playbackStore = createReadableStore<EventPlaybackSnapshot>({
        playState: "Paused",
        time: 0,
        speed: 1,
        mode: "viewOnly",
        continues: false,
      });
      const view = (code: string, net: SDCPN) => (
        <Contexts
          initialMarking={{ dock: 3 }}
          eventSimulation={eventSimulation}
          playbackStore={playbackStore}
        >
          {picture(code, "example.floor", net)}
        </Contexts>
      );
      const { rerender } = await paintAfter(() =>
        renderPlugins([floorPlugin(visualizer)], view("Dock", definition)),
      );
      return {
        surfaces,
        drawn,
        show: (code: string, net: SDCPN) =>
          paintAfter(() => rerender(undefined, view(code, net))),
        moveTo: (time: number) =>
          paintAfter(() => playbackStore.set({ ...playbackStore.get(), time })),
      };
    };

    it("draws on through a rename the code follows, and its undo", async () => {
      const { surfaces, drawn, show } = await drawPlace();
      expect(drawn.at(-1)).toBe("Dock=3");
      await show("Bay", renamed);
      expect(drawn.at(-1)).toBe("Bay=3");
      await show("Dock", definition);
      expect(drawn.at(-1)).toBe("Dock=3");

      expect(screen.queryByRole("alert")).toBeNull();
      expect(surfaces).toHaveLength(1);
      expect(surfaces[0]?.signal.aborted).toBe(false);
    });

    it("goes on with the names of before a rename the code does not follow", async () => {
      const { surfaces, drawn, show, moveTo } = await drawPlace();
      await show("Dock", renamed);
      await moveTo(1);

      expect(drawn.at(-1)).toBe(eventSimulation ? "Dock=2" : "Dock=3");
      expect(
        screen.getAllByRole("alert").map((notice) => notice.textContent),
      ).toEqual(["No place Dock."]);
      expect(surfaces).toHaveLength(1);
      expect(surfaces[0]?.signal.aborted).toBe(false);
    });
  });

  it("ends the picture with the view", async () => {
    const { visualizer, surfaces } = recordingVisualizer();
    const { unmount } = await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts>{picture("return <Floor.Plan />;")}</Contexts>,
      ),
    );
    expect(surfaces[0]?.signal.aborted).toBe(false);
    unmount();
    expect(surfaces[0]?.signal.aborted).toBe(true);
  });

  it("says which plugin is not there to draw it", async () => {
    const { visualizer } = recordingVisualizer();
    const silent = definePetrinautPlugin(
      { id: "example.silent", name: "Silent" },
      {},
    );
    const { rerender } = await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer), silent],
        <Contexts>
          {picture("return <Floor.Plan />;", "example.gone")}
        </Contexts>,
      ),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "This visualizer is drawn by the plugin example.gone, which this editor does not have.",
    );

    await paintAfter(() =>
      rerender(
        undefined,
        <Contexts>
          {picture("return <Floor.Plan />;", "example.silent")}
        </Contexts>,
      ),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "This visualizer names the Silent plugin, which draws no visualizers.",
    );
  });

  it("shows over the picture what the picture says, with what there is to do about it", async () => {
    const { visualizer, surfaces } = recordingVisualizer();
    const allow = vi.fn();
    await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts>{picture("return <Floor.Plan />;")}</Contexts>,
      ),
    );
    expect(screen.queryByRole("alert")).toBeNull();

    act(() =>
      surfaces[0]?.notify([
        { message: "Crate 4 has no size." },
        {
          message: "The crate model is on another host.",
          action: { label: "Load it", run: allow },
        },
      ]),
    );
    expect(
      screen.getAllByRole("alert").map((notice) => notice.textContent),
    ).toEqual([
      "Crate 4 has no size.",
      "The crate model is on another host.Load it",
    ]);
    screen.getByRole("button", { name: "Load it" }).click();
    expect(allow).toHaveBeenCalledOnce();

    act(() => surfaces[0]?.notify([]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows what the picture says about the thing under the pointer, clear of the pointer", async () => {
    const { visualizer, surfaces } = recordingVisualizer();
    await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts>{picture("return <Floor.Plan />;")}</Contexts>,
      ),
    );
    const show = (x: number, y: number) =>
      act(() => surfaces[0]?.showTooltip({ text: "Crate 4", x, y }));

    // The picture is 200 by 120. The text opens towards its middle.
    show(20, 30);
    expect(screen.getByRole("tooltip").textContent).toBe("Crate 4");
    expect(screen.getByRole("tooltip").style.cssText).toBe(
      "left: 32px; top: 42px;",
    );
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(60);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(20);
    show(190, 110);
    expect(screen.getByRole("tooltip").style.cssText).toBe(
      "left: 118px; top: 78px;",
    );

    act(() => surfaces[0]?.showTooltip(null));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it.each([
    // The arrow's tip, last, is on the edge of the thing.
    [
      "above",
      { left: 100, top: 50, right: 180, bottom: 90 },
      110,
      18,
      "24,20 36,20 30,32",
    ],
    // The text is moved to stay in view, and the tip is not.
    [
      "above, inside the view",
      { left: 0, top: 50, right: 20, bottom: 90 },
      0,
      18,
      "6,20 18,20 10,32",
    ],
    // Off the right edge of the picture, as after zooming in.
    [
      "above the part in view",
      { left: 80, top: 50, right: 900, bottom: 90 },
      110,
      18,
      "24,20 36,20 30,32",
    ],
    [
      "below",
      { left: 100, top: 10, right: 180, bottom: 60 },
      110,
      72,
      "24,0 36,0 30,-12",
    ],
    [
      "to the right",
      { left: 10, top: 20, right: 60, bottom: 100 },
      72,
      50,
      "0,4 0,16 -12,10",
    ],
    [
      "to the left",
      { left: 90, top: 20, right: 190, bottom: 100 },
      18,
      50,
      "60,4 60,16 72,10",
    ],
    // It fills the picture, so only the pointer is left to go beside.
    ["over it", { left: 0, top: 0, right: 200, bottom: 120 }, 42, 42, ""],
  ])(
    "shows text of 60 by 20 %s, by the room around what it is about",
    async (_side, around, left, top, arrow) => {
      const { visualizer, surfaces } = recordingVisualizer();
      await paintAfter(() =>
        renderPlugins(
          [floorPlugin(visualizer)],
          <Contexts>{picture("return <Floor.Plan />;")}</Contexts>,
        ),
      );
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(60);
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
        20,
      );
      act(() =>
        surfaces[0]?.showTooltip({ text: "Crate 4", x: 30, y: 30, around }),
      );
      expect(screen.getByRole("tooltip").style.cssText).toBe(
        `left: ${left}px; top: ${top}px;`,
      );
      expect(
        screen
          .getByRole("tooltip")
          .querySelector("polygon")
          ?.getAttribute("points"),
      ).toBe(arrow);
    },
  );

  it("reports a picture that throws, in place of the editor failing", async () => {
    const visualizer = defineVisualizer({
      compile: (code) => ({ ok: true, compiled: code }),
      mount: () => {
        throw new Error("WebGL is not available");
      },
    });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    await paintAfter(() =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts>{picture("return <Floor.Plan />;")}</Contexts>,
      ),
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "The Floor plan plugin could not draw this visualizer. WebGL is not available",
    );
    consoleError.mockRestore();
  });
});
