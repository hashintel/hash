// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { motionValue } from "motion";
import { type ReactNode, use, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { ActiveNetContext } from "../../../../react/document/active-net-context";
import { createTourPlayer, type TourStep } from "../../../tour/tour-player";
import { TourPlayerContext } from "../../../tour/tour-player-context";
import {
  createWindowFrames,
  WindowFramesContext,
} from "../../shared/window-frames";
import { useTourCamera } from "./use-tour-camera";

import type { CanvasController, CanvasViewport } from "../canvas-renderer";
import type { CanvasScene } from "../canvas-scene";
import type { Rect } from "@hashintel/petrinaut-core";

const node = (id: string, x: number) => ({
  id,
  position: { x, y: 200 },
  width: 100,
  height: 60,
});

/** `near` shows on an untouched canvas, and `far` is off its right edge. */
const scene = {
  nodes: [node("near", 600), node("far", 2000)],
  arcs: [],
  fusions: [],
} as unknown as CanvasScene;

const stepAt = (...ids: string[]): TourStep => ({
  text: "",
  items: ids.map((id) => ({ type: "place", id })),
});

const origin: CanvasViewport = { x: 0, y: 0, zoom: 1 };

const setup = ({
  bottomPanel = 0,
  rightPanel = 0,
  componentId = null as string | null,
} = {}) => {
  let viewport = origin;
  const controller = {
    getRestViewport: () => viewport,
    setViewport: (next) => {
      viewport = next;
    },
  } as Partial<CanvasController> as CanvasController;
  const tours = createTourPlayer();
  const windows = createWindowFrames();
  const right = motionValue(rightPanel);
  const insets = () => ({ left: 200, right: right.get(), bottom: bottomPanel });
  const Editor = ({ children }: { children: ReactNode }) => {
    const [activeComponentId, setActiveComponentId] = useState(componentId);

    return (
      <ActiveNetContext
        value={{
          ...use(ActiveNetContext),
          activeComponentId,
          setActiveComponentId,
        }}
      >
        <WindowFramesContext value={windows}>
          <TourPlayerContext value={tours}>{children}</TourPlayerContext>
        </WindowFramesContext>
      </ActiveNetContext>
    );
  };
  const useCamera = () => {
    const { activeComponentId, setActiveComponentId } = use(ActiveNetContext);
    useTourCamera({
      controller,
      scene: activeComponentId === null ? scene : { ...scene, nodes: [] },
      canvas: () => null,
      containerSize: { width: 1200, height: 800 },
      insets,
      minZoom: 0.1,
    });

    return { showMainNet: () => setActiveComponentId(null) };
  };
  const { result } = renderHook(useCamera, { wrapper: Editor });

  return { controller, tours, windows, result, right };
};

/** The frame of a window at this place, as far as its box goes. */
const frameAt = ({ x, y, width, height }: Rect) =>
  Object.defineProperties(document.createElement("section"), {
    offsetLeft: { value: x },
    offsetTop: { value: y },
    offsetWidth: { value: width },
    offsetHeight: { value: height },
  });

/** Over `near`, which is at 550 to 650 across and 170 to 230 down. */
const overNear = { x: 500, y: 24, width: 600, height: 380 };

const start = (...steps: TourStep[]) => {
  const { controller, tours } = setup();
  tours.start({ title: "Tour", steps });

  return { controller, tours, at: controller.getRestViewport };
};

describe("useTourCamera", () => {
  it("stays where it is for objects in view, and for objects not on the canvas", () => {
    const { tours, at } = start(stepAt("near"), stepAt("a-parameter"));

    expect(at()).toEqual(origin);
    tours.goTo(1);
    expect(at()).toEqual(origin);
  });

  it("pans to an object out of view, and keeps the zoom", () => {
    const { at } = start(stepAt("far"));

    expect(at().zoom).toBe(1);
    // Its right edge at 2050, clear of the controls and the margin.
    expect(2050 + at().x).toBeLessThan(1200);
    expect(2050 + at().x).toBeGreaterThan(1000);
  });

  it("zooms out for objects that do not fit together, and for the whole net", () => {
    const { tours, at } = start(stepAt("near", "far"), stepAt());

    expect(at().zoom).toBeLessThan(1);
    tours.goTo(1);
    expect(at().zoom).toBeLessThan(1);
  });

  it("keeps the zoom for an object that fits above a tall panel", () => {
    const { controller, tours } = setup({ bottomPanel: 480 });
    tours.start({ title: "Tour", steps: [stepAt("near")] });

    expect(controller.getRestViewport().zoom).toBe(1);
  });

  it("goes to the objects once their net shows, for a tour started in another", () => {
    const { controller, tours, result } = setup({ componentId: "desk" });
    tours.start({ title: "Tour", steps: [stepAt("far")] });
    expect(controller.getRestViewport()).toEqual(origin);

    act(() => result.current.showMainNet());
    expect(2050 + controller.getRestViewport().x).toBeLessThan(1200);
  });

  it("follows a panel that closes after the step has started", async () => {
    const settled = setup();
    settled.tours.start({ title: "Tour", steps: [stepAt()] });
    const { controller, tours, right } = setup({ rightPanel: 400 });
    tours.start({ title: "Tour", steps: [stepAt()] });
    expect(controller.getRestViewport()).not.toEqual(
      settled.controller.getRestViewport(),
    );

    right.set(0);
    await vi.waitFor(() =>
      expect(controller.getRestViewport()).toEqual(
        settled.controller.getRestViewport(),
      ),
    );
    tours.end();
    expect(controller.getRestViewport()).toEqual(origin);
  });

  it("stays where the person moved it when a panel closes", async () => {
    const { controller, tours, right } = setup({ rightPanel: 400 });
    tours.start({ title: "Tour", steps: [stepAt()] });
    const moved = { x: -50, y: 10, zoom: 0.8 };
    controller.setViewport(moved);

    right.set(0);
    await new Promise((resolve) => {
      setTimeout(resolve, 60);
    });
    expect(controller.getRestViewport()).toEqual(moved);
  });

  it("keeps the objects clear of an open window", () => {
    const { controller, tours, windows } = setup();
    windows.register(frameAt(overNear));
    tours.start({ title: "Tour", steps: [stepAt("near")] });
    const { x, y, zoom } = controller.getRestViewport();

    expect(zoom).toBe(1);
    expect(650 + x <= 500 || 170 + y >= 404).toBe(true);
  });

  it("makes way for a window that opens during a step, and goes back all the same", () => {
    const { controller, tours, windows } = setup();
    tours.start({ title: "Tour", steps: [stepAt("near")] });
    expect(controller.getRestViewport()).toEqual(origin);

    windows.register(frameAt(overNear));
    expect(controller.getRestViewport()).not.toEqual(origin);
    tours.end();
    expect(controller.getRestViewport()).toEqual(origin);
  });

  it("stays where the person moved it when a window opens", () => {
    const { controller, tours, windows } = setup();
    tours.start({ title: "Tour", steps: [stepAt("near")] });
    const moved = { x: -50, y: 10, zoom: 0.8 };
    controller.setViewport(moved);

    windows.register(frameAt(overNear));
    expect(controller.getRestViewport()).toEqual(moved);
  });

  it("goes back to where the tour found it when the tour ends", () => {
    const { tours, at } = start(stepAt("far"), stepAt("near", "far"));
    tours.goTo(1);
    tours.end();

    expect(at()).toEqual(origin);
  });

  it("stays where the person moved it before a step with nothing on the canvas", () => {
    const { controller, tours, at } = start(
      stepAt("far"),
      stepAt("a-parameter"),
    );
    const moved = { x: -50, y: 10, zoom: 0.8 };
    controller.setViewport(moved);
    tours.goTo(1);
    tours.end();

    expect(at()).toEqual(moved);
  });

  it("stays for an object the canvas does not draw, whatever its id", () => {
    const { at } = start({
      text: "",
      items: [{ type: "parameter", id: "far" }],
    });

    expect(at()).toEqual(origin);
  });

  it("stays where the person moved it when the tour ends", () => {
    const { controller, tours, at } = start(stepAt("far"));
    const moved = { x: -50, y: 10, zoom: 0.8 };
    controller.setViewport(moved);
    tours.end();

    expect(at()).toEqual(moved);
  });
});
