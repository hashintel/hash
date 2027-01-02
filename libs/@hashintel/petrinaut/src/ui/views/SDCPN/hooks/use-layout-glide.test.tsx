/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  defaultUserSettingsContextValue,
  UserSettingsContext,
} from "../../../../react/state/user-settings-context";
import {
  glideRemainder,
  glideSeconds,
  glideStarts,
  useLayoutGlide,
} from "./use-layout-glide";

import type { ActiveNetDefinition } from "../../../../react/document/active-net-context";
import type { CanvasLayout } from "../canvas-scene";
import type { ReactNode } from "react";

const place = (id: string, x: number, y: number) => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x,
  y,
});

/** The net holds `input` at the origin, `transition` at 200 and `output` at (400, 100). */
const net: ActiveNetDefinition = {
  places: [place("input", 0, 0), place("output", 400, 100)],
  transitions: [
    {
      id: "transition",
      name: "Transition",
      inputArcs: [{ placeId: "input", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "output", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 200,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  componentInstances: [],
  fusions: [],
};

/** Moves `input` and `transition`, keeps `output` where the net holds it. */
const layoutA: CanvasLayout = new Map([
  ["input", { x: 100, y: 50 }],
  ["transition", { x: 300, y: 50 }],
  ["output", { x: 400, y: 100 }],
]);

const layoutB: CanvasLayout = new Map([
  ["input", { x: 300, y: 50 }],
  ["transition", { x: 300, y: 250 }],
  ["output", { x: 400, y: 100 }],
]);

describe("glideRemainder", () => {
  it("runs from the whole way to none of it", () => {
    expect(glideRemainder(0)).toBe(1);
    expect(glideRemainder(glideSeconds)).toBe(0);
    expect(glideRemainder(glideSeconds * 2)).toBe(0);

    const steps = [0.05, 0.1, 0.2, 0.3, 0.4].map(glideRemainder);
    expect(steps).toEqual(steps.toSorted((a, b) => b - a));
    expect(steps.every((share) => share > 0 && share < 1)).toBe(true);
  });
});

describe("glideStarts", () => {
  it("measures each node from where it stands to its new place", () => {
    expect(glideStarts(net, null, layoutA, null)).toEqual(
      new Map([
        ["input", { x: -100, y: -50 }],
        ["transition", { x: -100, y: -50 }],
      ]),
    );
    expect(glideStarts(net, layoutA, null, null)).toEqual(
      new Map([
        ["input", { x: 100, y: 50 }],
        ["transition", { x: 100, y: 50 }],
      ]),
    );
  });

  it("takes a node a layout leaves out as standing where the net holds it", () => {
    const withoutInput: CanvasLayout = new Map([
      ["transition", { x: 300, y: 50 }],
    ]);
    expect(glideStarts(net, withoutInput, layoutA, null)).toEqual(
      new Map([["input", { x: -100, y: -50 }]]),
    );
  });

  it("starts from where a glide under way had left each node", () => {
    const underWay = new Map([["input", { x: -40, y: -20 }]]);
    expect(glideStarts(net, layoutA, layoutB, underWay).get("input")).toEqual({
      x: 100 - 300 - 40,
      y: -20,
    });
  });
});

/** Frames the test runs by hand. */
const frames = {
  queued: [] as ((time: number) => void)[],
  time: 0,
  /** Runs the frame that comes `milliseconds` after the last one. */
  run(milliseconds: number) {
    act(() => {
      const callbacks = this.queued;
      this.queued = [];
      this.time += milliseconds;
      for (const callback of callbacks) {
        callback(this.time);
      }
    });
  },
};

beforeEach(() => {
  frames.queued = [];
  frames.time = 1_000;
  vi.stubGlobal("requestAnimationFrame", (callback: (time: number) => void) => {
    frames.queued.push(callback);
    return frames.queued.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames.queued = [];
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Props = {
  netKey: string;
  layout: CanvasLayout | null;
  drawn: boolean;
  maxNodes: number;
};

const setup = ({
  showAnimations = true,
  ...initial
}: Partial<Props> & { showAnimations?: boolean } = {}) =>
  renderHook((props: Props) => useLayoutGlide({ net, ...props }), {
    initialProps: {
      netKey: "net",
      layout: null,
      drawn: true,
      maxNodes: 80,
      ...initial,
    },
    wrapper: ({ children }: { children: ReactNode }) => (
      <UserSettingsContext
        value={{ ...defaultUserSettingsContextValue, showAnimations }}
      >
        {children}
      </UserSettingsContext>
    ),
  });

const shown: Props = { netKey: "net", layout: null, drawn: true, maxNodes: 80 };

describe("useLayoutGlide", () => {
  it("leaves the nodes in place while the layout stays the same", () => {
    const { result, rerender } = setup();
    expect(result.current).toBeNull();
    rerender(shown);
    expect(result.current).toBeNull();
    expect(frames.queued).toHaveLength(0);
  });

  it("moves the nodes to a layout turned on, frame by frame", () => {
    const { result, rerender } = setup();

    rerender({ ...shown, layout: layoutA });
    // Where the net holds them: the whole way from the layout.
    expect(result.current).toEqual(
      new Map([
        ["input", { x: -100, y: -50 }],
        ["transition", { x: -100, y: -50 }],
      ]),
    );

    frames.run(16);
    frames.run(200);
    const share = glideRemainder(0.2);
    expect(result.current?.get("input")?.x).toBeCloseTo(-100 * share);
    expect(result.current?.get("input")?.y).toBeCloseTo(-50 * share);
    expect(result.current?.has("output")).toBe(false);

    frames.run(glideSeconds * 1_000);
    expect(result.current).toBeNull();
    expect(frames.queued).toHaveLength(0);
  });

  it("moves the nodes back when the layout is turned off", () => {
    const { result, rerender } = setup({ layout: layoutA });
    expect(result.current).toBeNull();

    rerender(shown);
    expect(result.current?.get("input")).toEqual({ x: 100, y: 50 });
  });

  it("sends moving nodes on to a layout that changes, from where they are", () => {
    const { result, rerender } = setup();
    rerender({ ...shown, layout: layoutA });
    frames.run(16);
    frames.run(200);
    const drawnAt = 100 + (result.current?.get("input")?.x ?? 0);

    rerender({ ...shown, layout: layoutB });
    expect(300 + (result.current?.get("input")?.x ?? 0)).toBeCloseTo(drawnAt);

    frames.run(16);
    frames.run(glideSeconds * 1_000);
    expect(result.current).toBeNull();
  });

  it("puts the nodes in place at once on a canvas that does not show the net yet", () => {
    const { result, rerender } = setup({ drawn: false });
    rerender({ ...shown, drawn: false, layout: layoutA });
    expect(result.current).toBeNull();
    rerender({ ...shown, layout: layoutA });
    expect(result.current).toBeNull();
  });

  it("puts the nodes of another net in place at once", () => {
    const { result, rerender } = setup();
    rerender({ ...shown, netKey: "other", layout: layoutA });
    expect(result.current).toBeNull();
  });

  it("puts the nodes in place at once with animations off", () => {
    const { result, rerender } = setup({ showAnimations: false });
    rerender({ ...shown, layout: layoutA });
    expect(result.current).toBeNull();
  });

  it("puts the nodes of a net above the size limit in place at once", () => {
    const { result, rerender } = setup({ maxNodes: 2 });
    rerender({ ...shown, maxNodes: 2, layout: layoutA });
    expect(result.current).toBeNull();

    rerender({ ...shown, maxNodes: 3, layout: null });
    expect(result.current).not.toBeNull();
  });
});
