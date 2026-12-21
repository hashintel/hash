/** @vitest-environment jsdom */
import { act, cleanup, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createReadableStore } from "@hashintel/petrinaut-core";
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { SDCPNContext } from "../../react/document/sdcpn-context";
import { EventPlaybackContext } from "../../react/event-playback/context";
import { LanguageClientContext } from "../../react/lsp/context";
import { SimulationContext } from "../../react/simulation/context";
import {
  defaultUserSettingsContextValue,
  UserSettingsContext,
  UserSettingsPublishedContext,
} from "../../react/state/user-settings-context";
import { definePetrinautPlugin } from "../plugins/define-petrinaut-plugin";
import { renderPlugins } from "../plugins/plugins-test-harness";
import { NetStateVisualization } from "./net-state-visualization";

import type { InitialMarking } from "../../react/simulation/context";
import type {
  PluginVisualizer,
  VisualizerPicture,
  VisualizerSurface,
  VisualizerUpdate,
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

/** A visualizer that reads the code with the editor's parser and writes down what its pictures are given. */
const recordingVisualizer = () => {
  const surfaces: VisualizerSurface[] = [];
  const calls: string[] = [];
  const updates: VisualizerUpdate[] = [];
  const visualizer: PluginVisualizer<string> = {
    template: "return <Floor.Plan />;",
    async compile(code, { lowerView }) {
      const lowered = await lowerView(code, language);
      return lowered.ok ? { ok: true, program: code } : lowered;
    },
    mount(surface): VisualizerPicture<string> {
      surfaces.push(surface);
      return {
        load: (program) => calls.push(`load ${program}`),
        update: (update) => {
          updates.push(update);
          calls.push(
            `${update.cause} dock=${update.places.Dock?.count} truck=${update.places.Truck?.count}${update.settle ? " at once" : ""}`,
          );
        },
        resize: ({ width, height }) => calls.push(`resize ${width}x${height}`),
        dispose: () => calls.push("dispose"),
      };
    },
  };
  return { visualizer, surfaces, calls, updates };
};

const floorPlugin = (visualizer: PluginVisualizer<string>) =>
  definePetrinautPlugin(
    { id: "example.floor", name: "Floor plan", visualizer: true },
    { visualizer },
  );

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

const picture = (code: string, plugin = "example.floor") => (
  <NetStateVisualization
    net={definition}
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
  cleanup();
  vi.unstubAllGlobals();
});

describe("a visualizer that names a plugin", () => {
  it("is read and drawn by the plugin, on a canvas of the picture's size", async () => {
    const { visualizer, surfaces, calls, updates } = recordingVisualizer();
    await act(async () =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts initialMarking={{ dock: 4 }}>
          {picture(
            "return <Floor.Plan><crate size={places.Dock.count} /></Floor.Plan>;",
          )}
        </Contexts>,
      ),
    );

    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]?.canvas).toBe(document.querySelector("canvas"));
    expect(surfaces[0]?.size).toMatchObject({ width: 200, height: 120 });
    expect(calls).toEqual([
      "load return <Floor.Plan><crate size={places.Dock.count} /></Floor.Plan>;",
      "edit dock=4 truck=0 at once",
    ]);
    expect(updates[0]).toMatchObject({ event: null, parameters: {} });
  });

  it("keeps the last program that read under the first problem of code that does not", async () => {
    const { visualizer, calls } = recordingVisualizer();
    const view = (code: string) => <Contexts>{picture(code)}</Contexts>;
    const { rerender } = await act(async () =>
      renderPlugins([floorPlugin(visualizer)], view("return <Floor.Plan />;")),
    );
    expect(calls).toEqual([
      "load return <Floor.Plan />;",
      "edit dock=0 truck=0 at once",
    ]);

    await act(async () =>
      rerender(undefined, view("return <Floor.Plan><box /></Floor.Plan>;")),
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "`<box>` cannot be drawn by a visualizer. Use Floor.Plan with crate.",
    );
    expect(calls.filter((call) => call.startsWith("load"))).toHaveLength(1);
    expect(calls).not.toContain("dispose");

    await act(async () =>
      rerender(undefined, view("return <Floor.Plan><crate /></Floor.Plan>;")),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calls.slice(-2)).toEqual([
      "load return <Floor.Plan><crate /></Floor.Plan>;",
      "edit dock=0 truck=0 at once",
    ]);
  });

  it("is given empty code as any other, to say what it makes of it", async () => {
    const visualizer: PluginVisualizer<string> = {
      compile: (code) =>
        code === ""
          ? { ok: false, diagnostics: [{ message: "Draw a `<Floor.Plan>`." }] }
          : { ok: true, program: code },
      mount: () => ({
        load: () => {},
        update: () => {},
        resize: () => {},
        dispose: () => {},
      }),
    };
    await act(async () =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts>{picture("")}</Contexts>,
      ),
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Draw a `<Floor.Plan>`.",
    );
  });

  it("is given each firing of a run as play passes it, and where a scrub lands at once", async () => {
    const { visualizer, calls, updates } = recordingVisualizer();
    const playbackStore = createReadableStore<EventPlaybackSnapshot>({
      playState: "Paused",
      time: 0,
      speed: 2,
      mode: "viewOnly",
      movedBy: "reset",
    });
    await act(async () =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts eventSimulation={loadingRun()} playbackStore={playbackStore}>
          {picture("return <Floor.Plan />;")}
        </Contexts>,
      ),
    );
    expect(calls.slice(1)).toEqual(["reset dock=3 truck=0 at once"]);

    const move = (time: number, movedBy: EventPlaybackSnapshot["movedBy"]) =>
      act(() => playbackStore.set({ ...playbackStore.get(), time, movedBy }));
    move(0.6, "playback");
    move(2.1, "playback");
    move(0, "scrub");

    expect(calls.slice(2)).toEqual([
      "playback dock=2 truck=1",
      "playback dock=1 truck=2",
      "scrub dock=3 truck=0 at once",
    ]);
    expect(updates[1]).toMatchObject({
      event: { index: 1, time: 1, transitions: ["Load"] },
      time: 1,
      speed: 2,
    });
  });

  /** A run in view of a picture that writes down its updates, and how to play it on. */
  const playedRun = async (showAnimations = true) => {
    const { visualizer, calls } = recordingVisualizer();
    const playbackStore = createReadableStore<EventPlaybackSnapshot>({
      playState: "Playing",
      time: 0,
      speed: 1,
      mode: "viewOnly",
      movedBy: "reset",
    });
    await act(async () =>
      renderPlugins(
        [floorPlugin(visualizer)],
        // The settings the editor publishes are the saved ones: a reader
        // sees the ones given here once nothing is published.
        <UserSettingsPublishedContext value={null}>
          <UserSettingsContext
            value={{ ...defaultUserSettingsContextValue, showAnimations }}
          >
            <Contexts
              eventSimulation={loadingRun()}
              playbackStore={playbackStore}
            >
              {picture("return <Floor.Plan />;")}
            </Contexts>
          </UserSettingsContext>
        </UserSettingsPublishedContext>,
      ),
    );
    return {
      calls,
      playTo: (time: number) =>
        act(() =>
          playbackStore.set({
            ...playbackStore.get(),
            time,
            movedBy: "playback",
          }),
        ),
    };
  };

  it("is given each firing at once for a user who switched animations off", async () => {
    const { calls, playTo } = await playedRun(false);

    playTo(1.1);

    expect(calls.at(-1)).toBe("playback dock=2 truck=1 at once");
  });

  it("today: is given the way through a firing under reduced motion, which nothing here reads", async () => {
    const matchMedia = vi.fn(() => ({ matches: true }));
    vi.stubGlobal("matchMedia", matchMedia);
    const { calls, playTo } = await playedRun();

    playTo(1.1);

    expect(calls.at(-1)).toBe("playback dock=2 truck=1");
    expect(matchMedia).not.toHaveBeenCalled();
  });

  // The rest of the editor moves nothing when the system asks for reduced
  // motion, as when the Animations setting is off.
  it.fails("is given each firing at once when the system asks for reduced motion", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { calls, playTo } = await playedRun();

    playTo(1.1);

    expect(calls.at(-1)).toBe("playback dock=2 truck=1 at once");
  });

  it("ends the picture with the view", async () => {
    const { visualizer, calls } = recordingVisualizer();
    const { unmount } = await act(async () =>
      renderPlugins(
        [floorPlugin(visualizer)],
        <Contexts>{picture("return <Floor.Plan />;")}</Contexts>,
      ),
    );
    unmount();
    expect(calls.at(-1)).toBe("dispose");
  });

  it("says which plugin is not there to draw it", async () => {
    const { visualizer } = recordingVisualizer();
    const silent = definePetrinautPlugin(
      { id: "example.silent", name: "Silent" },
      {},
    );
    const { rerender } = await act(async () =>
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

    await act(async () =>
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
    await act(async () =>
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

  it("reports a picture that throws, in place of the editor failing", async () => {
    const visualizer: PluginVisualizer<string> = {
      compile: (code) => ({ ok: true, program: code }),
      mount: () => {
        throw new Error("WebGL is not available");
      },
    };
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    await act(async () =>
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
