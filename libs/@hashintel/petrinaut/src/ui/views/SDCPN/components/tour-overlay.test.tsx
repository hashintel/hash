/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Activity, useState } from "react";
import { afterEach, expect, it } from "vitest";

import { createObjectViewRegistry } from "../../../object-views/object-view-registry";
import {
  ObjectViewsContext,
  useObjectView,
} from "../../../object-views/use-object-view";
import { isFloatingKey } from "../../../shared/floating-keys";
import { TourCardHostContext } from "../../../tour/tour-card-host";
import { createTourPlayer, type TourPlayer } from "../../../tour/tour-player";
import { TourPlayerContext } from "../../../tour/tour-player-context";
import {
  createWindowFrames,
  WindowFramesContext,
} from "../../shared/window-frames";
import { TourOverlay } from "./tour-overlay";

afterEach(cleanup);

const PlaceView = ({ id }: { id: string }) => (
  <p ref={useObjectView({ type: "place", id })}>{id}</p>
);

const tours = createTourPlayer();

const Canvas = ({ player = tours }: { player?: TourPlayer }) => {
  const [objectViews] = useState(createObjectViewRegistry);

  return (
    <ObjectViewsContext value={objectViews}>
      <TourPlayerContext value={player}>
        <button type="button">Elsewhere</button>
        <div>
          <PlaceView id="susceptible" />
          <PlaceView id="infected" />
          <button type="button">Node</button>
          <TourOverlay />
        </div>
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

it("answers its keys after a press on the canvas has taken the focus", () => {
  startTour();
  fireEvent.keyDown(document.body, { key: "ArrowRight" });
  expect(screen.queryByText("2 of 2")).not.toBeNull();

  // The arrow keys move a node, and Alt with one goes back in the browser.
  fireEvent.keyDown(screen.getByText("Node"), { key: "ArrowLeft" });
  fireEvent.keyDown(document.body, { key: "ArrowLeft", altKey: true });
  expect(screen.queryByText("2 of 2")).not.toBeNull();

  fireEvent.keyDown(screen.getByText("Elsewhere"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeNull();
  fireEvent.keyDown(screen.getByText("Node"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("describes itself by the text and the count of its step", () => {
  startTour();
  const described = () =>
    (screen.getByRole("dialog").getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent);

  expect(described()).toEqual(["About susceptible people.", "1 of 2"]);
  press("Next");
  expect(described()).toEqual(["About infected people.", "2 of 2"]);
});

it("leaves a key pressed on no element to the editor that was pressed last", () => {
  const players = [createTourPlayer(), createTourPlayer()] as const;
  render(
    <>
      {players.map((player, index) => (
        <div
          // eslint-disable-next-line react/no-array-index-key -- two fixed editors
          key={index}
          className="petrinaut-root"
          data-testid={`editor-${index}`}
        >
          <Canvas player={player} />
        </div>
      ))}
    </>,
  );
  act(() => {
    for (const player of players) {
      player.start({ title: "SIR", steps });
    }
  });
  const indexes = () => players.map((player) => player.running.get()?.index);

  fireEvent.pointerDown(screen.getByTestId("editor-1"));
  fireEvent.keyDown(document.body, { key: "ArrowRight" });
  expect(indexes()).toEqual([0, 1]);

  fireEvent.pointerDown(screen.getByTestId("editor-0"));
  fireEvent.keyDown(document.body, { key: "ArrowRight" });
  expect(indexes()).toEqual([1, 1]);
});

it("keeps the keys pressed on it from the shortcuts of the canvas", () => {
  startTour();
  const pressed: boolean[] = [];
  const onKeyDown = (event: KeyboardEvent) =>
    pressed.push(isFloatingKey(event));
  window.addEventListener("keydown", onKeyDown);
  fireEvent.keyDown(screen.getByRole("button", { name: "Next" }), {
    key: "Backspace",
  });
  fireEvent.keyDown(screen.getByText("Node"), { key: "Backspace" });
  window.removeEventListener("keydown", onKeyDown);

  expect(pressed).toEqual([true, false]);
});

it("ends on Escape in a window too, but not in one of its fields", () => {
  const windows = createWindowFrames();
  render(
    <WindowFramesContext value={windows}>
      <Canvas />
      <section ref={(frame) => (frame ? windows.register(frame) : undefined)}>
        <button type="button">Chart options</button>
        <input aria-label="Name" />
      </section>
    </WindowFramesContext>,
  );
  act(() => {
    tours.start({ title: "SIR", steps });
  });
  const control = screen.getByText("Chart options");

  fireEvent.keyDown(control, { key: "ArrowRight" });
  expect(screen.queryByText("1 of 2")).not.toBeNull();
  fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeNull();
  fireEvent.keyDown(control, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

const EditorWithHost = ({ isHidden = false }: { isHidden?: boolean }) => {
  const [host, setHost] = useState<HTMLElement | null>(null);

  return (
    <>
      <Activity mode={isHidden ? "hidden" : "visible"}>
        <TourCardHostContext value={host}>
          <Canvas />
        </TourCardHostContext>
      </Activity>
      <div ref={setHost} data-testid="over-the-windows" />
    </>
  );
};

it("stands in the element the editor gives it, and answers its keys there", () => {
  render(<EditorWithHost />);
  act(() => {
    tours.start({ title: "SIR", steps });
  });
  const card = screen.getByRole("dialog", { name: "SIR" });

  expect(screen.getByTestId("over-the-windows").contains(card)).toBe(true);
  expect(highlighted()).toEqual(["susceptible"]);
  fireEvent.keyDown(card, { key: "ArrowRight" });
  expect(screen.queryByText("2 of 2")).not.toBeNull();
  fireEvent.keyDown(screen.getByText("Node"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("is placed and has the focus for a tour that started before the editor mounted", () => {
  tours.start({ title: "SIR", steps });
  render(<EditorWithHost />);
  const card = screen.getByRole("dialog", { name: "SIR" });

  expect(screen.getByTestId("over-the-windows").contains(card)).toBe(true);
  expect(card.style.transform).not.toBe("");
  expect(document.activeElement).toBe(card);
  act(() => tours.end());
});

it("hides with the canvas, and shows again with it", () => {
  const { rerender } = render(<EditorWithHost />);
  act(() => {
    tours.start({ title: "SIR", steps });
  });
  const card = screen.getByRole("dialog", { name: "SIR" });

  rerender(<EditorWithHost isHidden />);
  expect(card.style.display).toBe("none");
  rerender(<EditorWithHost />);
  expect(card.style.display).toBe("");
  act(() => tours.end());
});
