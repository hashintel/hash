/**
 * Starts a simulation, opens the bottom panel and pauses after a few seconds
 * by pressing the editor's own buttons, so the run timeline (one colored line per place) is on screen for
 * judging a palette. The editor has no URL for this state. Prototype only.
 */

const findButton = (root: Element, label: string): HTMLButtonElement | null =>
  [...root.querySelectorAll("button")].find(
    (button) =>
      (button.getAttribute("aria-label") ?? button.title) === label &&
      !button.disabled,
  ) ?? null;

const attempts = 60;
const intervalMs = 250;

/** How long the run plays before it is paused, so the timeline has lines. */
const playForMs = 3000;

export const startSimulationWithTimeline = (root: Element): (() => void) => {
  let tries = 0;
  let stage: "start" | "open" | "pause" = "start";
  let pauseAt = 0;
  const timer = window.setInterval(() => {
    tries += 1;
    if (stage === "start") {
      const start = findButton(root, "Start Simulation");
      if (start) {
        start.click();
        stage = "open";
      }
    } else if (stage === "open") {
      findButton(root, "Show panel")?.click();
      pauseAt = Date.now() + playForMs;
      stage = "pause";
    } else if (Date.now() >= pauseAt) {
      findButton(root, "Pause Playback")?.click();
      window.clearInterval(timer);
    }
    if (tries >= attempts) {
      window.clearInterval(timer);
    }
  }, intervalMs);
  return () => window.clearInterval(timer);
};
