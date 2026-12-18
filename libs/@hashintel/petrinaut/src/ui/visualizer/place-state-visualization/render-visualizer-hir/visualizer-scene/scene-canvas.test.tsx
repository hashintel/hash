/** @vitest-environment jsdom */
import { act, cleanup, render } from "@testing-library/react";
import { use, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  createReadableStore,
  type EventPlaybackSnapshot,
  type VisualizerScene,
} from "@hashintel/petrinaut-core";

import { EventPlaybackContext } from "../../../../../react/event-playback/context";
import { useStoreSelector } from "../../../../../react/shared/use-store";
import {
  DEFAULT_SIMULATION_CONTEXT,
  SimulationContext,
  type SimulationContextValue,
} from "../../../../../react/simulation/context";
import { UserSettingsContext } from "../../../../../react/state/user-settings-context";
import { SceneCanvas } from "./scene-canvas";
import { drawScene } from "./scene-renderer";

// The renderer needs WebGL. What it is asked to draw is what is under test.
vi.mock("./scene-renderer", () => ({ drawScene: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
  });
});

afterEach(() => {
  cleanup();
  vi.mocked(drawScene).mockClear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A run with a firing at each whole second. */
const run = {
  findEventIndexAt: (time: number) => Math.floor(time),
  findDiscreteEventAtOrBefore: (index: number) => index,
} as unknown as SimulationContextValue["eventSimulation"];

/** One keyed box, which each firing puts 8 further along. */
const sceneAt = (time: number): VisualizerScene => ({
  options: { navigation: "none", projection: "perspective" },
  nodes: [
    {
      key: "box",
      kind: "box",
      position: [Math.floor(time) * 8, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      color: "#2563eb",
      opacity: 1,
      size: [1, 1, 1],
    },
  ],
});

const models = new Map<string, string>();
const size = { width: 400, height: 300 };

/**
 * The scene of the viewed time, read from the playback in the render that
 * draws it, as the editor reads a frame.
 */
const ViewedScene = () => {
  const { playbackStore } = use(EventPlaybackContext);
  const time = useStoreSelector(playbackStore, (playback) => playback.time);
  return <SceneCanvas scene={sceneAt(time)} models={models} size={size} />;
};

/** Plays a run from 0.5 s. Returns how to move it and where the box was drawn. */
const view = (
  initial: Partial<EventPlaybackSnapshot> = {},
  showAnimations = true,
) => {
  const playbackStore = createReadableStore<EventPlaybackSnapshot>({
    playState: "Playing",
    time: 0.5,
    speed: 1,
    mode: "computeBuffer",
    seeks: 0,
    ...initial,
  });
  const Editor = ({ children }: { children: ReactNode }) => (
    <SimulationContext
      value={{ ...DEFAULT_SIMULATION_CONTEXT, eventSimulation: run }}
    >
      <EventPlaybackContext
        value={{ ...use(EventPlaybackContext), playbackStore }}
      >
        <UserSettingsContext
          value={{ ...use(UserSettingsContext), showAnimations }}
        >
          {children}
        </UserSettingsContext>
      </EventPlaybackContext>
    </SimulationContext>
  );
  render(<ViewedScene />, { wrapper: Editor });
  return {
    /** A tick of play: the viewed time moves on and nothing else does. */
    playTo: (time: number) =>
      act(() => playbackStore.set({ ...playbackStore.get(), time })),
    /** The view is put at `time`, as a drag of the timeline puts it. */
    seekTo: (time: number) =>
      act(() => {
        const playback = playbackStore.get();
        playbackStore.set({ ...playback, time, seeks: playback.seeks + 1 });
      }),
    wait: (milliseconds: number) =>
      act(() => {
        vi.advanceTimersByTime(milliseconds);
      }),
    /** Where each draw so far put the box. */
    drawn: () =>
      vi
        .mocked(drawScene)
        .mock.calls.map(([, frame]) => frame.scene.nodes[0]!.position[0]),
  };
};

it.each([
  { speed: 1, lasts: 600 },
  { speed: 10, lasts: 60 },
])(
  "draws a shape on its way to where a firing put it for 0.6 simulated seconds, at $speed times the speed",
  ({ speed, lasts }) => {
    const { playTo, wait, drawn } = view({ speed });
    expect(drawn()).toEqual([0]);

    playTo(1);
    // It starts where it was drawn.
    expect(drawn().at(-1)).toBe(0);

    wait(lasts / 2);
    const halfway = drawn().at(-1)!;
    expect(halfway).toBeGreaterThan(4);
    expect(halfway).toBeLessThan(8);

    // Play goes on with no firing: the frame is drawn and the shape goes on.
    playTo(1.3);
    expect(drawn().at(-1)).toBeGreaterThanOrEqual(halfway);
    expect(drawn().at(-1)).toBeLessThan(8);

    wait(lasts / 2 + 16);
    const positions = drawn();
    expect(positions.at(-1)).toBe(8);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));

    // At rest it is drawn no more.
    wait(1000);
    expect(drawn()).toHaveLength(positions.length);
  },
);

it("sends a shape under way on from where it is drawn when a second firing moves it", () => {
  const { playTo, wait, drawn } = view();
  playTo(1);
  wait(150);
  const cutAt = drawn().at(-1)!;
  expect(cutAt).toBeGreaterThan(0);
  expect(cutAt).toBeLessThan(8);

  playTo(2);
  // Neither back at its start nor at the place it was heading for.
  const sentOnFrom = drawn().at(-1)!;
  expect(sentOnFrom).toBeGreaterThanOrEqual(cutAt);
  expect(sentOnFrom).toBeLessThan(cutAt + 1);

  wait(616);
  expect(drawn().at(-1)).toBe(16);
});

it("draws a frame the view was put at as it is, and ends the movement under way", () => {
  const { playTo, seekTo, wait, drawn } = view();
  playTo(1);
  wait(100);
  expect(drawn().at(-1)).toBeLessThan(8);

  seekTo(3);
  expect(drawn().at(-1)).toBe(24);
  const draws = drawn().length;
  wait(1000);
  expect(drawn()).toHaveLength(draws);
});

it("draws once more for a view put where it already is only to end a movement", () => {
  const { playTo, seekTo, wait, drawn } = view();
  playTo(1);
  wait(100);
  expect(drawn().at(-1)).toBeLessThan(8);

  // A pause puts the view at the time it is at.
  seekTo(1);
  expect(drawn().at(-1)).toBe(8);

  // Each move of a drag between two firings does, too: the picture stands.
  const draws = drawn().length;
  seekTo(1);
  seekTo(1);
  expect(drawn()).toHaveLength(draws);
});

it.each([
  ["Animations is off", false, false],
  ["the system asks for reduced motion", true, true],
])("draws each frame as it is when %s", (_reason, showAnimations, reduced) => {
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: reduced,
  } as MediaQueryList);
  const { playTo, wait, drawn } = view({}, showAnimations);

  playTo(1);
  expect(drawn().at(-1)).toBe(8);
  const draws = drawn().length;
  wait(1000);
  expect(drawn()).toHaveLength(draws);
});
