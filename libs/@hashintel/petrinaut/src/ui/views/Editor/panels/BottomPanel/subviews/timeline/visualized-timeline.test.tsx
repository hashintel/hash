/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useOpenNetVisualizers } from "../../../../../../../react/state/use-open-net-visualizers";
import { useUserSettings } from "../../../../../../../react/state/user-settings-context";
import { renderPlugins } from "../../../../../../plugins/plugins-test-harness";
import { TimelineVisualizerControls } from "./timeline-header-actions/visualizer-controls";
import { VisualizedEventTimeline } from "./visualized-timeline";

import type { NetVisualizer } from "@hashintel/petrinaut-core";

// The chart and the picture need a run and a canvas: each is named here.
vi.mock("./run-timeline", () => ({
  EventTimeline: () => "Chart of the run",
}));
vi.mock("../../../../shared/open-net-picture", () => ({
  OpenNetPicture: ({ visualizer }: { visualizer: NetVisualizer }) =>
    `Picture of ${visualizer.name}`,
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

/** Picks the open net's second visualizer, and says where the Timeline draws one. */
const Probe = () => {
  const { visualizers, show } = useOpenNetVisualizers();
  const layout = useUserSettings(
    (settings) => settings.timelineVisualizerLayout,
  );
  const second = visualizers[1];
  return (
    <>
      <output aria-label="Layout">{layout}</output>
      <button type="button" onClick={() => second && show(second.id)}>
        Show the second
      </button>
    </>
  );
};

const renderTimeline = () =>
  renderPlugins(
    [],
    <>
      <Probe />
      <TimelineVisualizerControls />
      <VisualizedEventTimeline />
    </>,
  );

const layout = () => screen.getByRole("status", { name: "Layout" }).textContent;

const addVisualizers = (
  instance: ReturnType<typeof renderTimeline>["instance"],
) =>
  act(() => {
    instance.mutations.addNetVisualizer({
      id: "map",
      name: "Map",
      code: "return null;",
    });
    instance.mutations.addNetVisualizer({
      id: "queues",
      name: "Queues",
      code: "return null;",
    });
  });

describe("VisualizedEventTimeline", () => {
  it("draws the chart alone for a net with no visualizer, and offers to add one", () => {
    const { instance } = renderTimeline();

    expect(screen.getByText("Chart of the run")).toBeTruthy();
    expect(screen.queryByRole("separator")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Visualizer$/u }));

    const [added] = instance.definition.get().visualizers ?? [];
    expect(added?.name).toBe("Visualizer1");
    expect(screen.getByText(`Picture of ${added?.name}`)).toBeTruthy();
    expect(screen.getByRole("separator")).toBeTruthy();
  });

  it("draws the first visualizer beside the chart, then the one picked", () => {
    const { instance } = renderTimeline();
    addVisualizers(instance);

    expect(screen.getByText("Picture of Map")).toBeTruthy();
    expect(screen.getByRole("separator").getAttribute("aria-orientation")).toBe(
      "vertical",
    );

    fireEvent.click(screen.getByRole("button", { name: "Show the second" }));

    expect(screen.getByText("Picture of Queues")).toBeTruthy();
  });

  it("stacks the visualizer under the chart, and hides it", async () => {
    const { instance } = renderTimeline();
    addVisualizers(instance);

    fireEvent.click(screen.getByRole("radio", { name: "Below" }));

    await waitFor(() => expect(layout()).toBe("stacked"));
    expect(screen.getByRole("separator").getAttribute("aria-orientation")).toBe(
      "horizontal",
    );
    expect(screen.getByText("Picture of Map")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Off" }));

    await waitFor(() => expect(layout()).toBe("hidden"));
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.queryByText("Picture of Map")).toBeNull();
    expect(screen.getByText("Chart of the run")).toBeTruthy();
  });

  it("leaves the picture to a visualizer that is open, as its code button makes it", async () => {
    const { instance } = renderTimeline();
    addVisualizers(instance);

    fireEvent.click(
      screen.getByRole("button", { name: "Edit the visualizer's code" }),
    );

    // The open visualizer has its picture in place of the canvas.
    await waitFor(() =>
      expect(screen.queryByText("Picture of Map")).toBeNull(),
    );
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.queryByRole("radio", { name: "Below" })).toBeNull();
    expect(screen.getByText("Chart of the run")).toBeTruthy();
  });

  it("shows the visualizer again when one is added while it is hidden", async () => {
    const { instance } = renderTimeline();
    addVisualizers(instance);
    fireEvent.click(screen.getByRole("radio", { name: "Off" }));
    await waitFor(() => expect(layout()).toBe("hidden"));
    act(() => {
      instance.mutations.removeNetVisualizer({ visualizerId: "map" });
      instance.mutations.removeNetVisualizer({ visualizerId: "queues" });
    });

    fireEvent.click(screen.getByRole("button", { name: /Visualizer$/u }));

    expect(layout()).toBe("side");
    expect(screen.getByRole("separator")).toBeTruthy();
  });
});
