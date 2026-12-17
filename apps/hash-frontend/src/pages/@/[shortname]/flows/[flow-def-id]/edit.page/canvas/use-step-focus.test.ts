// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { getCenterToReveal, useSelectedStepInView } from "./use-step-focus";

const pane = { width: 1000, height: 600 };
const card = { x: 300, y: 100, width: 200, height: 60 };
/* At zoom 2 with the view moved 100px left, the card spans 500 to 900 on screen. */
const viewport = { x: -100, y: 0, zoom: 2 };

const setCenter = vi.fn();
const nodesInitialized = vi.fn(() => false);
vi.mock("@xyflow/react", () => ({
  useNodesInitialized: () => nodesInitialized(),
  useStore: (select: (size: typeof pane) => number) => select(pane),
  useReactFlow: () => ({
    getInternalNode: () => ({
      internals: { positionAbsolute: card },
      measured: card,
    }),
    getViewport: () => viewport,
    setCenter,
  }),
}));

it("keeps a restored viewport when the retained step is measured, then reveals a newly selected step", () => {
  const { rerender } = renderHook(
    (stepId) => useSelectedStepInView([stepId], 200, true),
    { initialProps: "retained" },
  );

  nodesInitialized.mockReturnValue(true);
  rerender("retained");
  expect(setCenter).not.toHaveBeenCalled();

  rerender("next");
  expect(setCenter).toHaveBeenCalledOnce();
});

describe("getCenterToReveal", () => {
  it("leaves a card that's clear of the panel where it is", () => {
    expect(getCenterToReveal(card, viewport, pane, 100)).toBeNull();
  });

  it("centres a card under the panel in the part the panel leaves", () => {
    expect(getCenterToReveal(card, viewport, pane, 200)).toEqual({
      x: 300 + 100 + 50,
      y: 130,
    });
  });
});
