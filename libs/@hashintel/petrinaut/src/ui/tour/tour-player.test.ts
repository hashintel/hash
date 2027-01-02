import { describe, expect, it, vi } from "vitest";

import { createTourPlayer, type Tour } from "./tour-player";

const infected = { type: "place", id: "infected" } as const;

const tourOf = (title: string): Tour => ({
  title,
  steps: [
    { text: "The whole net.", items: [] },
    { text: "Infected people.", items: [infected] },
  ],
});

/** A player, with the title and step of each tour it has shown. */
const watchedPlayer = () => {
  const player = createTourPlayer();
  const shown: (string | null)[] = [];
  player.running.subscribe((running) =>
    shown.push(running && `${running.tour.title} ${running.index}`),
  );

  return { player, shown };
};

describe("createTourPlayer", () => {
  it("shows the steps asked for until the tour ends", () => {
    const { player, shown } = watchedPlayer();
    const tour = tourOf("SIR");
    player.start(tour, { startedBy: "guide" });
    player.goTo(1);

    expect(player.running.get()).toMatchObject({
      startedBy: "guide",
      index: 1,
      step: tour.steps[1],
    });
    player.end();
    expect(shown).toEqual(["SIR 0", "SIR 1", null]);
  });

  it("stays on its step when asked for one the tour does not have", () => {
    const { player, shown } = watchedPlayer();
    player.start({ ...tourOf("SIR"), startAt: 1 });
    player.goTo(2);
    player.goTo(-1);

    expect(shown).toEqual(["SIR 1"]);
  });

  it("gives each start of a tour a key of its own, which its steps keep", () => {
    const player = createTourPlayer();
    const first = player.start(tourOf("SIR"));
    const second = player.start(tourOf("SIR"));
    player.goTo(1);

    expect(second?.key).not.toBe(first?.key);
    expect(player.running.get()?.key).toBe(second?.key);
  });

  it("goes back once, from the last tour, to where the first one began", () => {
    const player = createTourPlayer();
    const goBack = vi.fn<() => void>();
    player.start(tourOf("First"), { goBack });
    player.start(tourOf("Second"));
    expect(goBack).not.toHaveBeenCalled();
    player.end();
    expect(goBack).toHaveBeenCalledTimes(1);

    player.start(tourOf("Third"));
    player.end();
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it("leaves the way back to a tour that starts in reply to the end", () => {
    const player = createTourPlayer();
    const goBack = vi.fn<() => void>();
    player.start(tourOf("First"), { goBack });
    const stop = player.running.subscribe((running) => {
      if (running === null) {
        player.start(tourOf("Next"));
      }
    });
    player.end();
    expect(player.running.get()?.tour.title).toBe("Next");
    expect(goBack).not.toHaveBeenCalled();

    stop();
    player.end();
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it("goes nowhere when the tour is abandoned", () => {
    const player = createTourPlayer();
    const goBack = vi.fn<() => void>();
    player.start(tourOf("SIR"), { goBack });
    player.abandon();

    expect(player.running.get()).toBeNull();
    expect(goBack).not.toHaveBeenCalled();
  });

  it("starts nothing for a tour without steps, and leaves the running one", () => {
    const player = createTourPlayer();
    player.start(tourOf("SIR"));

    expect(player.start({ title: "Empty", steps: [] })).toBeNull();
    expect(player.running.get()?.tour.title).toBe("SIR");
  });
});
