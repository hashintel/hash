import { findWindowOrigin } from "./window-origin";

/** A box on screen, in pixels. */
export type FlightBox = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

/** Which way a window flies: out of its origin as it opens, or back into it as it closes. */
export type FlightDirection = "out" | "back";

/** How long a closed window is kept for its way back, in milliseconds. */
export const windowLeaveDuration = 200;

const flightOutDuration = 260;
const fadeDuration = 140;

/**
 * The transform that draws a box of `window` over `origin`: moved to its
 * corner and scaled to its size, from the top left corner.
 */
export const flightTransform = (origin: FlightBox, window: FlightBox): string =>
  `translate(${origin.left - window.left}px, ${origin.top - window.top}px) ` +
  `scale(${origin.width / window.width}, ${origin.height / window.height})`;

/**
 * The two frames of a window's flight. With an origin in view it moves
 * between the origin's box and its own; without one it fades where it is.
 * Neither frame stays on the window once the flight out is over, so a
 * window at rest has no transform.
 */
export const flightKeyframes = (
  origin: FlightBox | null,
  window: FlightBox,
  direction: FlightDirection,
): Keyframe[] => {
  const away: Keyframe =
    origin === null || window.width === 0 || window.height === 0
      ? { transform: "scale(0.97)", transformOrigin: "50% 50%", opacity: 0 }
      : {
          transform: flightTransform(origin, window),
          transformOrigin: "0 0",
          opacity: direction === "out" ? 0.5 : 0,
        };
  const home: Keyframe = {
    transform: "none",
    transformOrigin: away.transformOrigin,
    opacity: 1,
  };
  return direction === "out" ? [away, home] : [home, away];
};

/** Whether the browser can fly a window; where it cannot, a window opens and closes at once. */
export const canFlyWindows = (): boolean =>
  typeof Element !== "undefined" &&
  typeof Element.prototype.animate === "function";

/**
 * Flies the window's frame out of the place it came from, or back into it.
 * The way back holds its last frame, since the window is removed after it.
 * Null where the browser cannot.
 */
export const flyWindow = (
  frame: HTMLElement,
  key: string,
  direction: FlightDirection,
): Animation | null => {
  if (!canFlyWindows()) {
    return null;
  }
  const origin = findWindowOrigin(frame, key);
  return frame.animate(
    flightKeyframes(origin, frame.getBoundingClientRect(), direction),
    direction === "out"
      ? {
          duration: origin === null ? fadeDuration : flightOutDuration,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        }
      : {
          duration: windowLeaveDuration,
          easing: "cubic-bezier(0.4, 0, 0.6, 1)",
          fill: "forwards",
        },
  );
};
