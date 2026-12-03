/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { use, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createReadableStore } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../react/document/active-net-context";
import { SDCPNContext } from "../../../react/document/sdcpn-context";
import { useStore } from "../../../react/shared/use-store";
import { UserSettingsContext } from "../../../react/state/user-settings-context";
import { createCanvasPointer } from "./canvas-pointer";
import { useCanvasScene } from "./use-canvas-scene";

import type { ActiveNetDefinition } from "../../../react/document/active-net-context";
import type { CanvasDragPreview } from "./canvas-scene";

const net: ActiveNetDefinition = {
  places: ["Input", "Output", "Pictured"].map((id) => ({
    id,
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
    ...(id === "Pictured" ? { visualizerCode: "return null;" } : {}),
  })),
  transitions: [
    {
      id: "Transition",
      inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Output", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 100,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  componentInstances: [],
  fusions: [],
};

let canvas: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  canvas = document.createElement("div");
  document.body.append(canvas);
});

afterEach(() => {
  cleanup();
  canvas.remove();
  vi.useRealTimers();
});

const movePointer = (x: number) => {
  act(() => {
    canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: x }));
  });
};

const advanceTime = (milliseconds: number) => {
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });
};

const renderScene = (
  initial: { hoveredId?: string; dragPreview?: CanvasDragPreview } = {},
  highlightOnHover = true,
) => {
  const canvasRef = { current: canvas };
  const pointer = createCanvasPointer();
  pointer.hoveredId.set(initial.hoveredId ?? null);
  pointer.dragPreview.set(initial.dragPreview ?? new Map());
  const shownNet = createReadableStore(net);
  const Wrapper = ({ children }: { children: ReactNode }) => {
    const sdcpn = use(SDCPNContext);
    const activeNet = use(ActiveNetContext);
    const settings = use(UserSettingsContext);
    const current = useStore(shownNet);
    return (
      <ActiveNetContext value={{ ...activeNet, activeNet: current }}>
        <SDCPNContext value={{ ...sdcpn, petriNetDefinition: current }}>
          <UserSettingsContext value={{ ...settings, highlightOnHover }}>
            {children}
          </UserSettingsContext>
        </SDCPNContext>
      </ActiveNetContext>
    );
  };
  const { result } = renderHook(() => useCanvasScene(canvasRef, pointer), {
    wrapper: Wrapper,
  });
  return {
    result,
    hover: (id: string | null) => act(() => pointer.hoveredId.set(id)),
    drag: (preview: CanvasDragPreview) =>
      act(() => pointer.dragPreview.set(preview)),
    showNet: (next: ActiveNetDefinition) => act(() => shownNet.set(next)),
  };
};

describe("canvas hover during dragging", () => {
  it("still waits for ordinary pointer movement to stop", () => {
    const { result, hover } = renderScene();
    movePointer(100);
    hover("Input");
    advanceTime(149);
    expect(result.current.focusActive).toBe(false);

    advanceTime(1);
    expect(
      result.current.nodes.find((node) => node.id === "Input"),
    ).toMatchObject({ focus: "focused" });
  });

  it("waits as long for the hover a released button leaves behind", () => {
    const { result, hover } = renderScene();
    // The pointer held still through the press, and the release hovers what
    // the gesture brought under it.
    act(() => {
      canvas.dispatchEvent(new MouseEvent("pointerup"));
    });
    hover("Input");
    advanceTime(149);
    expect(result.current.focusActive).toBe(false);

    advanceTime(1);
    expect(
      result.current.nodes.find((node) => node.id === "Input"),
    ).toMatchObject({ focus: "focused" });
  });

  it("offers a place's visualizer before the pointer rests on it", () => {
    const { result, hover } = renderScene();
    movePointer(100);
    hover("Pictured");
    expect(
      result.current.nodes.find((node) => node.id === "Pictured"),
    ).toMatchObject({ focus: "none", visualizerActive: true });
  });

  it.each([
    { id: "Output", type: "place" },
    { id: "Transition", type: "transition" },
  ])("focuses a dragged $type before the pointer rests", ({ id }) => {
    const { result, hover, drag } = renderScene({ hoveredId: "Input" });
    movePointer(100);
    hover(id);
    expect(
      result.current.nodes.find((node) => node.id === "Input"),
    ).toMatchObject({ focus: "focused" });

    drag(new Map([[id, { x: 110, y: 0 }]]));
    expect(result.current.nodes.find((node) => node.id === id)).toMatchObject({
      focus: "focused",
      dragging: true,
    });
    expect(
      result.current.nodes.find((node) => node.id === "Input")?.focus,
    ).not.toBe("focused");
  });

  it("keeps the dragged node hovered until drop, then resumes the rest delay", () => {
    const { result, hover, drag } = renderScene({
      hoveredId: "Input",
      dragPreview: new Map([["Input", { x: 50, y: 0 }]]),
    });
    movePointer(100);
    hover(null);
    advanceTime(150);
    expect(
      result.current.nodes.find((node) => node.id === "Input"),
    ).toMatchObject({ focus: "focused" });

    hover("Output");
    advanceTime(150);
    expect(
      result.current.nodes.find((node) => node.id === "Input"),
    ).toMatchObject({ focus: "focused" });

    movePointer(200);
    drag(new Map());
    expect(
      result.current.nodes.find((node) => node.id === "Input"),
    ).toMatchObject({ focus: "focused", dragging: false });
    advanceTime(150);
    expect(
      result.current.nodes.find((node) => node.id === "Output"),
    ).toMatchObject({ focus: "focused" });
  });

  it("focuses nothing for a drag while Highlight on hover is off", () => {
    const { result, hover, drag } = renderScene({}, false);
    movePointer(100);
    hover("Input");
    drag(new Map([["Input", { x: 50, y: 0 }]]));
    expect(result.current.focusActive).toBe(false);
    expect(
      result.current.nodes.find((node) => node.id === "Input"),
    ).toMatchObject({ focus: "none", dragging: true });
  });
});

describe("canvas hover on an item that leaves the net", () => {
  it("is forgotten, so an undo brings the item back unlit", () => {
    const { result, showNet } = renderScene({ hoveredId: "Transition" });
    expect(result.current.focusActive).toBe(true);

    // Deleted under the pointer, then restored, with no pointer event between.
    showNet({ ...net, transitions: [] });
    showNet(net);

    expect(result.current.focusActive).toBe(false);
    expect(
      result.current.nodes.find((node) => node.id === "Transition"),
    ).toMatchObject({ focus: "none" });
  });
});
