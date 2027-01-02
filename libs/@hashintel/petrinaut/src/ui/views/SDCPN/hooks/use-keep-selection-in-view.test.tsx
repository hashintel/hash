// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { motionValue } from "motion";
import { describe, expect, it, vi } from "vitest";

import {
  EditorContext,
  type EditorContextValue,
} from "../../../../react/state/editor-context";
import {
  defaultUserSettingsContextValue,
  UserSettingsContext,
} from "../../../../react/state/user-settings-context";
import { VIEWPORT_CONTROLS_CLEARANCE } from "../../../shared/ui-constants";
import { useKeepSelectionInView } from "./use-keep-selection-in-view";

import type { CanvasController } from "../canvas-renderer";
import type { CanvasScene } from "../canvas-scene";
import type { ReactNode } from "react";

const node = (id: string, x: number) => ({
  id,
  position: { x, y: 300 },
  width: 100,
  height: 60,
});

/**
 * `near` shows on an untouched canvas; `far` and `farther` are off its right
 * edge, and too far apart to fit in it together. `beyond` is close enough to
 * `farther` to show beside it.
 */
const scene = {
  nodes: [
    node("near", 600),
    node("far", 2000),
    node("farther", 3400),
    node("beyond", 3900),
  ],
  arcs: [
    { id: "near-far", sourceId: "near", targetId: "far" },
    { id: "far-farther", sourceId: "far", targetId: "farther" },
    { id: "farther-beyond", sourceId: "farther", targetId: "beyond" },
  ],
  fusions: [
    { id: "belt:far", fusionId: "belt", sourceId: "far", targetId: "farther" },
  ],
} as unknown as CanvasScene;

const select = (...ids: string[]) =>
  new Map(
    ids.map(
      (id) => [id, { type: id.includes("-") ? "arc" : "place", id }] as const,
    ),
  );

const origin = { x: 0, y: 0, zoom: 1 };

const setup = (
  initialSelection: string[],
  { follows = false }: { follows?: boolean } = {},
) => {
  let rest = origin;
  const setViewport = vi.fn<CanvasController["setViewport"]>((viewport) => {
    rest = viewport;
  });
  const fitView = vi.fn<CanvasController["fitView"]>(() =>
    Promise.resolve("framed"),
  );
  // A camera that never catches up: only where it is heading moves.
  const controller = {
    getRestViewport: () => rest,
    setViewport,
    fitView,
  } as unknown as CanvasController;

  let selection = select(...initialSelection);
  let followSelection = follows;
  let layout: CanvasScene["layout"] = null;
  let nodes = scene.nodes;
  let width = 1200;
  const insets = motionValue({ left: 200, right: 0, bottom: 0 });
  const readInsets = () => insets.get();
  const { rerender } = renderHook(
    () =>
      useKeepSelectionInView({
        controller,
        scene: { ...scene, nodes, layout },
        containerSize: { width, height: 600 },
        insets: readInsets,
        minZoom: 0.1,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <UserSettingsContext
          value={{ ...defaultUserSettingsContextValue, followSelection }}
        >
          <EditorContext value={{ selection } as EditorContextValue}>
            {children}
          </EditorContext>
        </UserSettingsContext>
      ),
    },
  );

  return {
    setViewport,
    fitView,
    targets: () => setViewport.mock.calls.map(([viewport]) => viewport.x),
    /**
     * Draws the nodes in a layout worked out just now, which puts the nodes
     * it names at another x, or in no layout.
     */
    setLayout: (xOf: Record<string, number> | null) => {
      layout = xOf ? new Map() : null;
      nodes = scene.nodes.map((drawn) => {
        const x = xOf?.[drawn.id];
        return x === undefined
          ? drawn
          : { ...drawn, position: { ...drawn.position, x } };
      });
      rerender();
    },
    changeSelection: (...ids: string[]) => {
      selection = select(...ids);
      rerender();
    },
    setFollows: (next: boolean) => {
      followSelection = next;
      rerender();
    },
    // A panel drag sets the value and renders nothing. The camera follows
    // once per frame.
    setRightPanel: async (right: number) => {
      insets.set({ left: 200, right, bottom: 0 });
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    },
    setCanvasWidth: (next: number) => {
      width = next;
      rerender();
    },
  };
};

describe("useKeepSelectionInView", () => {
  it("leaves the selection the canvas opened with where it is", () => {
    const { setViewport } = setup(["far"]);
    expect(setViewport).not.toHaveBeenCalled();
  });

  it("brings a newly selected item into view", () => {
    const { setViewport, changeSelection } = setup([]);
    changeSelection("far");

    expect(setViewport).toHaveBeenCalledOnce();
    const [viewport, options] = setViewport.mock.calls[0]!;
    expect(viewport.x).toBeLessThan(0);
    expect(viewport.y).toBe(0);
    expect(options).toEqual({ animate: true });
  });

  it("never moves for a multiple selection", () => {
    const { setViewport, changeSelection } = setup([]);
    changeSelection("near", "far");
    expect(setViewport).not.toHaveBeenCalled();
  });

  it("fits an arc whose ends are both out of view", () => {
    const { setViewport, changeSelection } = setup([]);
    changeSelection("far-farther");
    // 1500 scene pixels between the ends' outer edges, 900 uncovered.
    expect(setViewport.mock.calls[0]![0].zoom).toBeCloseTo(0.6);
  });

  it("fits a fusion the same way, by the ends of its links", () => {
    const { setViewport, changeSelection } = setup([]);
    changeSelection("belt");
    expect(setViewport.mock.calls[0]![0].zoom).toBeCloseTo(0.6);
  });

  it("leaves an arc too long to fit alone while one end shows", () => {
    const { setViewport, changeSelection } = setup([]);
    changeSelection("near-far");
    expect(setViewport).not.toHaveBeenCalled();
  });

  it("turns back for an item the camera is heading away from", () => {
    const { targets, changeSelection } = setup([]);
    changeSelection("far");
    changeSelection("near");

    const [towardsFar, towardsNear] = targets();
    expect(towardsNear).toBeGreaterThan(towardsFar!);
  });

  it("moves a selection in view clear of a panel that opens over it", async () => {
    const { targets, setRightPanel } = setup(["near"]);
    await setRightPanel(500);
    expect(targets()).toEqual([-20]);
  });

  it("keeps following a panel that outruns the camera", async () => {
    const { targets, setRightPanel } = setup(["near"]);
    await setRightPanel(500);
    await setRightPanel(700);
    await setRightPanel(798);
    expect(targets()).toEqual([-20, -220, -318]);
  });

  it("moves a selection in view clear of a canvas that shrinks over it", () => {
    const { targets, setCanvasWidth } = setup(["near"]);
    setCanvasWidth(700);
    expect(targets()).toEqual([-20]);
  });

  it("leaves a selection out of view alone when a panel opens", async () => {
    const { setViewport, setRightPanel } = setup(["far"]);
    await setRightPanel(500);
    expect(setViewport).not.toHaveBeenCalled();
  });

  // What the panels and the controls leave of a canvas 1200 wide, with a
  // margin of 32 on both sides.
  const areaCentreX = (232 + (1200 - VIEWPORT_CONTROLS_CLEARANCE - 32)) / 2;

  describe("while the canvas follows the selection", () => {
    it("leaves an item in view alone when it does not follow", () => {
      const { setViewport, changeSelection } = setup([]);
      changeSelection("near");
      expect(setViewport).not.toHaveBeenCalled();
    });

    it("centres a newly selected item, with the nodes one arc away in view", () => {
      const { setViewport, changeSelection } = setup([], { follows: true });
      changeSelection("beyond");

      expect(setViewport).toHaveBeenCalledOnce();
      const [viewport, options] = setViewport.mock.calls[0]!;
      expect(options).toEqual({ animate: true });
      // `beyond` is at the centre, zoomed out until `farther` shows beside it.
      expect(3900 * viewport.zoom + viewport.x).toBeCloseTo(areaCentreX);
      expect(viewport.zoom).toBeLessThan(1);
      expect(viewport.zoom).toBeGreaterThan(0.7);
      expect(3350 * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(
        232 - 0.001,
      );
    });

    it("zooms out for a node one arc away no further than names can be read", () => {
      const { setViewport, changeSelection } = setup([], { follows: true });
      changeSelection("near");

      const [viewport] = setViewport.mock.calls[0]!;
      // `far` is too far to show beside `near` at that zoom.
      expect(viewport.zoom).toBe(0.7);
      expect(600 * viewport.zoom + viewport.x).toBeCloseTo(areaCentreX);
    });

    it("centres what is selected when the user turns it on", () => {
      const { setViewport, setFollows } = setup(["near"]);
      expect(setViewport).not.toHaveBeenCalled();

      setFollows(true);

      expect(setViewport).toHaveBeenCalledOnce();
      const [viewport] = setViewport.mock.calls[0]!;
      expect(600 * viewport.zoom + viewport.x).toBeCloseTo(areaCentreX);
    });

    it("still never moves for a multiple selection", () => {
      const { setViewport, changeSelection } = setup([], { follows: true });
      changeSelection("near", "far");
      expect(setViewport).not.toHaveBeenCalled();
    });
  });

  describe("when the canvas starts or stops drawing the automatic layout", () => {
    it("frames the whole net", () => {
      const { setViewport, fitView, setLayout } = setup([]);

      setLayout({});
      expect(fitView).toHaveBeenCalledOnce();

      setLayout(null);
      expect(fitView).toHaveBeenCalledTimes(2);
      expect(setViewport).not.toHaveBeenCalled();
    });

    it("frames the whole net around a selection it does not follow", () => {
      const { setViewport, fitView, setLayout } = setup(["far"]);
      setLayout({});
      expect(fitView).toHaveBeenCalledOnce();
      expect(setViewport).not.toHaveBeenCalled();
    });

    it("centres the selection it follows instead", () => {
      const { setViewport, fitView, setLayout } = setup(["near"], {
        follows: true,
      });
      setLayout({});

      expect(fitView).not.toHaveBeenCalled();
      expect(setViewport).toHaveBeenCalledOnce();
      const [viewport] = setViewport.mock.calls[0]!;
      expect(600 * viewport.zoom + viewport.x).toBeCloseTo(areaCentreX);
    });

    it("frames the whole net under a multiple selection it follows", () => {
      const { fitView, setLayout } = setup(["near", "far"], {
        follows: true,
      });
      setLayout({});
      expect(fitView).toHaveBeenCalledOnce();
    });

    it("leaves the camera alone while the layout stays", () => {
      const { fitView, changeSelection } = setup([]);
      changeSelection("near");
      expect(fitView).not.toHaveBeenCalled();
    });
  });

  describe("when the automatic layout is worked out again", () => {
    it("frames the whole net", () => {
      const { setViewport, fitView, setLayout } = setup([]);
      setLayout({});

      setLayout({});
      expect(fitView).toHaveBeenCalledTimes(2);
      expect(setViewport).not.toHaveBeenCalled();
    });

    it("centres the selection it follows where the new layout puts it", () => {
      const { setViewport, fitView, setLayout, changeSelection } = setup([], {
        follows: true,
      });
      setLayout({});
      // A node added under the layout is selected where it was dropped, and
      // the layout that places it arrives later.
      changeSelection("near");
      expect(setViewport).toHaveBeenCalledOnce();

      setLayout({ near: 2600 });
      expect(fitView).toHaveBeenCalledOnce();
      expect(setViewport).toHaveBeenCalledTimes(2);
      const [viewport] = setViewport.mock.calls[1]!;
      expect(2600 * viewport.zoom + viewport.x).toBeCloseTo(areaCentreX);
    });
  });
});
