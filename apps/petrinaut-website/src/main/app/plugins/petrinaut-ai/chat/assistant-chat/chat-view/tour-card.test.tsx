/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import {
  createEmptyTestInstance,
  createTestPluginApi,
} from "../../../testing/create-test-plugin-api";
import { AssistantChatApiContext } from "../chat-api";
import { TourCard } from "./tour-card";

import type { ShowTourInput } from "../../../tour/show-tour-tool";
import type { Tour } from "@hashintel/petrinaut/ui/plugin";

afterEach(cleanup);

const tour: ShowTourInput = {
  title: "How orders are served",
  steps: [
    { text: "Orders wait here.", items: [{ type: "place", id: "queue" }] },
    { text: "A clerk takes one.", items: [], gesture: "trace" },
  ],
};

const renderCard = () => {
  const startTour = vi.fn((_tour: Tour) => () => {});
  render(
    <AssistantChatApiContext
      value={createTestPluginApi(createEmptyTestInstance(), { startTour })}
    >
      <TourCard tour={tour} />
    </AssistantChatApiContext>,
  );

  return startTour;
};

it("starts the tour from its first step, or from the step pressed", () => {
  const startTour = renderCard();

  fireEvent.click(screen.getByRole("button", { name: "Show me" }));
  expect(startTour).toHaveBeenLastCalledWith(
    expect.objectContaining({ ...tour, startAt: 0 }),
  );
  fireEvent.click(screen.getByRole("button", { name: /A clerk takes one/u }));
  expect(startTour).toHaveBeenLastCalledWith(
    expect.objectContaining({ startAt: 1 }),
  );
});

it("marks the step the tour shows, until the tour ends", () => {
  const startTour = renderCard();
  fireEvent.click(screen.getByRole("button", { name: "Show me" }));
  const onStepChange = startTour.mock.lastCall?.[0].onStepChange;
  const current = () => document.querySelector("[aria-current=step]");

  act(() => onStepChange?.(1));
  expect(current()?.textContent).toBe("A clerk takes one.");
  act(() => onStepChange?.(null));
  expect(current()).toBeNull();
});
