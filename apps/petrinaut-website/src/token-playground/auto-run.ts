/**
 * Starts a simulation and opens the bottom panel by pressing the editor's own
 * buttons, so the run timeline (one colored line per place) is on screen for
 * judging a palette. The editor has no URL for this state. Prototype only.
 */

const findButton = (root: Element, label: string): HTMLButtonElement | null =>
  [...root.querySelectorAll("button")].find(
    (button) =>
      (button.getAttribute("aria-label") ?? button.title) === label &&
      !button.disabled,
  ) ?? null;

const attempts = 40;
const intervalMs = 250;

export const startSimulationWithTimeline = (root: Element): (() => void) => {
  let tries = 0;
  let started = false;
  const timer = window.setInterval(() => {
    tries += 1;
    if (!started) {
      const start = findButton(root, "Start Simulation");
      if (start) {
        start.click();
        started = true;
      }
    } else {
      findButton(root, "Show panel")?.click();
      window.clearInterval(timer);
    }
    if (tries >= attempts) {
      window.clearInterval(timer);
    }
  }, intervalMs);
  return () => window.clearInterval(timer);
};
