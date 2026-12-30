import { act, cleanup, render } from "@testing-library/react";
/**
 * @vitest-environment jsdom
 */
import { use } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  EVENT_PLAY_MODE_LEAD,
  type EventSimulation,
  type EventTraceSummary,
  type RunContinuity,
} from "@hashintel/petrinaut-core";

import { constantStore } from "../shared/use-store";
import {
  DEFAULT_SIMULATION_CONTEXT,
  SimulationContext,
  type SimulationContextValue,
} from "../simulation/context";
import {
  EventPlaybackContext,
  type EventPlaybackContextValue,
} from "./context";
import { EventPlaybackProvider } from "./provider";

/** A run that has recorded three events over five simulated seconds. */
const runningSource = () => ({
  coverage: constantStore<EventTraceSummary>({
    eventCount: 3,
    coveredTime: 5,
    latest: null,
  }),
  status: constantStore("Running" as const),
  demand: vi.fn<(time: number) => void>(),
});

/**
 * The run behind `runningSource`: the initial state, a firing at 1.5 s and
 * another at 3 s, then a reference frame where its coverage ends. The place
 * `dock` holds a token between the two firings.
 */
const runOf = (continuity: RunContinuity): EventSimulation => {
  const events = [
    { time: 0, discrete: true },
    { time: 1.5, discrete: true },
    { time: 3, discrete: true },
    { time: 5, discrete: false },
  ];
  const run: Pick<
    EventSimulation,
    | "continuity"
    | "findEventIndexAt"
    | "getEvent"
    | "findDiscreteEventAtOrBefore"
    | "findDiscreteEventAfter"
    | "getEventState"
  > = {
    continuity,
    getEventState: (index) =>
      ({
        getPlaceTokenCount: (placeId: string) =>
          placeId === "dock" && index === 1 ? 1 : 0,
      }) as unknown as ReturnType<EventSimulation["getEventState"]>,
    findEventIndexAt: (time) =>
      events.findLastIndex((event) => event.time <= time),
    getEvent: (index) =>
      (events[index] ?? null) as ReturnType<EventSimulation["getEvent"]>,
    findDiscreteEventAtOrBefore: (index) => {
      const found = events.findLastIndex(
        (event, at) => at <= index && event.discrete,
      );
      return found === -1 ? null : found;
    },
    findDiscreteEventAfter: (index) => {
      const found = events.findIndex(
        (event, at) => at > index && event.discrete,
      );
      return found === -1 ? null : found;
    },
  };
  return run as EventSimulation;
};

const mount = (simulation: Partial<SimulationContextValue>) => {
  const read: { value: EventPlaybackContextValue | null } = { value: null };
  const Probe: React.FC = () => {
    read.value = use(EventPlaybackContext);
    return null;
  };
  const tree = (overrides: Partial<SimulationContextValue>) => (
    <SimulationContext value={{ ...DEFAULT_SIMULATION_CONTEXT, ...overrides }}>
      <EventPlaybackProvider>
        <Probe />
      </EventPlaybackProvider>
    </SimulationContext>
  );
  const view = render(tree(simulation));
  return {
    playback: () => {
      if (!read.value) {
        throw new Error("The playback context was not read");
      }
      return read.value;
    },
    update: (next: Partial<SimulationContextValue>) =>
      view.rerender(tree(next)),
  };
};

afterEach(cleanup);

describe("EventPlaybackProvider", () => {
  it("starts the run it initialized, and plays", async () => {
    const initialize = vi.fn(() => Promise.resolve(true));
    const run = vi.fn();
    const { playback } = mount({ initialize, run });

    await act(() => playback().play());

    expect(initialize).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(playback().playbackState).toBe("Playing");
  });

  it("plays nothing when a change of configuration overtook the start", async () => {
    const run = vi.fn();
    const { playback } = mount({
      initialize: () => Promise.resolve(false),
      run,
    });

    await act(() => playback().play());

    expect(run).not.toHaveBeenCalled();
    expect(playback().playbackState).toBe("Stopped");
  });

  it("joins a start already under way when Play is pressed again", async () => {
    let finish: (started: boolean) => void = () => {};
    const initialize = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const run = vi.fn();
    const { playback } = mount({ initialize, run });

    let presses: Promise<void>[] = [];
    act(() => {
      presses = [playback().play(), playback().play()];
    });
    expect(initialize).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish(true);
      await Promise.all(presses);
    });
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(playback().playbackState).toBe("Playing");
  });

  it("starts the run itself when the start it joined was overtaken", async () => {
    const finishers: ((started: boolean) => void)[] = [];
    const initialize = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finishers.push(resolve);
        }),
    );
    const run = vi.fn();
    const { playback } = mount({ initialize, run });

    let presses: Promise<void>[] = [];
    act(() => {
      presses = [playback().play(), playback().play()];
    });
    await act(async () => {
      finishers[0]!(false);
      await presses[0];
    });
    expect(initialize).toHaveBeenCalledTimes(2);
    expect(run).not.toHaveBeenCalled();

    await act(async () => {
      finishers[1]!(true);
      await presses[1];
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(playback().playbackState).toBe("Playing");
  });

  it("asks the run for the viewed time plus the mode's lead, and for nothing in view-only mode", () => {
    const source = runningSource();
    const pause = vi.fn();
    const { playback } = mount({
      state: "Paused",
      playbackSource: source,
      pause,
    });
    expect(source.demand).toHaveBeenLastCalledWith(
      EVENT_PLAY_MODE_LEAD.computeBuffer,
    );

    act(() => playback().setTime(2));
    expect(source.demand).toHaveBeenLastCalledWith(
      2 + EVENT_PLAY_MODE_LEAD.computeBuffer,
    );

    act(() => playback().setPlayMode("viewOnly"));
    expect(pause).toHaveBeenCalledTimes(1);
    const demandsSoFar = source.demand.mock.calls.length;
    act(() => playback().setTime(4));
    expect(source.demand).toHaveBeenCalledTimes(demandsSoFar);
  });

  it("asks for more ahead at a high speed while a picture limits the speed, for play to ease in time", () => {
    const source = runningSource();
    const { playback } = mount({
      state: "Paused",
      playbackSource: source,
      eventSimulation: runOf("continuous"),
    });
    const usual = EVENT_PLAY_MODE_LEAD.computeBuffer;

    act(() => playback().setPlaybackSpeed(120));
    expect(source.demand).toHaveBeenLastCalledWith(usual);

    let release = () => {};
    act(() => {
      release = playback().limitSpeed(new Map([["dock", 0.01]]));
    });
    expect(source.demand).toHaveBeenLastCalledWith(60);
    act(() => playback().setPlaybackSpeed(1));
    expect(source.demand).toHaveBeenLastCalledWith(usual);
    act(() => playback().setPlaybackSpeed(Number.POSITIVE_INFINITY));
    expect(source.demand).toHaveBeenLastCalledWith(usual);

    act(() => playback().setPlaybackSpeed(120));
    act(() => release());
    expect(source.demand).toHaveBeenLastCalledWith(usual);
  });

  it("views a continuous run at any time it covers", () => {
    const { playback } = mount({
      state: "Paused",
      playbackSource: runningSource(),
      eventSimulation: runOf("continuous"),
    });

    act(() => playback().setTime(2));
    expect(playback().playbackStore.get().time).toBe(2);
    act(() => playback().setTime(9));
    expect(playback().playbackStore.get().time).toBe(5);
  });

  it("views a discrete run at the event at or before the time it is put at", () => {
    const { playback } = mount({
      state: "Paused",
      playbackSource: runningSource(),
      eventSimulation: runOf("discrete"),
    });

    act(() => playback().setTime(2));
    expect(playback().playbackStore.get().time).toBe(1.5);
  });

  it("rests a discrete run on the event it last passed when paused", () => {
    const source = runningSource();
    const { playback, update } = mount({
      state: "Paused",
      playbackSource: source,
      eventSimulation: runOf("continuous"),
    });
    // Playing leaves the viewed time between two events. Put there here by
    // a run that lets it.
    act(() => playback().setTime(2.4));
    update({
      state: "Paused",
      playbackSource: source,
      eventSimulation: runOf("discrete"),
    });
    expect(playback().playbackStore.get().time).toBe(2.4);

    act(() => playback().pause());
    expect(playback().playbackStore.get().time).toBe(1.5);
  });

  it("goes on with a step, and puts the view where a scrub or a pause leaves it", () => {
    const { playback } = mount({
      state: "Paused",
      playbackSource: runningSource(),
      eventSimulation: runOf("discrete"),
    });
    const viewed = () => playback().playbackStore.get();

    act(() => playback().setTime(0));
    act(() => playback().stepToEvent(1));
    expect(viewed()).toMatchObject({ time: 1.5, continues: true });

    act(() => playback().pause());
    expect(viewed()).toMatchObject({ time: 1.5, continues: false });

    act(() => playback().stepToEvent(1));
    act(() => playback().setTime(4));
    expect(viewed()).toMatchObject({ time: 3, continues: false });
  });

  it("returns to the start when the run is discarded", () => {
    const { playback, update } = mount({
      state: "Paused",
      playbackSource: runningSource(),
    });
    act(() => playback().setTime(2));
    expect(playback().playbackStore.get().time).toBe(2);

    update({ state: "NotRun", playbackSource: null });
    expect(playback().playbackStore.get().time).toBe(0);
  });

  it("plays a limited step at the lowest limit the pictures on screen ask for", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const { playback } = mount({
      state: "Paused",
      playbackSource: runningSource(),
      eventSimulation: runOf("continuous"),
    });

    let releaseLowest = () => {};
    act(() => {
      playback().limitSpeed(new Map([["dock", 0.01]]));
      releaseLowest = playback().limitSpeed(new Map([["dock", 0.005]]));
    });

    const viewed = () => playback().playbackStore.get();
    const frameAt = (now: number) => act(() => frames.shift()?.(now));
    act(() => playback().setTime(2));
    await act(() => playback().play());
    frameAt(0);
    frameAt(1000);
    expect(viewed().time).toBeCloseTo(2.005, 9);
    expect(viewed()).toMatchObject({ speed: 1, actualSpeed: 0.005 });

    act(() => releaseLowest());
    frameAt(2000);
    expect(viewed().time).toBeCloseTo(2.015, 9);
    expect(viewed().actualSpeed).toBe(0.01);
    vi.unstubAllGlobals();
  });
});
