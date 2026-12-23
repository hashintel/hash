/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";

import { createObjectViewRegistry } from "../../../object-views/object-view-registry";
import {
  ObjectViewsContext,
  useObjectView,
} from "../../../object-views/use-object-view";
import { createTourPlayer } from "../../../tour/tour-player";
import { TourPlayerContext } from "../../../tour/tour-player-context";
import { TourOverlay } from "./tour-overlay";

afterEach(cleanup);

const PlaceView = ({ id }: { id: string }) => (
  <p ref={useObjectView({ type: "place", id })}>{id}</p>
);

const tours = createTourPlayer();

const Canvas = () => {
  const [objectViews] = useState(createObjectViewRegistry);

  return (
    <ObjectViewsContext value={objectViews}>
      <TourPlayerContext value={tours}>
        <button type="button">Elsewhere</button>
        <PlaceView id="susceptible" />
        <PlaceView id="infected" />
        <TourOverlay />
      </TourPlayerContext>
    </ObjectViewsContext>
  );
};

const steps = ["susceptible", "infected"].map((id) => ({
  text: `About ${id} people.`,
  items: [{ type: "place", id } as const],
}));

const startTour = () => {
  render(<Canvas />);
  screen.getByText("Elsewhere").focus();
  act(() => {
    tours.start({ title: "SIR", steps });
  });
};

const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

const highlighted = () =>
  [...document.querySelectorAll("[data-object-highlighted]")].map(
    ({ textContent }) => textContent,
  );

it("shows each step with its objects highlighted, and ends after the last", () => {
  startTour();
  expect(screen.queryByText("About susceptible people.")).not.toBeNull();
  expect(screen.queryByText("1 of 2")).not.toBeNull();
  expect(highlighted()).toEqual(["susceptible"]);

  press("Next");
  expect(screen.queryByText("About infected people.")).not.toBeNull();
  expect(highlighted()).toEqual(["infected"]);

  press("Done");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(highlighted()).toEqual([]);
});

it("takes the focus, answers the arrow keys and Escape, and gives the focus back", () => {
  startTour();
  const card = screen.getByRole("dialog", { name: "SIR" });
  expect(document.activeElement).toBe(card);

  fireEvent.keyDown(card, { key: "ArrowRight" });
  expect(screen.queryByText("2 of 2")).not.toBeNull();
  fireEvent.keyDown(card, { key: "ArrowLeft" });
  expect(screen.queryByText("1 of 2")).not.toBeNull();

  // Back is disabled on the first step.
  screen.getByRole("button", { name: "Next" }).focus();
  press("Next");
  screen.getByRole("button", { name: "Back" }).focus();
  press("Back");
  expect(document.activeElement).toBe(card);

  fireEvent.keyDown(card, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(screen.getByText("Elsewhere"));
});
