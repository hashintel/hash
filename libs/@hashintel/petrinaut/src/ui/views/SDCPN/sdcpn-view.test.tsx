/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActiveNetContext } from "../../../react/document/active-net-context";
import {
  defaultUserSettingsContextValue,
  UserSettingsContext,
} from "../../../react/state/user-settings-context";
import { SDCPNView } from "./sdcpn-view";

import type { ActiveNetDefinition } from "../../../react/document/active-net-context";
import type { CanvasRenderer } from "./canvas-renderer";

const mounts = vi.hoisted(() => ({ count: 0 }));

vi.mock("./hooks/util/use-container-size", () => ({
  useContainerSize: () => ({ width: 800, height: 600 }),
}));
vi.mock("./components/cursor-tooltip", () => ({ CursorTooltip: () => null }));
vi.mock("./renderers/react-flow/react-flow-canvas", async () => {
  const { useState } = await import("react");
  const ReactFlowCanvas: CanvasRenderer = ({ scene, nodeOffsets }) => {
    const [mount] = useState(() => {
      mounts.count += 1;
      return mounts.count;
    });
    return (
      <output aria-label="Canvas">
        {`mount ${mount}, ${scene.layout ? "automatic" : "stored"}, input at ${scene.nodes[0]?.position.x}${nodeOffsets ? ", moving" : ""}`}
      </output>
    );
  };
  return { ReactFlowCanvas };
});

/** `input` is held at x = -500, where no layout puts a node. */
const net: ActiveNetDefinition = {
  places: [
    {
      id: "input",
      name: "Input",
      colorId: null,
      dynamicsEnabled: false,
      x: -500,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "transition",
      name: "Transition",
      inputArcs: [{ placeId: "input", weight: 1, type: "standard" }],
      outputArcs: [],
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
  componentInstances: [],
  fusions: [],
};

afterEach(() => {
  cleanup();
  mounts.count = 0;
});

const view = (automaticLayout: boolean, activeComponentId: string | null) => (
  <UserSettingsContext
    value={{ ...defaultUserSettingsContextValue, automaticLayout }}
  >
    <ActiveNetContext
      value={{
        activeNet: net,
        activeComponentId,
        setActiveComponentId: () => {},
      }}
    >
      <SDCPNView />
    </ActiveNetContext>
  </UserSettingsContext>
);

const canvas = () => screen.queryByRole("status", { name: "Canvas" });

describe("SDCPNView", () => {
  it("draws the positions the net holds at once", () => {
    render(view(false, null));
    expect(canvas()?.textContent).toBe("mount 1, stored, input at -500");
  });

  it("first draws a net with the automatic layout once the layout is known", async () => {
    render(view(true, null));
    expect(canvas()).toBeNull();

    await waitFor(() => {
      expect(canvas()?.textContent).toMatch(/^mount 1, automatic, input at /);
    });
    expect(canvas()?.textContent).not.toContain("input at -500");
    expect(canvas()?.textContent).not.toContain("moving");
  });

  it("keeps the canvas drawn when the layout is turned on under it", async () => {
    const { rerender } = render(view(false, null));
    rerender(view(true, null));
    expect(canvas()?.textContent).toBe("mount 1, stored, input at -500");

    await waitFor(() => {
      expect(canvas()?.textContent).toMatch(/^mount 1, automatic/);
    });
  });

  it("moves the nodes to a layout turned on under the canvas, then to the positions the net holds", async () => {
    const { rerender } = render(view(false, null));

    rerender(view(true, null));
    await waitFor(() => {
      expect(canvas()?.textContent).toMatch(/^mount 1, automatic, .*, moving$/);
    });
    await waitFor(
      () => {
        expect(canvas()?.textContent).toMatch(/^mount 1, automatic, [^,]*$/);
      },
      { timeout: 2_000 },
    );

    rerender(view(false, null));
    expect(canvas()?.textContent).toBe(
      "mount 1, stored, input at -500, moving",
    );
    await waitFor(
      () => {
        expect(canvas()?.textContent).toBe("mount 1, stored, input at -500");
      },
      { timeout: 2_000 },
    );
  });

  it("waits again for the layout of another net", async () => {
    const { rerender } = render(view(true, null));
    await waitFor(() => {
      expect(canvas()).not.toBeNull();
    });

    rerender(view(true, "component"));
    expect(canvas()).toBeNull();
    await waitFor(() => {
      expect(canvas()?.textContent).toMatch(/^mount 2, automatic/);
    });
  });
});
