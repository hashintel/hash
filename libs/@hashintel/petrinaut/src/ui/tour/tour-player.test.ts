import { describe, expect, it, vi } from "vitest";

import { createTourPlayer, type Tour } from "./tour-player";

const infected = { type: "place", id: "infected" } as const;

const tourOf = (title: string) => {
  const onStepChange = vi.fn<NonNullable<Tour["onStepChange"]>>();
  const tour: Tour = {
    title,
    steps: [
      { text: "The whole net.", items: [] },
      { text: "Infected people.", items: [infected] },
    ],
    onStepChange,
  };

  return { tour, steps: () => onStepChange.mock.calls.map(([step]) => step) };
};

describe("createTourPlayer", () => {
  it("shows the steps asked for, and tells the tour of each until it ends", () => {
    const player = createTourPlayer();
    const { tour, steps } = tourOf("SIR");
    player.start(tour);
    player.goTo(1);

    expect(player.running.get()).toMatchObject({
      index: 1,
      step: tour.steps[1],
    });
    player.end();
    expect(player.running.get()).toBeNull();
    expect(steps()).toEqual([0, 1, null]);
  });

  it("stays on its step when asked for one the tour does not have", () => {
    const player = createTourPlayer();
    const { tour, steps } = tourOf("SIR");
    player.start({ ...tour, startAt: 1 });
    player.goTo(2);
    player.goTo(-1);

    expect(player.running.get()?.index).toBe(1);
    expect(steps()).toEqual([1]);
  });

  it("ends the running tour when another starts, whose own end is not the first one's", () => {
    const player = createTourPlayer();
    const [first, second] = [tourOf("First"), tourOf("Second")];
    const endFirst = player.start(first.tour);
    player.start(second.tour);
    endFirst();

    expect(first.steps()).toEqual([0, null]);
    expect(player.running.get()?.tour.title).toBe("Second");
    expect(second.steps()).toEqual([0]);
  });

  it("lets a tour that is replaced start another", () => {
    const player = createTourPlayer();
    const [next, third] = [tourOf("Next"), tourOf("Third")];
    player.start({
      ...tourOf("First").tour,
      onStepChange: (index) => {
        if (index === null) {
          player.start(next.tour);
        }
      },
    });
    player.start(third.tour);

    expect(player.running.get()?.tour.title).toBe("Next");
    expect(next.steps()).toEqual([0]);
    expect(third.steps()).toEqual([null]);
  });

  it("starts nothing for a tour without steps, and leaves the running one", () => {
    const player = createTourPlayer();
    player.start(tourOf("SIR").tour);
    player.start({ title: "Empty", steps: [] })();

    expect(player.running.get()?.tour.title).toBe("SIR");
  });
});
