/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { OpenNetPicture } from "./open-net-picture";

const loadFailure = "The module of the picture could not be fetched.";

// What a browser gives when the picture's own module fails to download.
vi.mock("../../../../visualizer/net-state-visualization", () => ({
  get NetStateVisualization() {
    throw new Error(loadFailure);
  },
}));

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe() {
        const entry = {
          borderBoxSize: [],
          contentRect: { width: 400, height: 300 },
        };
        this.callback(
          [entry as unknown as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      disconnect() {}
    },
  );
  // React and the boundary both report what the boundary caught.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("says so in the picture's place when the picture cannot be loaded", async () => {
  render(
    <OpenNetPicture
      visualizer={{ id: "overview", name: "Overview", code: "return null;" }}
    />,
  );

  // The message, then again at the head of the stack under it.
  const [message] = await screen.findAllByText(new RegExp(loadFailure, "u"));
  expect(message).toBeDefined();
  // What is around the picture is still there.
  expect(screen.getByText("The state of the net")).toBeDefined();
});
