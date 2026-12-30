/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { createReadableStore } from "@hashintel/petrinaut-core";

import {
  createEmptyTestInstance,
  createTestPluginApi,
} from "../../../testing/create-test-plugin-api";
import { AssistantChatApiContext } from "../chat-api";
import { TourCard } from "./tour-card";

import type { ShowTourInput } from "../../../tour/show-tour-tool";
import type { PluginRunningTour } from "@hashintel/petrinaut/ui/plugin";

afterEach(cleanup);

const tour: ShowTourInput = {
  title: "How orders are served",
  steps: [
    { text: "Orders wait here.", items: [{ type: "place", id: "queue" }] },
    { text: "A clerk takes one.", items: [], gesture: "trace" },
  ],
};

const renderCard = () => {
  const api = createTestPluginApi(createEmptyTestInstance());
  render(
    <AssistantChatApiContext value={api}>
      <TourCard tour={tour} />
    </AssistantChatApiContext>,
  );

  return api.tours;
};

const currentStep = () =>
  document.querySelector("[aria-current=step]")?.textContent;

it("starts the tour from its first step, or from the step pressed", () => {
  const tours = renderCard();

  fireEvent.click(screen.getByRole("button", { name: "Show me" }));
  expect(tours.running.get()).toMatchObject({ title: tour.title, step: 0 });
  expect(currentStep()).toBe("Orders wait here.");
  fireEvent.click(screen.getByRole("button", { name: /A clerk takes one/u }));
  expect(tours.running.get()).toMatchObject({ step: 1 });
  expect(currentStep()).toBe("A clerk takes one.");
});

it("marks the step of its own tour only, until the tour ends", () => {
  const runningTour = createReadableStore<PluginRunningTour | null>(null);
  render(
    <AssistantChatApiContext
      value={createTestPluginApi(createEmptyTestInstance(), { runningTour })}
    >
      <TourCard tour={tour} />
    </AssistantChatApiContext>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Show me" }));
  const started = runningTour.get()!;

  act(() => runningTour.set({ ...started, step: 1 }));
  expect(currentStep()).toBe("A clerk takes one.");
  act(() => runningTour.set({ ...started, key: "tour:other" }));
  expect(currentStep()).toBeUndefined();
  act(() => runningTour.set({ ...started, step: 1 }));
  act(() => runningTour.set(null));
  expect(currentStep()).toBeUndefined();
});
